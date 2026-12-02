/**
 * Review queue (Task 6, fase 1): coda di proposte `review_status='unverified'`
 * su `derived_items`, `concepts` ed `edges`. Nessuna tabella nuova (D2/D3 del
 * Knowledge Core): la coda è la query, non uno stato a parte.
 *
 * SQL grezzo e parametrizzato, stesso stile di `src/search/fts.ts` (Drizzle
 * non è usato per le query applicative in questo repository: resta solo come
 * sorgente dei tipi/migrazioni, vedi `knowledge-core-design.md` §9). Ogni
 * query filtra sempre `owner_id` sia sull'elemento proposto sia sul chunk di
 * evidenza (principio 7/I7): un'evidenza che punta a un chunk di un altro
 * owner non può mai comparire, per costruzione della query, non per un
 * controllo applicativo a valle.
 *
 * Invariante "nessuna proposta senza evidenza su un chunk reale" (criterio di
 * accettazione 2 del dispatch): le tre liste usano JOIN (non LEFT JOIN) tra
 * la tabella della proposta e la sua evidenza (`derived_evidence` /
 * `concept_mentions` / `edge_evidence`) più i chunk reali — una proposta con
 * zero righe di evidenza valide non produce alcuna riga e quindi non entra
 * mai nell'elenco restituito da `listReviewQueue`.
 */

import { provenanceLabel } from "./provenance";

export type ReviewQueueKind = "derived_item" | "concept" | "edge";
export type ReviewDecision = "approved" | "rejected";

export interface ReviewEvidenceRef {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  versionId: string;
  versionNo: number;
  quote: string | null;
  provenance: {
    origin: "source_original" | "user_note";
    reviewStatus: "unverified" | "approved";
    sourceTrust: "untrusted" | "reviewed" | "trusted";
    label: "contenuto_originale" | "nota_utente" | "conoscenza_approvata" | "suggerimento_non_verificato";
  };
}

export interface ReviewQueueItem {
  kind: ReviewQueueKind;
  id: string;
  origin: string;
  reviewStatus: "unverified";
  createdAt: string;
  createdBy: string | null; // solo derived_items ha un attore esplicito
  model: string | null; // obbligatorio solo per origin ai_summary/ai_claim
  summary: string; // testo breve mostrabile: body, label+tipo, o relazione
  evidence: ReviewEvidenceRef[];
}

// ----------------------------------------------------------------------------
// Riga grezza comune alle tre liste (colonne condivise del chunk di evidenza)
// ----------------------------------------------------------------------------

interface EvidenceColumns {
  chunk_id: string;
  quote: string | null;
  source_id: string;
  version_id: string;
  chunk_origin: string;
  chunk_review_status: string;
  source_title: string;
  source_trust: string;
  version_no: number;
}

function toEvidenceRef(row: EvidenceColumns): ReviewEvidenceRef {
  const origin = row.chunk_origin as ReviewEvidenceRef["provenance"]["origin"];
  const reviewStatus = row.chunk_review_status as ReviewEvidenceRef["provenance"]["reviewStatus"];
  const sourceTrust = row.source_trust as ReviewEvidenceRef["provenance"]["sourceTrust"];
  return {
    chunkId: row.chunk_id,
    sourceId: row.source_id,
    sourceTitle: row.source_title,
    versionId: row.version_id,
    versionNo: Number(row.version_no),
    quote: row.quote ?? null,
    provenance: {
      origin,
      reviewStatus,
      sourceTrust,
      label: provenanceLabel({ origin, reviewStatus, sourceTrust }),
    },
  };
}

// ----------------------------------------------------------------------------
// Query 1 — derived_items (riassunti/affermazioni/estratti/note con evidenza)
// ----------------------------------------------------------------------------

interface DerivedItemRow extends EvidenceColumns {
  item_id: string;
  item_origin: string;
  item_body: string;
  item_model: string | null;
  item_created_by: string;
  item_created_at: string;
}

const DERIVED_ITEMS_SQL = `
  SELECT
    di.id AS item_id, di.origin AS item_origin, di.body AS item_body,
    di.model AS item_model, di.created_by AS item_created_by, di.created_at AS item_created_at,
    de.chunk_id AS chunk_id, de.quote AS quote,
    c.source_id AS source_id, c.source_version_id AS version_id,
    c.origin AS chunk_origin, c.review_status AS chunk_review_status,
    s.title AS source_title, s.trust_level AS source_trust, sv.version_no AS version_no
  FROM derived_items di
  JOIN derived_evidence de ON de.derived_id = di.id
  JOIN chunks c ON c.id = de.chunk_id AND c.owner_id = ?1 AND c.review_status <> 'rejected' AND c.is_current = 1
  JOIN sources s ON s.id = c.source_id
  JOIN source_versions sv ON sv.id = c.source_version_id
  WHERE di.owner_id = ?1 AND di.review_status = 'unverified'
  ORDER BY di.created_at ASC, di.id ASC, de.chunk_id ASC;
`;

