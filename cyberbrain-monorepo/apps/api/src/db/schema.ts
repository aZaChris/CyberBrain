import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * Tabella minima per validare la pipeline D1 + Drizzle end-to-end nella fase
 * di Fondazione (task 2).
 */
export const healthchecks = sqliteTable("healthchecks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  checkedAt: integer("checked_at", { mode: "timestamp" }).notNull(),
  note: text("note").notNull(),
});

/**
 * Knowledge Core (Task 3) — traduzione Drizzle del DDL normativo prodotto
 * dall'Architetto in `apps/api/docs/knowledge-core-schema.sql` (sezioni 1-3 e
 * 5-9; la sezione 4, FTS5 + trigger, e la sezione 10, seed dei registri, non
 * sono modellabili/seedabili in Drizzle e vivono in SQL scritto a mano:
 * vedi `migrations/0003_knowledge_core_fts.sql` e
 * `migrations/0004_seed_registries.sql`).
 *
 * Fonte di verità in caso di divergenza: il DDL dell'Architetto. Questo file
 * NON è stato confrontato con l'output reale di `drizzle-kit generate`
 * perché la shell non è disponibile in questa sessione (vedi report di
 * consegna) — punto aperto da chiudere in locale prima di considerare la
 * Task 3 completa.
 *
 * Enum: i valori ammessi sono definiti una sola volta come array `as const`
 * ed esportati, usati sia per il tipo TS (`text(col, { enum: [...] })`) sia
 * per il CHECK SQL esplicito, così il DB rifiuta valori fuori enum anche se
 * un chiamante bypassa i tipi TS (principio 5/11 della Constitution).
 */

// ----------------------------------------------------------------------------
// Enum condivisi
// ----------------------------------------------------------------------------

export const reviewStatusValues = ["unverified", "approved", "rejected"] as const;
export type ReviewStatus = (typeof reviewStatusValues)[number];

export const storageLocationValues = ["r2", "d1_inline"] as const;
export type StorageLocation = (typeof storageLocationValues)[number];

// ----------------------------------------------------------------------------
// 9. REGISTRI DI CONFIGURAZIONE — creati per primi: sono referenziati da FK
//    nelle sezioni 2 e 6. Il dominio (Cyber Security) vive nei dati seed di
//    0004, mai qui (principio 12).
// ----------------------------------------------------------------------------

export const identifierSchemes = sqliteTable(
  "identifier_schemes",
  {
    scheme: text("scheme").primaryKey(),
    label: text("label").notNull(),
    pattern: text("pattern").notNull(),
    enabled: integer("enabled").notNull().default(1),
  },
  (table) => ({
    enabledCheck: check("identifier_schemes_enabled_check", sql`${table.enabled} IN (0, 1)`),
  }),
);

export const conceptTypes = sqliteTable("concept_types", {
  conceptType: text("concept_type").primaryKey(),
  label: text("label").notNull(),
});

export const relationTypes = sqliteTable(
  "relation_types",
  {
    relation: text("relation").primaryKey(),
    label: text("label").notNull(),
    symmetric: integer("symmetric").notNull().default(0),
    inverseRelation: text("inverse_relation").references(
      (): AnySQLiteColumn => relationTypes.relation,
    ),
  },
  (table) => ({
    symmetricCheck: check("relation_types_symmetric_check", sql`${table.symmetric} IN (0, 1)`),
  }),
);

// ----------------------------------------------------------------------------
// 1. FONTI E VERSIONI
// ----------------------------------------------------------------------------

export const sourceKindValues = ["file", "url", "note"] as const;
export type SourceKind = (typeof sourceKindValues)[number];

export const sourceTrustLevelValues = ["untrusted", "reviewed", "trusted"] as const;
export type SourceTrustLevel = (typeof sourceTrustLevelValues)[number];

export const sourceVisibilityValues = ["private", "shared"] as const;
export type SourceVisibility = (typeof sourceVisibilityValues)[number];

