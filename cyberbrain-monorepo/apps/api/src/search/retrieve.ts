/**
 * Orchestrazione del pool di retrieval (search-design.md §3/§4), estratta da
 * `routes/search.ts` in Task 5 perché il nuovo endpoint RAG (criterio di
 * accettazione 3: "usa il retriever di ricerca esistente") deve riusare
 * esattamente la stessa logica di fusione — non una copia parallela che
 * potrebbe divergere nel tempo.
 *
 * Funzione pura rispetto all'I/O esterno a parte le query D1 iniettate (via
 * `db`): nessuna conoscenza di Hono/HTTP qui. La costruzione dei risultati
 * pubblici/citazioni (`buildSearchResults`, `toCitation`) resta in
 * `routes/search.ts` perché i test esistenti (`search-citations.test.ts`)
 * importano quelle funzioni da quel percorso — spostarle avrebbe rotto i
 * test senza alcun beneficio.
 */

import { coverageTerms, extractIdentifiers, toFtsQuery, type ExtractedIdentifier } from "./fts-query";
import {
  loadIdentifierSchemes,
  runFtsSearch,
  runIdentifierSearch,
  type CandidateRow,
  type FtsCandidateRow,
} from "./fts";
import { fuseRrf, dedupeByKey, type RankedList, type FusedCandidate } from "./rrf";
import { DisabledVectorRetriever, type SearchFilters, type VectorDegradation } from "./vector";

// Stessi pesi/limiti del design (search-design.md §3), unica fonte ora che
// sia `routes/search.ts` sia il nuovo endpoint RAG passano da qui.
const RRF_WEIGHTS = { ident: 2.0, fts: 1.0, vec: 1.0 } as const;
const IDENT_LIST_LIMIT = 20;
const FTS_LIST_LIMIT = 50;

export interface RetrievalListSummary {
  name: "ident" | "fts" | "vec";
  candidates: number;
  truncated: boolean;
  weight: number;
}

export interface RetrieveResult {
  terms: string[];
  identifiers: ExtractedIdentifier[];
  queryTruncated: boolean;
  /** true quando né identificatori né termini FTS utili sono rimasti (400 query_unusable per il chiamante). */
  queryUnusable: boolean;
  dedupedFused: FusedCandidate[];
  rowsById: Map<string, CandidateRow>;
  identRowsById: Map<string, CandidateRow & { identScheme: string; identValue: string }>;
  ftsRowsById: Map<string, FtsCandidateRow>;
  coverageTermList: string[];
  retrievalMode: "fts" | "hybrid" | "hybrid_degraded";
  lists: RetrievalListSummary[];
  degraded: VectorDegradation[];
  rowsReadTotal: { identRowsRead: number; ftsRowsRead: number };
}

function emptyListSummaries(): RetrievalListSummary[] {
  return [
    { name: "ident", candidates: 0, truncated: false, weight: RRF_WEIGHTS.ident },
    { name: "fts", candidates: 0, truncated: false, weight: RRF_WEIGHTS.fts },
    { name: "vec", candidates: 0, truncated: false, weight: RRF_WEIGHTS.vec },
  ];
}

/**
 * Riproduce esattamente i passi 1-6 del design (sanificazione, liste
 * ident/fts/vec, fusione RRF, deduplica per `text_hash`). L'idratazione in
 * citazioni pubbliche e il calcolo di sufficienza restano al chiamante
 * (rispettivamente `buildSearchResults` e `evaluateSufficiency`, già pure e
 * già testate separatamente).
 */
