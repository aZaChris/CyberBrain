import { Hono } from "hono";
import type { Context, Next } from "hono";
import { z } from "zod";
import { getDb } from "../db/client";
import { recordOpsEvent } from "../db/ops-events";
import { provenanceLabel } from "../db/provenance";
import type { Env } from "../types";
import { computeTermCoverage } from "../search/fts-query";
import {
  parseHighlightedSnippet,
  type CandidateRow,
  type FtsCandidateRow,
} from "../search/fts";
import { evaluateSufficiency } from "../search/thresholds";
import { retrieveCandidates } from "../search/retrieve";

// ----------------------------------------------------------------------------
// Contratto Zod (search-design.md §5.2/§5.3), copiato letteralmente dal design.
// ----------------------------------------------------------------------------

export const searchRequestSchema = z
  .object({
    q: z.string().trim().min(2).max(512),
    limit: z.number().int().min(1).max(25).default(10),
    // Il limite massimo di offset coincide con MAX_POOL - 1 (vedi sotto): il
    // vero vincolo "offset+limit <= pool" resta deciso dal controllo dedicato
    // più sotto (pagination_beyond_pool), non da Zod, per evitare che Zod
    // intercetti prima producendo invalid_query al posto dell'errore corretto.
    offset: z.number().int().min(0).max(99).default(0),
    mode: z.enum(["auto", "fts_only"]).default("auto"),
    filters: z
      .object({
        sourceIds: z.array(z.string().min(1)).max(20).optional(),
        reviewStatus: z.array(z.enum(["unverified", "approved"])).min(1).optional(),
        minTrustLevel: z.enum(["untrusted", "reviewed", "trusted"]).optional(),
      })
      .strict()
      .default({}),
  })
  .strict();

export type SearchRequest = z.infer<typeof searchRequestSchema>;

export const provenanceSchema = z.object({
  origin: z.enum(["source_original", "user_note"]),
  reviewStatus: z.enum(["unverified", "approved"]),
  sourceTrust: z.enum(["untrusted", "reviewed", "trusted"]),
  label: z.enum([
    "contenuto_originale",
    "nota_utente",
    "conoscenza_approvata",
    "suggerimento_non_verificato",
  ]),
});

export const citationSchema = z.object({
  chunkId: z.string(),
  sourceId: z.string(),
  sourceTitle: z.string(),
  versionId: z.string(),
  versionNo: z.number().int(),
  charStart: z.number().int(),
  charEnd: z.number().int(),
  headingPath: z.string().nullable(),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
  textHash: z.string(),
  acquiredAt: z.string(),
  provenance: provenanceSchema,
});

export const searchResultSchema = z.object({
  rank: z.number().int().min(1),
  chunkId: z.string(),
  snippet: z.object({
    text: z.string(),
    highlights: z.array(z.object({ start: z.number().int(), end: z.number().int() })),
  }),
  matchedBy: z.array(z.enum(["identifier", "fts_text", "fts_heading", "vector"])).min(1),
  scores: z.object({
    rrf: z.number(),
    identifier: z.object({ rank: z.number().int(), scheme: z.string(), value: z.string() }).nullable(),
    fts: z.object({ rank: z.number().int(), score: z.number(), termCoverage: z.number() }).nullable(),
    vector: z.object({ rank: z.number().int(), similarity: z.number(), model: z.string() }).nullable(),
  }),
  citation: citationSchema,
});

export const searchResponseSchema = z.object({
  queryId: z.string(),
  status: z.enum(["ok", "insufficient_sources"]),
  query: z.object({
    terms: z.array(z.string()),
    identifiers: z.array(z.object({ scheme: z.string(), value: z.string() })),
  }),
  retrieval: z.object({
    mode: z.enum(["fts", "hybrid", "hybrid_degraded"]),
    lists: z.array(
      z.object({
        name: z.enum(["ident", "fts", "vec"]),
        candidates: z.number().int(),
        truncated: z.boolean(),
        weight: z.number(),
      }),
    ),
    degraded: z.array(
      z.object({
        component: z.enum(["vector", "embedding"]),
        reason: z.enum(["disabled", "quota_exhausted", "unavailable", "model_mismatch"]),
      }),
    ),
    fused: z.number().int(),
  }),
  sufficiency: z.object({
    verdict: z.enum(["sufficient", "weak", "insufficient"]),
    reasons: z.array(z.enum(["no_candidates", "low_score", "low_term_coverage", "only_unverified"])),
    thresholds: z.object({ minScore: z.number(), minTermCoverage: z.number() }),
  }),
  results: z.array(searchResultSchema),
  warnings: z.array(z.string()),
});