export const sources = sqliteTable(
  "sources",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    title: text("title").notNull(),
    // Modalità di acquisizione, non formato né dominio: il formato sta in mimeType.
    kind: text("kind", { enum: sourceKindValues }).notNull(),
    canonicalUri: text("canonical_uri"),
    trustLevel: text("trust_level", { enum: sourceTrustLevelValues })
      .notNull()
      .default("untrusted"),
    visibility: text("visibility", { enum: sourceVisibilityValues })
      .notNull()
      .default("private"),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    ownerCanonicalUriUnique: uniqueIndex("sources_owner_id_canonical_uri_unique").on(
      table.ownerId,
      table.canonicalUri,
    ),
    ownerIdx: index("idx_sources_owner").on(table.ownerId, table.createdAt),
    kindCheck: check("sources_kind_check", sql`${table.kind} IN ('file', 'url', 'note')`),
    trustLevelCheck: check(
      "sources_trust_level_check",
      sql`${table.trustLevel} IN ('untrusted', 'reviewed', 'trusted')`,
    ),
    visibilityCheck: check(
      "sources_visibility_check",
      sql`${table.visibility} IN ('private', 'shared')`,
    ),
  }),
);

export const sourceVersionStatusValues = [
  "pending",
  "extracting",
  "scanning",
  "chunking",
  "indexing",
  "indexed",
  "failed",
  "quarantined",
  "superseded",
] as const;
export type SourceVersionStatus = (typeof sourceVersionStatusValues)[number];

export const injectionRiskValues = ["unknown", "low", "medium", "high"] as const;
export type InjectionRisk = (typeof injectionRiskValues)[number];

export const sourceVersions = sqliteTable(
  "source_versions",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    ownerId: text("owner_id").notNull(), // denormalizzato per filtrare l'ACL senza join
    versionNo: integer("version_no").notNull(),
    contentHash: text("content_hash").notNull(), // SHA-256 dei byte originali
    byteSize: integer("byte_size").notNull(),
    mimeType: text("mime_type"),
    // Indirezione di storage (decisione D5): 'r2' (bersaglio) oppure
    // 'd1_inline' (solo testo, MVP finché il bucket R2 non è approvato).
    originalStore: text("original_store", { enum: storageLocationValues }).notNull(),
    originalRef: text("original_ref").notNull(), // r2 key oppure inline_blobs.id
    normalizedStore: text("normalized_store", { enum: storageLocationValues }),
    normalizedRef: text("normalized_ref"),
    normalizedChars: integer("normalized_chars"), // lunghezza del testo normalizzato
    status: text("status", { enum: sourceVersionStatusValues })
      .notNull()
      .default("pending"),
    failureCode: text("failure_code"), // 'unsupported_mime' | 'needs_ocr' | 'extract_failed' | 'quota_stop' | ...
    failureDetail: text("failure_detail"),
    injectionRisk: text("injection_risk", { enum: injectionRiskValues })
      .notNull()
      .default("unknown"),
    indexedFtsAt: text("indexed_fts_at"), // NOT NULL => interrogabile senza AI (principio 3)
    indexedVectorAt: text("indexed_vector_at"), // NOT NULL => indice vettoriale derivato presente
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    sourceVersionNoUnique: uniqueIndex("source_versions_source_id_version_no_unique").on(
      table.sourceId,
      table.versionNo,
    ),
    sourceContentHashUnique: uniqueIndex(
      "source_versions_source_id_content_hash_unique",
    ).on(table.sourceId, table.contentHash), // stessi byte => nessuna nuova versione
    statusIdx: index("idx_versions_status").on(table.status, table.updatedAt),
    ownerIdx: index("idx_versions_owner").on(table.ownerId, table.createdAt),
    originalStoreCheck: check(
      "source_versions_original_store_check",
      sql`${table.originalStore} IN ('r2', 'd1_inline')`,
    ),
    normalizedStoreCheck: check(
      "source_versions_normalized_store_check",
      sql`${table.normalizedStore} IS NULL OR ${table.normalizedStore} IN ('r2', 'd1_inline')`,
    ),
    statusCheck: check(
      "source_versions_status_check",
      sql`${table.status} IN ('pending', 'extracting', 'scanning', 'chunking', 'indexing', 'indexed', 'failed', 'quarantined', 'superseded')`,
    ),
    injectionRiskCheck: check(
      "source_versions_injection_risk_check",
      sql`${table.injectionRisk} IN ('unknown', 'low', 'medium', 'high')`,
    ),
    normalizedPairCheck: check(
      "source_versions_normalized_pair_check",
      sql`(${table.normalizedStore} IS NULL) = (${table.normalizedRef} IS NULL)`,
    ),
  }),
);