// ----------------------------------------------------------------------------
// Query 2 — concepts (nodi del grafo), evidenza via concept_mentions
// ----------------------------------------------------------------------------

interface ConceptRow extends EvidenceColumns {
  item_id: string;
  item_origin: string;
  item_label: string;
  item_concept_type: string;
  item_created_at: string;
}

const CONCEPTS_SQL = `
  SELECT
    co.id AS item_id, co.origin AS item_origin, co.label AS item_label,
    co.concept_type AS item_concept_type, co.created_at AS item_created_at,
    cm.chunk_id AS chunk_id, NULL AS quote,
    c.source_id AS source_id, c.source_version_id AS version_id,
    c.origin AS chunk_origin, c.review_status AS chunk_review_status,
    s.title AS source_title, s.trust_level AS source_trust, sv.version_no AS version_no
  FROM concepts co
  JOIN concept_mentions cm ON cm.concept_id = co.id
  JOIN chunks c ON c.id = cm.chunk_id AND c.owner_id = ?1 AND c.review_status <> 'rejected' AND c.is_current = 1
  JOIN sources s ON s.id = c.source_id
  JOIN source_versions sv ON sv.id = c.source_version_id
  WHERE co.owner_id = ?1 AND co.review_status = 'unverified'
  ORDER BY co.created_at ASC, co.id ASC, cm.chunk_id ASC;
`;

// ----------------------------------------------------------------------------
// Query 3 — edges (archi del grafo), evidenza via edge_evidence
// ----------------------------------------------------------------------------

interface EdgeRow extends EvidenceColumns {
  item_id: string;
  item_origin: string;
  item_relation: string;
  item_created_at: string;
  src_label: string;
  dst_label: string;
}

const EDGES_SQL = `
  SELECT
    e.id AS item_id, e.origin AS item_origin, e.relation AS item_relation, e.created_at AS item_created_at,
    src.label AS src_label, dst.label AS dst_label,
    ee.chunk_id AS chunk_id, ee.quote AS quote,
    c.source_id AS source_id, c.source_version_id AS version_id,
    c.origin AS chunk_origin, c.review_status AS chunk_review_status,
    s.title AS source_title, s.trust_level AS source_trust, sv.version_no AS version_no
  FROM edges e
  JOIN concepts src ON src.id = e.src_id
  JOIN concepts dst ON dst.id = e.dst_id
  JOIN edge_evidence ee ON ee.edge_id = e.id
  JOIN chunks c ON c.id = ee.chunk_id AND c.owner_id = ?1 AND c.review_status <> 'rejected' AND c.is_current = 1
  JOIN sources s ON s.id = c.source_id
  JOIN source_versions sv ON sv.id = c.source_version_id
  WHERE e.owner_id = ?1 AND e.review_status = 'unverified'
  ORDER BY e.created_at ASC, e.id ASC, ee.chunk_id ASC;
`;

// ----------------------------------------------------------------------------
// Raggruppamento righe→item: funzione pura, testabile senza D1 (stesso
// principio di `buildSearchResults` in routes/search.ts).
// ----------------------------------------------------------------------------

export function groupDerivedItemRows(rows: DerivedItemRow[]): ReviewQueueItem[] {
  const byId = new Map<string, ReviewQueueItem>();
  for (const row of rows) {
    let item = byId.get(row.item_id);
    if (!item) {
      item = {
        kind: "derived_item",
        id: row.item_id,
        origin: row.item_origin,
        reviewStatus: "unverified",
        createdAt: row.item_created_at,
        createdBy: row.item_created_by,
        model: row.item_model,
        summary: row.item_body,
        evidence: [],
      };
      byId.set(row.item_id, item);
    }
    item.evidence.push(toEvidenceRef(row));
  }
  return Array.from(byId.values()).filter((item) => item.evidence.length > 0);
}

export function groupConceptRows(rows: ConceptRow[]): ReviewQueueItem[] {
  const byId = new Map<string, ReviewQueueItem>();
  for (const row of rows) {
    let item = byId.get(row.item_id);
    if (!item) {
      item = {
        kind: "concept",
        id: row.item_id,
        origin: row.item_origin,
        reviewStatus: "unverified",
        createdAt: row.item_created_at,
        createdBy: null,
        model: null,
        summary: `${row.item_label} (${row.item_concept_type})`,
        evidence: [],
      };
      byId.set(row.item_id, item);
    }
    item.evidence.push(toEvidenceRef(row));
  }
  return Array.from(byId.values()).filter((item) => item.evidence.length > 0);
}