export type SearchResponse = z.infer<typeof searchResponseSchema>;

// ----------------------------------------------------------------------------
// Pesi RRF (S3) — costanti dichiarate, non tarate (stesso stato del design).
// ----------------------------------------------------------------------------

const MAX_POOL = 100;

// ----------------------------------------------------------------------------
// §5.1 — middleware fail-closed. Nessuna rotta ACL in staging prima della
// Task 9: l'unica fonte di `ownerId` è `DEV_OWNER_ID`, dichiarata solo
// nell'ambiente `dev` (wrangler.jsonc). Non si accetta ownerId dal corpo o
// da un header: sarebbe un bypass dell'isolamento (I7).
// ----------------------------------------------------------------------------

type SearchVariables = { ownerId: string };

export async function withPrincipal(
  c: Context<{ Bindings: Env; Variables: SearchVariables }>,
  next: Next,
) {
  const ownerId = c.env.DEV_OWNER_ID;
  if (!ownerId) {
    return c.json({ error: "unauthenticated" }, 401);
  }
  c.set("ownerId", ownerId);
  await next();
}

// ----------------------------------------------------------------------------
// Helpers interni
// ----------------------------------------------------------------------------

export function toCitation(row: CandidateRow): z.infer<typeof citationSchema> | null {
  const candidate = {
    chunkId: row.chunkId,
    sourceId: row.sourceId,
    sourceTitle: row.sourceTitle,
    versionId: row.sourceVersionId,
    versionNo: row.versionNo,
    charStart: row.charStart,
    charEnd: row.charEnd,
    headingPath: row.headingPath,
    pageStart: row.pageStart,
    pageEnd: row.pageEnd,
    textHash: row.textHash,
    acquiredAt: row.acquiredAt,
    provenance: {
      origin: row.origin,
      reviewStatus: row.reviewStatus,
      sourceTrust: row.sourceTrust,
      label: provenanceLabel({
        origin: row.origin,
        reviewStatus: row.reviewStatus,
        sourceTrust: row.sourceTrust,
      }),
    },
  };
  // Regola vincolante (§6.1): completezza o niente. Riusiamo lo schema Zod
  // come validatore, non solo come tipo: un campo inatteso/mancante scarta
  // il risultato invece di pubblicarlo a metà.
  const parsed = citationSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function matchesHeading(terms: string[], headingPath: string | null): boolean {
  if (!headingPath || terms.length === 0) return false;
  const haystack = headingPath
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return terms.some((term) =>
    haystack.includes(term.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()),
  );
}

/**
 * Wrapper sottile su `recordOpsEvent` (condiviso con il nuovo endpoint RAG,
 * Task 5): stessa garanzia S10, stesso evento `citation_incomplete`.
 */
export async function recordCitationIncomplete(db: ReturnType<typeof getDb>, chunkId: string) {
  await recordOpsEvent(db, { code: "citation_incomplete", subject: chunkId });
}

export type BuiltSearchResult = z.infer<typeof searchResultSchema>;

export interface BuildSearchResultsInput {
  /** Pool fuso e deduplicato per `text_hash` (uscita di `fuseRrf`+`dedupeByKey`), dal migliore al peggiore. */
  dedupedFused: { id: string; rrfScore: number; ranks: Partial<Record<"ident" | "fts" | "vec", number>> }[];
  /** Righe idratate di citazione, indicizzate per `chunkId` (unione di `identRowsById` e `ftsRowsById`). */
  rowsById: Map<string, CandidateRow>;
  identRowsById: Map<string, CandidateRow & { identScheme: string; identValue: string }>;
  ftsRowsById: Map<string, FtsCandidateRow>;
  /** Termini sanificati (per `matchesHeading`), separati dalla lista usata per la copertura (§8). */
  terms: string[];
  coverageTermList: string[];
  /**
   * Chiamata per ogni citazione scartata per incompletezza (R5): id del
   * chunk, mai testo del documento. Nel chiamante reale scrive `ops_events`;
   * nei test è uno spy senza effetti.
   */
  onCitationIncomplete: (chunkId: string) => Promise<void> | void;
}

export interface BuildSearchResultsOutput {
  results: BuiltSearchResult[]; // `rank` già riassegnato in ordine
  warnings: string[];
}

/**
 * Passo 7 del design (§3/§6): per ogni candidato fuso, costruisce il
 * risultato pubblico o lo scarta con un motivo preciso. Due esiti di scarto
 * distinti, entrambi previsti dal design:
 *
 * - **"chunk non trovato"**: `candidate.id` non ha una riga idratata in
 *   `rowsById` (oggi può accadere solo con la gamba vettoriale abilitata,
 *   §3 "un id non confermato da D1 si scarta"; con `DisabledVectorRetriever`
 *   la lista `vec` è sempre vuota, quindi il caso non si presenta a runtime,
 *   ma resta una garanzia difensiva testata qui). Scarto **silenzioso**,
 *   nessun warning: non è un errore sui dati, è l'assenza di conferma.
 * - **"versione/campo assente"**: la riga esiste ma `toCitation` la
 *   rifiuta perché manca un campo del contratto (R5, es. `versionNo`
 *   mancante perché `source_versions` è orfana). Scarto con
 *   `warnings:["citation_incomplete"]` e un evento `ops_events` con il solo
 *   `chunk_id` (principio 8: mai testo).
 *
 * Funzione pura a parte l'hook `onCitationIncomplete` (side effect isolato e
 * iniettabile): testabile senza D1/Hono.
 */
export async function buildSearchResults(
  input: BuildSearchResultsInput,
): Promise<BuildSearchResultsOutput> {
  const warnings: string[] = [];
  const built: BuiltSearchResult[] = [];

  for (const candidate of input.dedupedFused) {
    const row = input.rowsById.get(candidate.id);
    if (!row) continue; // chunk non trovato: id non confermato da D1 (§3), scarto silenzioso.

    const citation = toCitation(row);
    if (!citation) {
      warnings.push("citation_incomplete");
      await input.onCitationIncomplete(candidate.id);
      continue;
    }
    if (!row.normalizedTextAvailable && !warnings.includes("normalized_text_unavailable")) {
      warnings.push("normalized_text_unavailable");
    }

    const identHit = input.identRowsById.get(candidate.id);
    const ftsHit = input.ftsRowsById.get(candidate.id);

    const matchedBy: BuiltSearchResult["matchedBy"] = [];
    if (identHit) matchedBy.push("identifier");
    let snippetText = "";
    let highlights: { start: number; end: number }[] = [];
    // Copertura calcolata sul testo integrale del chunk (§8: "testo del
    // primo risultato"), non solo sullo snippet troncato a 24 token.
    const termCoverage = computeTermCoverage(input.coverageTermList, row.fullText);

    if (ftsHit) {
      const parsedSnippet = parseHighlightedSnippet(ftsHit.snippetRaw);
      snippetText = parsedSnippet.text;
      highlights = parsedSnippet.highlights;
      if (highlights.length > 0) matchedBy.push("fts_text");
      if (matchesHeading(input.terms, row.headingPath)) matchedBy.push("fts_heading");
    }
    // Nessun testo di snippet dalla lista fts: niente evidenziazioni
    // inventate (S7) — lo snippet resta vuoto per un match solo-identificatore.

    if (matchedBy.length === 0) continue; // non dovrebbe accadere: scartato per sicurezza

    built.push({
      rank: 0, // riassegnato dopo l'ordinamento finale
      chunkId: row.chunkId,
      snippet: { text: snippetText, highlights },
      matchedBy,
      scores: {
        rrf: candidate.rrfScore,
        identifier: identHit
          ? { rank: candidate.ranks.ident ?? 0, scheme: identHit.identScheme, value: identHit.identValue }
          : null,
        fts: ftsHit
          ? { rank: candidate.ranks.fts ?? 0, score: ftsHit.ftsScore, termCoverage: termCoverage ?? 0 }
          : null,
        vector: null,
      },
      citation,
    });
  }

  built.forEach((result, index) => {
    result.rank = index + 1;
  });

  return { results: built, warnings };
}

// ----------------------------------------------------------------------------
// Rotta
// ----------------------------------------------------------------------------

export const search = new Hono<{ Bindings: Env; Variables: SearchVariables }>();

search.post("/", withPrincipal, async (c) => {
  const body = await c.req.json().catch(() => undefined);
  const parsed = searchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_query", details: parsed.error.flatten() }, 400);
  }
  const { q, limit, offset, mode, filters } = parsed.data;

  if (offset + limit > MAX_POOL) {
    return c.json({ error: "pagination_beyond_pool" }, 400);
  }

  const ownerId = c.get("ownerId");
  const d1 = c.env.DB;
  const warnings: string[] = [];

  try {
    // `mode: "fts_only"` non cambia il comportamento nell'MVP (il vettoriale
    // è già sempre disabilitato): serve solo per le ablazioni future del
    // golden set, come dichiarato nel design (§5.2). `mode` non viene
    // ri-letto qui perché l'unica lista aggiuntiva (vec) è già vuota.
    void mode;

    // 1-6: sanificazione, identificatori, liste ident/fts/vec, fusione RRF,
    // deduplica per text_hash — spostati in `search/retrieve.ts` (Task 5):
    // il nuovo endpoint RAG deve riusare esattamente lo stesso pool, non una
    // copia parallela.
    const retrieved = await retrieveCandidates(d1, { q, ownerId, filters });
    if (retrieved.queryTruncated) warnings.push("query_truncated");
    if (retrieved.queryUnusable) {
      return c.json({ error: "query_unusable" }, 400);
    }
    const {
      terms,
      identifiers,
      dedupedFused,
      rowsById,
      identRowsById,
      ftsRowsById,
      coverageTermList,
      degraded,
    } = retrieved;

    // 7. Costruzione risultati (citazione completa o niente — §6.1), estratta
    //    in `buildSearchResults` (sopra) per essere testabile senza D1/Hono.
    const { results: built, warnings: builtWarnings } = await buildSearchResults({
      dedupedFused,
      rowsById,
      identRowsById,
      ftsRowsById,
      terms,
      coverageTermList,
      onCitationIncomplete: (chunkId) => recordCitationIncomplete(getDb(c.env), chunkId),
    });
    warnings.push(...builtWarnings);

    // 8. Sufficienza (§8, R8) calcolata sul pool intero (prima di limit/offset).
    const topResult = built[0];
    const sufficiency = evaluateSufficiency({
      candidateCount: built.length,
      topFtsScore: topResult?.scores.fts?.score ?? null,
      topTermCoverage: topResult?.scores.fts?.termCoverage ?? null,
      hasIdentifierMatch: built.some((r) => r.matchedBy.includes("identifier")),
      allUnverified: built.length > 0 && built.every((r) => r.citation.provenance.reviewStatus === "unverified"),
    });

    const status: SearchResponse["status"] =
      sufficiency.verdict === "insufficient" ? "insufficient_sources" : "ok";
    const results = status === "insufficient_sources" ? [] : built.slice(offset, offset + limit);

    const retrievalMode: SearchResponse["retrieval"]["mode"] = "fts"; // vettoriale sempre disabilitato nell'MVP (S1)

    const response: SearchResponse = {
      queryId: crypto.randomUUID(),
      status,
      query: { terms, identifiers },
      retrieval: {
        mode: retrievalMode,
        lists: retrieved.lists,
        degraded,
        fused: dedupedFused.length,
      },
      sufficiency,
      results,
      warnings: Array.from(new Set(warnings)),
    };

    // Telemetria best-effort (S9/S10, A8): solo numeri, loggati strutturati
    // per `wrangler tail`/Workers Logs. L'upsert reale su `quota_usage_day`
    // con il gate al 95% non è implementato in questo passo (vedi report):
    // il nome del campo `meta.rows_read` non è verificato (A8 aperto).
    console.info(
      JSON.stringify({
        level: "info",
        msg: "search_rows_read",
        queryId: response.queryId,
        identRowsRead: retrieved.rowsReadTotal.identRowsRead,
        ftsRowsRead: retrieved.rowsReadTotal.ftsRowsRead,
      }),
    );

    return c.json(response, 200);
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", msg: "search_failed", error: String(err) }),
    );
    return c.json({ status: "degraded", db: "unreachable" }, 503);
  }
});