// Testo (originale o normalizzato) tenuto in D1 quando R2 non è disponibile.
// Solo UTF-8: i binari richiedono R2 (nessun base64 in D1).
export const inlineBlobs = sqliteTable("inline_blobs", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  mediaType: text("media_type").notNull(),
  byteSize: integer("byte_size").notNull(), // limite applicativo: 128 KB
  content: text("content").notNull(),
  createdAt: text("created_at").notNull(),
});

// ----------------------------------------------------------------------------
// 2. CHUNK (unità citabile; contiene solo testo non generato dall'AI)
// ----------------------------------------------------------------------------

export const chunkOriginValues = ["source_original", "user_note"] as const;
export type ChunkOrigin = (typeof chunkOriginValues)[number];

export const chunks = sqliteTable(
  "chunks",
  {
    // content_rowid per FTS5 (migrazione 0003): NON è un ID pubblico.
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    id: text("id").notNull(), // ID citabile, deterministico: {source_version_id}:{ordinal} (decisione D4)
    sourceVersionId: text("source_version_id")
      .notNull()
      .references(() => sourceVersions.id, { onDelete: "cascade" }),
    sourceId: text("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    ownerId: text("owner_id").notNull(),
    ordinal: integer("ordinal").notNull(), // posizione nel documento
    headingPath: text("heading_path"), // es. "Capitolo 2 > Autenticazione > OAuth"
    pageStart: integer("page_start"),
    pageEnd: integer("page_end"),
    charStart: integer("char_start").notNull(), // offset sul testo normalizzato
    charEnd: integer("char_end").notNull(),
    text: text("text").notNull(), // testo originale, mai riscritto
    contextText: text("context_text"), // contesto generato: migliora la ricerca, NON è citabile
    textHash: text("text_hash").notNull(), // SHA-256 del testo normalizzato: dedup tra fonti
    tokenEstimate: integer("token_estimate"),
    origin: text("origin", { enum: chunkOriginValues }).notNull().default("source_original"), // contenuto AI vietato qui
    reviewStatus: text("review_status", { enum: reviewStatusValues })
      .notNull()
      .default("unverified"),
    embeddingModel: text("embedding_model"), // modello+dimensioni, per rigenerare l'indice
    vectorId: text("vector_id"),
    isCurrent: integer("is_current").notNull().default(1),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    idUnique: uniqueIndex("chunks_id_unique").on(table.id),
    sourceVersionOrdinalUnique: uniqueIndex(
      "chunks_source_version_id_ordinal_unique",
    ).on(table.sourceVersionId, table.ordinal), // idempotenza del passo `chunk`
    sourceIdx: index("idx_chunks_source").on(table.sourceId, table.isCurrent),
    ownerIdx: index("idx_chunks_owner").on(table.ownerId, table.isCurrent),
    hashIdx: index("idx_chunks_hash").on(table.textHash),
    provIdx: index("idx_chunks_prov").on(table.origin, table.reviewStatus),
    versionIdx: index("idx_chunks_version").on(table.sourceVersionId, table.ordinal),
    originCheck: check(
      "chunks_origin_check",
      sql`${table.origin} IN ('source_original', 'user_note')`,
    ),
    reviewStatusCheck: check(
      "chunks_review_status_check",
      sql`${table.reviewStatus} IN ('unverified', 'approved', 'rejected')`,
    ),
    isCurrentCheck: check("chunks_is_current_check", sql`${table.isCurrent} IN (0, 1)`),
    charRangeCheck: check("chunks_char_range_check", sql`${table.charEnd} > ${table.charStart}`),
  }),
);

// ----------------------------------------------------------------------------
// 3. IDENTIFICATORI TECNICI (percorso esatto, indipendente dal dominio)
// ----------------------------------------------------------------------------

export const chunkIdentifiers = sqliteTable(
  "chunk_identifiers",
  {
    chunkId: text("chunk_id")
      .notNull()
      .references(() => chunks.id, { onDelete: "cascade" }),
    scheme: text("scheme")
      .notNull()
      .references(() => identifierSchemes.scheme),
    value: text("value").notNull(), // normalizzato maiuscolo, es. 'CVE-2024-3094'
  },
  (table) => ({
    pk: primaryKey({ columns: [table.chunkId, table.scheme, table.value] }),
    lookupIdx: index("idx_ident_lookup").on(table.scheme, table.value),
  }),
);