export function groupEdgeRows(rows: EdgeRow[]): ReviewQueueItem[] {
  const byId = new Map<string, ReviewQueueItem>();
  for (const row of rows) {
    let item = byId.get(row.item_id);
    if (!item) {
      item = {
        kind: "edge",
        id: row.item_id,
        origin: row.item_origin,
        reviewStatus: "unverified",
        createdAt: row.item_created_at,
        createdBy: null,
        model: null,
        summary: `${row.src_label} —${row.item_relation}→ ${row.dst_label}`,
        evidence: [],
      };
      byId.set(row.item_id, item);
    }
    item.evidence.push(toEvidenceRef(row));
  }
  return Array.from(byId.values()).filter((item) => item.evidence.length > 0);
}

/** Ordina per `createdAt` crescente (FIFO: le proposte più vecchie prima). */
export function mergeReviewQueueItems(groups: ReviewQueueItem[][]): ReviewQueueItem[] {
  return groups.flat().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

export async function listReviewQueue(db: D1Database, ownerId: string): Promise<ReviewQueueItem[]> {
  const [derivedResult, conceptResult, edgeResult] = await Promise.all([
    db.prepare(DERIVED_ITEMS_SQL).bind(ownerId).all<DerivedItemRow>(),
    db.prepare(CONCEPTS_SQL).bind(ownerId).all<ConceptRow>(),
    db.prepare(EDGES_SQL).bind(ownerId).all<EdgeRow>(),
  ]);
  return mergeReviewQueueItems([
    groupDerivedItemRows(derivedResult.results),
    groupConceptRows(conceptResult.results),
    groupEdgeRows(edgeResult.results),
  ]);
}

// ----------------------------------------------------------------------------
// Ricerca e decisione per id (approve/reject)
// ----------------------------------------------------------------------------

const TABLE_BY_KIND: Record<ReviewQueueKind, string> = {
  derived_item: "derived_items",
  concept: "concepts",
  edge: "edges",
};

interface FindResultRow {
  kind: ReviewQueueKind;
  id: string;
  review_status: string;
}

const FIND_SQL = `
  SELECT 'derived_item' AS kind, id, review_status FROM derived_items WHERE id = ?1 AND owner_id = ?2
  UNION ALL
  SELECT 'concept' AS kind, id, review_status FROM concepts WHERE id = ?1 AND owner_id = ?2
  UNION ALL
  SELECT 'edge' AS kind, id, review_status FROM edges WHERE id = ?1 AND owner_id = ?2
  LIMIT 1;
`;

export interface ReviewTarget {
  kind: ReviewQueueKind;
  id: string;
  reviewStatus: "unverified" | "approved" | "rejected";
}

/**
 * Isolamento per `owner_id` (I7): la query filtra sempre `owner_id = ?2`, per
 * ogni tabella. Un id che esiste ma appartiene a un altro owner non produce
 * alcuna riga — indistinguibile da un id inesistente (404 in entrambi i
 * casi, nessuna fuga di informazione sull'esistenza altrui).
 */
export async function findReviewTarget(
  db: D1Database,
  params: { id: string; ownerId: string },
): Promise<ReviewTarget | null> {
  const result = await db.prepare(FIND_SQL).bind(params.id, params.ownerId).all<FindResultRow>();
  const row = result.results[0];
  if (!row) return null;
  return { kind: row.kind, id: row.id, reviewStatus: row.review_status as ReviewTarget["reviewStatus"] };
}

export interface DecideReviewResult {
  outcome: "decided" | "already_decided";
}

/**
 * Unica funzione del repository autorizzata a scrivere `review_status` /
 * `reviewed_by` / `reviewed_at` (principio 7): nessun percorso dell'agente o
 * del consumer di coda importa questo simbolo. La clausola
 * `review_status = 'unverified'` nel WHERE impedisce di sovrascrivere una
 * decisione già presa (I6, "approved non riscrivibile") anche in caso di
 * race: due richieste concorrenti sullo stesso id, solo la prima scrive
 * (`meta.changes === 1`), la seconda ottiene `already_decided`.
 */
export async function decideReviewItem(
  db: D1Database,
  params: { kind: ReviewQueueKind; id: string; ownerId: string; reviewedBy: string; decision: ReviewDecision },
): Promise<DecideReviewResult> {
  const table = TABLE_BY_KIND[params.kind];
  const sql = `
    UPDATE ${table}
    SET review_status = ?1, reviewed_by = ?2, reviewed_at = ?3
    WHERE id = ?4 AND owner_id = ?5 AND review_status = 'unverified';
  `;
  const result = await db
    .prepare(sql)
    .bind(params.decision, params.reviewedBy, new Date().toISOString(), params.id, params.ownerId)
    .run();
  const changes = (result.meta as { changes?: number } | undefined)?.changes ?? 0;
  return { outcome: changes > 0 ? "decided" : "already_decided" };
}