export async function retrieveCandidates(
  db: D1Database,
  params: { q: string; ownerId: string; filters: SearchFilters },
): Promise<RetrieveResult> {
  // 1. Sanificazione + identificatori (R4: il testo utente non arriva mai a MATCH).
  const schemes = await loadIdentifierSchemes(db);
  const identifiers = extractIdentifiers(params.q, schemes);
  const { matchExpr, terms, truncated: queryTruncated } = toFtsQuery(params.q);

  if (!matchExpr && identifiers.length === 0) {
    return {
      terms,
      identifiers,
      queryTruncated,
      queryUnusable: true,
      dedupedFused: [],
      rowsById: new Map(),
      identRowsById: new Map(),
      ftsRowsById: new Map(),
      coverageTermList: [],
      retrievalMode: "fts",
      lists: emptyListSummaries(),
      degraded: [],
      rowsReadTotal: { identRowsRead: 0, ftsRowsRead: 0 },
    };
  }

  // 2. Liste ident (fino a 3 identificatori, merge in una lista unica, cap 20) + fts.
  const identQueries = identifiers.map((ident) =>
    runIdentifierSearch(db, {
      scheme: ident.scheme,
      value: ident.value,
      ownerId: params.ownerId,
      limit: IDENT_LIST_LIMIT,
      filters: params.filters,
    }),
  );

  const [identResults, ftsResult] = await Promise.all([
    Promise.all(identQueries),
    matchExpr
      ? runFtsSearch(db, { matchExpr, ownerId: params.ownerId, limit: FTS_LIST_LIMIT, filters: params.filters })
      : Promise.resolve({ rows: [] as FtsCandidateRow[], truncated: false, rowsRead: null }),
  ]);

  const identRowsById = new Map<string, CandidateRow & { identScheme: string; identValue: string }>();
  identResults.forEach((result, i) => {
    for (const row of result.rows) {
      if (!identRowsById.has(row.chunkId)) {
        identRowsById.set(row.chunkId, {
          ...row,
          identScheme: identifiers[i].scheme,
          identValue: identifiers[i].value,
        });
      }
    }
  });
  const identIds = Array.from(identRowsById.keys()).slice(0, IDENT_LIST_LIMIT);
  const identTruncated = identRowsById.size > IDENT_LIST_LIMIT;

  const ftsRowsById = new Map<string, FtsCandidateRow>();
  for (const row of ftsResult.rows) ftsRowsById.set(row.chunkId, row);
  const ftsIds = ftsResult.rows.map((r) => r.chunkId);

  // 3. Vettoriale (fase 2, S1): sempre disabilitato nell'MVP.
  const vectorRetriever = new DisabledVectorRetriever();
  const vectorOutcome = await vectorRetriever.search(params.q, { ownerId: params.ownerId, topK: 20, filters: params.filters });
  const degraded: VectorDegradation[] = vectorOutcome.degraded ? [vectorOutcome.degraded] : [];

  // 4. Idratazione: un id vettoriale non confermato da D1 si scarta (lista
  // sempre vuota oggi — vedi routes/search.ts per la nota completa).
  const rowsById = new Map<string, CandidateRow>([...identRowsById, ...ftsRowsById]);

  // 5. Fusione RRF (S2/S3), stessa logica di parità del design (§3): fts
  // normalizzato, poi source_version_id, poi ordinal — stabile per R10.
  const lists: RankedList[] = [
    { name: "ident", weight: RRF_WEIGHTS.ident, rankedIds: identIds, truncated: identTruncated },
    { name: "fts", weight: RRF_WEIGHTS.fts, rankedIds: ftsIds, truncated: ftsResult.truncated },
    { name: "vec", weight: RRF_WEIGHTS.vec, rankedIds: vectorOutcome.list.ids, truncated: vectorOutcome.list.truncated },
  ];

  const maxFtsScore = ftsResult.rows.reduce((max, r) => Math.max(max, r.ftsScore), 0) || 1;
  const fused = fuseRrf(lists, {
    tieBreak: (a, b) => {
      const rowA = rowsById.get(a);
      const rowB = rowsById.get(b);
      const scoreA = (ftsRowsById.get(a)?.ftsScore ?? 0) / maxFtsScore;
      const scoreB = (ftsRowsById.get(b)?.ftsScore ?? 0) / maxFtsScore;
      if (scoreB !== scoreA) return scoreB - scoreA;
      const svA = rowA?.sourceVersionId ?? "";
      const svB = rowB?.sourceVersionId ?? "";
      if (svA !== svB) return svA < svB ? -1 : 1;
      const ordA = rowA?.ordinal ?? 0;
      const ordB = rowB?.ordinal ?? 0;
      return ordA - ordB;
    },
  });

  // 6. Deduplica per text_hash (si tiene il rank migliore).
  const dedupedFused = dedupeByKey(fused, (candidate) => {
    const row = rowsById.get(candidate.id);
    return row ? row.textHash : candidate.id;
  });

  const coverageTermList = coverageTerms(terms);

  return {
    terms,
    identifiers,
    queryTruncated,
    queryUnusable: false,
    dedupedFused,
    rowsById,
    identRowsById,
    ftsRowsById,
    coverageTermList,
    retrievalMode: "fts", // vettoriale sempre disabilitato nell'MVP (S1)
    lists: [
      { name: "ident", candidates: identIds.length, truncated: identTruncated, weight: RRF_WEIGHTS.ident },
      { name: "fts", candidates: ftsIds.length, truncated: ftsResult.truncated, weight: RRF_WEIGHTS.fts },
      { name: "vec", candidates: 0, truncated: false, weight: RRF_WEIGHTS.vec },
    ],
    degraded,
    rowsReadTotal: {
      identRowsRead: identResults.reduce((sum, r) => sum + (r.rowsRead ?? 0), 0),
      ftsRowsRead: ftsResult.rowsRead ?? 0,
    },
  };
}