// ----------------------------------------------------------------------------
// 5. ELEMENTI DERIVATI (estratti, note, riassunti e affermazioni AI)
//    Il contenuto AI non entra in `chunks` e non è mai evidenza di un fatto.
// ----------------------------------------------------------------------------

export const derivedItemOriginValues = [
  "source_extract",
  "user_note",
  "ai_summary",
  "ai_claim",
] as const;
export type DerivedItemOrigin = (typeof derivedItemOriginValues)[number];

export const derivedItems = sqliteTable(
  "derived_items",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    origin: text("origin", { enum: derivedItemOriginValues }).notNull(),
    reviewStatus: text("review_status", { enum: reviewStatusValues })
      .notNull()
      .default("unverified"),
    body: text("body").notNull(),
    model: text("model"), // obbligatorio per i contenuti AI, vietato altrove
    createdBy: text("created_by").notNull(), // id attore (utente o agente)
    createdAt: text("created_at").notNull(),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
  },
  (table) => ({
    ownerIdx: index("idx_derived_owner").on(table.ownerId, table.origin, table.reviewStatus),
    originCheck: check(
      "derived_items_origin_check",
      sql`${table.origin} IN ('source_extract', 'user_note', 'ai_summary', 'ai_claim')`,
    ),
    reviewStatusCheck: check(
      "derived_items_review_status_check",
      sql`${table.reviewStatus} IN ('unverified', 'approved', 'rejected')`,
    ),
    modelRequiredForAiCheck: check(
      "derived_items_model_required_check",
      sql`(${table.origin} IN ('ai_summary', 'ai_claim')) = (${table.model} IS NOT NULL)`,
    ),
    reviewedAtCheck: check(
      "derived_items_reviewed_at_check",
      sql`(${table.reviewStatus} = 'unverified') = (${table.reviewedAt} IS NULL)`,
    ),
  }),
);

export const derivedEvidence = sqliteTable(
  "derived_evidence",
  {
    derivedId: text("derived_id")
      .notNull()
      .references(() => derivedItems.id, { onDelete: "cascade" }),
    chunkId: text("chunk_id")
      .notNull()
      .references(() => chunks.id, { onDelete: "cascade" }),
    quote: text("quote"), // estratto verbatim dal chunk
    quoteCharStart: integer("quote_char_start"), // offset DENTRO chunks.text
    quoteCharEnd: integer("quote_char_end"),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.derivedId, table.chunkId] }),
    chunkIdx: index("idx_derived_evidence_chunk").on(table.chunkId),
    quoteRangeCheck: check(
      "derived_evidence_quote_range_check",
      sql`${table.quote} IS NULL OR (${table.quoteCharStart} IS NOT NULL AND ${table.quoteCharEnd} > ${table.quoteCharStart})`,
    ),
  }),
);

// ----------------------------------------------------------------------------
// 6. GRAFO DELLA CONOSCENZA
// ----------------------------------------------------------------------------

export const conceptOriginValues = ["source_original", "user_note", "ai_claim"] as const;
export type ConceptOrigin = (typeof conceptOriginValues)[number];

