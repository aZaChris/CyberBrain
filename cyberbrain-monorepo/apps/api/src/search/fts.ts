/**
 * Accesso a D1 per le liste `ident` e `fts` del retrieval (search-design.md
 * §4). SQL grezzo e parametrizzato: Drizzle non modella le tabelle virtuali
 * FTS5, come già osservato dall'Architetto. Tutte le query applicano i tre
 * filtri obbligatori di S6 (`owner_id`, `is_current = 1`,
 * `review_status <> 'rejected'`) più il join su `source_versions.status =
 * 'indexed'` (il motivo per cui `is_current` da solo non basta è nel design:
 * una versione messa in quarantena dopo l'indicizzazione resterebbe
 * ricercabile).
 */

import type { SearchFilters } from "./vector";

// Sentinelle di controllo di S7: nessun markup sul filo, solo offset.
export const HIGHLIGHT_START = "\u0002";
export const HIGHLIGHT_END = "\u0003";

// Pesi bm25 nell'ordine delle colonne dichiarate in 0003: text, heading_path,
// context_text. Gli stessi pesi vanno usati nell'ORDER BY e nel punteggio
// esposto (R11): costanti condivise qui, non duplicate nella SQL.
export const BM25_WEIGHTS: readonly [number, number, number] = [1.0, 2.0, 0.5];

export interface CandidateRow {
  chunkId: string;
  sourceId: string;
  sourceVersionId: string;
  ordinal: number;
  headingPath: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  charStart: number;
  charEnd: number;
  textHash: string;
  origin: "source_original" | "user_note";
  reviewStatus: "unverified" | "approved";
  sourceTitle: string;
  sourceTrust: "untrusted" | "reviewed" | "trusted";
  versionNo: number;
  acquiredAt: string;
  normalizedTextAvailable: boolean;
  /**
   * Testo integrale del chunk, usato solo per calcolare la copertura dei
   * termini (§8). Non è lo snippet mostrato all'utente: quello passa sempre
   * da `parseHighlightedSnippet` con le sentinelle S7.
   */
  fullText: string;
}

export interface FtsCandidateRow extends CandidateRow {
  ftsScore: number;
  snippetRaw: string; // con sentinelle U+0002/U+0003
}

/**
 * `meta.rows_read` non è un campo tipizzato in modo stabile tra le versioni
 * di `@cloudflare/workers-types` (A8, punto aperto del design): letto in
 * modo defensivo via cast a oggetto generico, mai assunto presente.
 */
function extractRowsRead(meta: unknown): number | null {
  const value = (meta as Record<string, unknown> | undefined)?.rows_read;
  return typeof value === "number" ? value : null;
}

const BASE_SELECT = `
  c.id AS chunk_id, c.source_id, c.source_version_id, c.ordinal,
  c.heading_path, c.page_start, c.page_end, c.char_start, c.char_end,
  c.text_hash, c.origin, c.review_status, c.text AS full_text,
  s.title AS source_title, s.trust_level AS source_trust, sv.version_no, sv.created_at AS acquired_at,
  (sv.normalized_store IS NOT NULL) AS normalized_text_available
`;

function filterClause(
  filters: SearchFilters,
  startIndex: number,
): { sql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  let idx = startIndex;

  if (filters.sourceIds && filters.sourceIds.length > 0) {
    const placeholders = filters.sourceIds.map(() => `?${idx++}`).join(", ");
    clauses.push(`c.source_id IN (${placeholders})`);
    params.push(...filters.sourceIds);
  }
  if (filters.reviewStatus && filters.reviewStatus.length > 0) {
    const placeholders = filters.reviewStatus.map(() => `?${idx++}`).join(", ");
    clauses.push(`c.review_status IN (${placeholders})`);
    params.push(...filters.reviewStatus);
  }
  if (filters.minTrustLevel) {
    const order: Record<string, number> = { untrusted: 0, reviewed: 1, trusted: 2 };
    const minRank = order[filters.minTrustLevel];
    const allowed = Object.keys(order).filter((level) => order[level] >= minRank);
    const placeholders = allowed.map(() => `?${idx++}`).join(", ");
    clauses.push(`s.trust_level IN (${placeholders})`);
    params.push(...allowed);
  }

  return { sql: clauses.length > 0 ? ` AND ${clauses.join(" AND ")}` : "", params };
}

function mapRow(row: Record<string, unknown>): CandidateRow {
  return {
    chunkId: String(row.chunk_id),
    sourceId: String(row.source_id),
    sourceVersionId: String(row.source_version_id),
    ordinal: Number(row.ordinal),
    headingPath: (row.heading_path as string | null) ?? null,
    pageStart: (row.page_start as number | null) ?? null,
    pageEnd: (row.page_end as number | null) ?? null,
    charStart: Number(row.char_start),
    charEnd: Number(row.char_end),
    textHash: String(row.text_hash),
    origin: row.origin as CandidateRow["origin"],
    reviewStatus: row.review_status as CandidateRow["reviewStatus"],
    sourceTitle: String(row.source_title),
    sourceTrust: row.source_trust as CandidateRow["sourceTrust"],
    versionNo: Number(row.version_no),
    acquiredAt: String(row.acquired_at),
    normalizedTextAvailable: Boolean(row.normalized_text_available),
    fullText: String(row.full_text ?? ""),
  };
}