export const concepts = sqliteTable(
  "concepts",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    label: text("label").notNull(),
    conceptType: text("concept_type")
      .notNull()
      .references(() => conceptTypes.conceptType),
    externalId: text("external_id"), // es. 'CWE-79', 'T1059' (nessun significato nel core)
    description: text("description"),
    origin: text("origin", { enum: conceptOriginValues }).notNull().default("ai_claim"),
    reviewStatus: text("review_status", { enum: reviewStatusValues })
      .notNull()
      .default("unverified"),
    createdAt: text("created_at").notNull(),
    // Aggiunte in 0005_review_queue_audit.sql (Task 6, fase 1): assenti nel
    // DDL originale di Task 3, necessarie perché l'endpoint di revisione
    // tracci "chi" e "quando" ha approvato/rifiutato un concetto, non solo
    // `review_status`. Stesso invariante di `derived_items`.
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
  },
  (table) => ({
    ownerTypeLabelUnique: uniqueIndex("concepts_owner_id_concept_type_label_unique").on(
      table.ownerId,
      table.conceptType,
      table.label,
    ),
    ownerIdx: index("idx_concepts_owner").on(table.ownerId, table.conceptType),
    extIdx: index("idx_concepts_ext").on(table.externalId),
    originCheck: check(
      "concepts_origin_check",
      sql`${table.origin} IN ('source_original', 'user_note', 'ai_claim')`,
    ),
    reviewStatusCheck: check(
      "concepts_review_status_check",
      sql`${table.reviewStatus} IN ('unverified', 'approved', 'rejected')`,
    ),
    reviewedAtCheck: check(
      "concepts_reviewed_at_check",
      sql`(${table.reviewStatus} = 'unverified') = (${table.reviewedAt} IS NULL)`,
    ),
  }),
);

export const conceptAliases = sqliteTable(
  "concept_aliases",
  {
    conceptId: text("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.conceptId, table.alias] }),
  }),
);

export const conceptMentions = sqliteTable(
  "concept_mentions",
  {
    conceptId: text("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    chunkId: text("chunk_id")
      .notNull()
      .references(() => chunks.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.conceptId, table.chunkId] }),
    chunkIdx: index("idx_mentions_chunk").on(table.chunkId),
  }),
);

export const edges = sqliteTable(
  "edges",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    srcId: text("src_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    dstId: text("dst_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    relation: text("relation")
      .notNull()
      .references(() => relationTypes.relation),
    origin: text("origin", { enum: conceptOriginValues }).notNull(),
    reviewStatus: text("review_status", { enum: reviewStatusValues })
      .notNull()
      .default("unverified"),
    confidence: real("confidence"), // solo per archi proposti dall'AI
    createdAt: text("created_at").notNull(),
    // Aggiunte in 0005_review_queue_audit.sql (Task 6, fase 1): vedi nota su
    // `concepts` sopra, stesso motivo.
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
  },
  (table) => ({
    srcDstRelationUnique: uniqueIndex("edges_src_id_dst_id_relation_unique").on(
      table.srcId,
      table.dstId,
      table.relation,
    ),
    srcIdx: index("idx_edges_src").on(table.srcId, table.relation),
    dstIdx: index("idx_edges_dst").on(table.dstId, table.relation),
    originCheck: check(
      "edges_origin_check",
      sql`${table.origin} IN ('source_original', 'user_note', 'ai_claim')`,
    ),
    reviewStatusCheck: check(
      "edges_review_status_check",
      sql`${table.reviewStatus} IN ('unverified', 'approved', 'rejected')`,
    ),
    noSelfLoopCheck: check("edges_no_self_loop_check", sql`${table.srcId} <> ${table.dstId}`),
    confidenceOnlyAiCheck: check(
      "edges_confidence_only_ai_check",
      sql`${table.origin} = 'ai_claim' OR ${table.confidence} IS NULL`,
    ),
    reviewedAtCheck: check(
      "edges_reviewed_at_check",
      sql`(${table.reviewStatus} = 'unverified') = (${table.reviewedAt} IS NULL)`,
    ),
  }),
);

export const edgeEvidence = sqliteTable(
  "edge_evidence",
  {
    edgeId: text("edge_id")
      .notNull()
      .references(() => edges.id, { onDelete: "cascade" }),
    chunkId: text("chunk_id")
      .notNull()
      .references(() => chunks.id, { onDelete: "cascade" }),
    quote: text("quote"),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.edgeId, table.chunkId] }),
    chunkIdx: index("idx_edge_evidence_chunk").on(table.chunkId),
  }),
);

// ----------------------------------------------------------------------------
// 7. PIPELINE DI INGESTIONE (la coda trasporta solo id; lo stato sta qui)
// ----------------------------------------------------------------------------

export const ingestionStepValues = ["extract", "scan", "chunk", "index", "embed", "graph"] as const;
export type IngestionStep = (typeof ingestionStepValues)[number];

export const ingestionStateValues = ["pending", "running", "done", "failed", "skipped"] as const;
export type IngestionState = (typeof ingestionStateValues)[number];