export interface FtsSearchResult {
  rows: FtsCandidateRow[];
  truncated: boolean;
  rowsRead: number | null; // meta.rows_read di D1, se esposto (A8: nome campo non verificato)
}

/**
 * Lista `fts` (§4.1). `matchExpr` deve già essere il risultato di
 * `toFtsQuery` (mai testo utente grezzo).
 */
export async function runFtsSearch(
  db: D1Database,
  params: { matchExpr: string; ownerId: string; limit: number; filters: SearchFilters },
): Promise<FtsSearchResult> {
  const [w0, w1, w2] = BM25_WEIGHTS;
  const extra = filterClause(params.filters, 4);
  const sql = `
    SELECT
      ${BASE_SELECT},
      -bm25(chunks_fts, ${w0}, ${w1}, ${w2}) AS fts_score,
      snippet(chunks_fts, 0, char(2), char(3), '…', 24) AS snippet_raw
    FROM chunks_fts
    JOIN chunks c           ON c.seq = chunks_fts.rowid
    JOIN source_versions sv ON sv.id = c.source_version_id
    JOIN sources s          ON s.id = c.source_id
    WHERE chunks_fts MATCH ?1
      AND c.owner_id = ?2
      AND c.is_current = 1
      AND c.review_status <> 'rejected'
      AND sv.status = 'indexed'
      ${extra.sql}
    ORDER BY bm25(chunks_fts, ${w0}, ${w1}, ${w2})
    LIMIT ?3;
  `;

  const stmt = db
    .prepare(sql)
    .bind(params.matchExpr, params.ownerId, params.limit, ...extra.params);
  const result = await stmt.all<Record<string, unknown>>();

  const rows = result.results.map((row) => ({
    ...mapRow(row),
    ftsScore: Number(row.fts_score),
    snippetRaw: String(row.snippet_raw ?? ""),
  }));

  return {
    rows,
    truncated: rows.length >= params.limit,
    rowsRead: extractRowsRead(result.meta),
  };
}

export interface IdentifierSearchResult {
  rows: CandidateRow[];
  rowsRead: number | null;
}

/** Lista `ident` (§4.3): uguaglianza esatta su `chunk_identifiers`. */
export async function runIdentifierSearch(
  db: D1Database,
  params: {
    scheme: string;
    value: string;
    ownerId: string;
    limit: number;
    filters: SearchFilters;
  },
): Promise<IdentifierSearchResult> {
  const extra = filterClause(params.filters, 5);
  const sql = `
    SELECT ${BASE_SELECT}
    FROM chunk_identifiers ci
    JOIN chunks c           ON c.id = ci.chunk_id
    JOIN source_versions sv ON sv.id = c.source_version_id
    JOIN sources s          ON s.id = c.source_id
    WHERE ci.scheme = ?1 AND ci.value = ?2
      AND c.owner_id = ?3 AND c.is_current = 1
      AND c.review_status <> 'rejected' AND sv.status = 'indexed'
      ${extra.sql}
    ORDER BY sv.created_at DESC, c.ordinal
    LIMIT ?4;
  `;

  const stmt = db
    .prepare(sql)
    .bind(params.scheme, params.value, params.ownerId, params.limit, ...extra.params);
  const result = await stmt.all<Record<string, unknown>>();

  return {
    rows: result.results.map(mapRow),
    rowsRead: extractRowsRead(result.meta),
  };
}

export interface IdentifierSchemeRow {
  scheme: string;
  pattern: string;
}

/** Registro degli schemi abilitati (`identifier_schemes`), per `extractIdentifiers`. */
export async function loadIdentifierSchemes(db: D1Database): Promise<IdentifierSchemeRow[]> {
  const result = await db
    .prepare("SELECT scheme, pattern FROM identifier_schemes WHERE enabled = 1")
    .all<{ scheme: string; pattern: string }>();
  return result.results;
}

/**
 * Converte lo snippet con sentinelle U+0002/U+0003 (S7) in testo pulito +
 * offset di evidenziazione. Nessun markup esce mai da questa funzione: se il
 * documento contiene letteralmente `<b>` o `&`, resta testo letterale
 * (invariante R7).
 */
export function parseHighlightedSnippet(raw: string): {
  text: string;
  highlights: { start: number; end: number }[];
} {
  let text = "";
  const highlights: { start: number; end: number }[] = [];
  let openStart: number | null = null;

  for (const ch of raw) {
    if (ch === HIGHLIGHT_START) {
      openStart = text.length;
      continue;
    }
    if (ch === HIGHLIGHT_END) {
      if (openStart !== null) {
        highlights.push({ start: openStart, end: text.length });
        openStart = null;
      }
      continue;
    }
    text += ch;
  }

  return { text, highlights };
}