export const ingestionJobs = sqliteTable(
  "ingestion_jobs",
  {
    id: text("id").primaryKey(),
    sourceVersionId: text("source_version_id")
      .notNull()
      .references(() => sourceVersions.id, { onDelete: "cascade" }),
    ownerId: text("owner_id").notNull(),
    step: text("step", { enum: ingestionStepValues }).notNull(),
    state: text("state", { enum: ingestionStateValues }).notNull().default("pending"),
    cursor: integer("cursor").notNull().default(0), // ripresa entro il limite CPU di 10 ms
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    sourceVersionStepUnique: uniqueIndex("ingestion_jobs_source_version_id_step_unique").on(
      table.sourceVersionId,
      table.step,
    ), // un job per passo: idempotenza
    stateIdx: index("idx_jobs_state").on(table.state, table.updatedAt),
    stepCheck: check(
      "ingestion_jobs_step_check",
      sql`${table.step} IN ('extract', 'scan', 'chunk', 'index', 'embed', 'graph')`,
    ),
    stateCheck: check(
      "ingestion_jobs_state_check",
      sql`${table.state} IN ('pending', 'running', 'done', 'failed', 'skipped')`,
    ),
  }),
);

// ----------------------------------------------------------------------------
// 8. QUOTA E ALLERTA PRIMA DELLA DEGRADAZIONE (Constitution principio 2)
// ----------------------------------------------------------------------------

export const quotaMetricValues = [
  "d1_rows_written",
  "d1_rows_read",
  "queue_ops",
  "ai_calls",
  "vector_dims_stored",
] as const;
export type QuotaMetric = (typeof quotaMetricValues)[number];

// Consumo misurato (non stimato) per giorno UTC. Una riga per metrica/giorno,
// aggiornata in upsert una volta per passo di pipeline, non per chunk.
export const quotaUsageDay = sqliteTable(
  "quota_usage_day",
  {
    day: text("day").notNull(), // 'YYYY-MM-DD' UTC
    metric: text("metric", { enum: quotaMetricValues }).notNull(),
    value: integer("value").notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.day, table.metric] }),
    metricCheck: check(
      "quota_usage_day_metric_check",
      sql`${table.metric} IN ('d1_rows_written', 'd1_rows_read', 'queue_ops', 'ai_calls', 'vector_dims_stored')`,
    ),
  }),
);

export const opsEventLevelValues = ["info", "warning", "alert", "error"] as const;
export type OpsEventLevel = (typeof opsEventLevelValues)[number];

// Eventi operativi append-only: alert di quota, quarantene, degradazioni.
// È la sorgente dell'alert visibile richiesto prima di qualunque degradazione
// (Constitution principio 2).
export const opsEvents = sqliteTable(
  "ops_events",
  {
    id: text("id").primaryKey(),
    ts: text("ts").notNull(),
    level: text("level", { enum: opsEventLevelValues }).notNull(),
    // 'quota_warning' | 'quota_alert' | 'ingestion_stopped' | 'quarantined' |
    // 'extract_failed' | 'vector_disabled' | ... (valori non vincolati da CHECK
    // nel DDL originale: estensibili senza migrazione).
    code: text("code").notNull(),
    ownerId: text("owner_id"), // NULL per eventi di sistema
    subject: text("subject"), // id della fonte/versione/job coinvolto
    detail: text("detail"), // JSON: numeri e soglie, mai contenuto del documento (principio 8)
  },
  (table) => ({
    tsIdx: index("idx_ops_events_ts").on(table.ts),
    codeIdx: index("idx_ops_events_code").on(table.code, table.ts),
    levelCheck: check(
      "ops_events_level_check",
      sql`${table.level} IN ('info', 'warning', 'alert', 'error')`,
    ),
  }),
);

// ----------------------------------------------------------------------------
// 9. REGISTRI DI CONFIGURAZIONE — tipi riassunti per comodità dei chiamanti.
//    (Le tabelle sono dichiarate in testa al file: devono esistere prima delle
//    FK delle sezioni 2 e 6.)
// ----------------------------------------------------------------------------

export type IdentifierScheme = typeof identifierSchemes.$inferSelect;
export type ConceptType = typeof conceptTypes.$inferSelect;
export type RelationType = typeof relationTypes.$inferSelect;
