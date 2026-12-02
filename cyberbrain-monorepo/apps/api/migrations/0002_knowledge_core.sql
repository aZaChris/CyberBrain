-- Knowledge Core — tabelle non virtuali (Task 3).
--
-- Scritta a mano da `src/db/schema.ts` perché in questa sessione la shell
-- non è disponibile (`filesystem read confinement is unavailable on this
-- platform`): NON è stato possibile eseguire
-- `pnpm --filter @cyberbrain/api run db:generate` né confrontarne l'output.
-- Prima di considerare la Task 3 completa, rigenerare con drizzle-kit e
-- diff contro questo file (vedi report di consegna, punto aperto).
--
-- Ordine di creazione: i registri (identifier_schemes, concept_types,
-- relation_types) sono creati per primi perché referenziati da FK nelle
-- tabelle `chunk_identifiers`, `concepts` ed `edges` — coerente con la nota
-- dell'Architetto in `docs/knowledge-core-schema.sql`. Il seed dei registri
-- è nella migrazione 0004, non qui.
--
-- Fonte normativa: `apps/api/docs/knowledge-core-schema.sql` (sezioni 1-3 e
-- 5-9). La sezione 4 (FTS5 + trigger) è in `0003_knowledge_core_fts.sql`.

-- ============================================================================
-- Registri (sezione 9 del DDL normativo)
-- ============================================================================

CREATE TABLE `identifier_schemes` (
	`scheme` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`pattern` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "identifier_schemes_enabled_check" CHECK("identifier_schemes"."enabled" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `concept_types` (
	`concept_type` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `relation_types` (
	`relation` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`symmetric` integer DEFAULT 0 NOT NULL,
	`inverse_relation` text,
	CONSTRAINT "relation_types_symmetric_check" CHECK("relation_types"."symmetric" IN (0, 1)),
	FOREIGN KEY (`inverse_relation`) REFERENCES `relation_types`(`relation`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

-- ============================================================================
-- 1. FONTI E VERSIONI
-- ============================================================================

CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`canonical_uri` text,
	`trust_level` text DEFAULT 'untrusted' NOT NULL,
	`visibility` text DEFAULT 'private' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "sources_kind_check" CHECK("sources"."kind" IN ('file', 'url', 'note')),
	CONSTRAINT "sources_trust_level_check" CHECK("sources"."trust_level" IN ('untrusted', 'reviewed', 'trusted')),
	CONSTRAINT "sources_visibility_check" CHECK("sources"."visibility" IN ('private', 'shared'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_owner_id_canonical_uri_unique` ON `sources` (`owner_id`,`canonical_uri`);
--> statement-breakpoint
CREATE INDEX `idx_sources_owner` ON `sources` (`owner_id`,`created_at`);
--> statement-breakpoint

CREATE TABLE `source_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`version_no` integer NOT NULL,
	`content_hash` text NOT NULL,
	`byte_size` integer NOT NULL,
	`mime_type` text,
	`original_store` text NOT NULL,
	`original_ref` text NOT NULL,
	`normalized_store` text,
	`normalized_ref` text,
	`normalized_chars` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`failure_code` text,
	`failure_detail` text,
	`injection_risk` text DEFAULT 'unknown' NOT NULL,
	`indexed_fts_at` text,
	`indexed_vector_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "source_versions_original_store_check" CHECK("source_versions"."original_store" IN ('r2', 'd1_inline')),
	CONSTRAINT "source_versions_normalized_store_check" CHECK("source_versions"."normalized_store" IS NULL OR "source_versions"."normalized_store" IN ('r2', 'd1_inline')),
	CONSTRAINT "source_versions_status_check" CHECK("source_versions"."status" IN ('pending', 'extracting', 'scanning', 'chunking', 'indexing', 'indexed', 'failed', 'quarantined', 'superseded')),
	CONSTRAINT "source_versions_injection_risk_check" CHECK("source_versions"."injection_risk" IN ('unknown', 'low', 'medium', 'high')),
	CONSTRAINT "source_versions_normalized_pair_check" CHECK(("source_versions"."normalized_store" IS NULL) = ("source_versions"."normalized_ref" IS NULL)),
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_versions_source_id_version_no_unique` ON `source_versions` (`source_id`,`version_no`);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_versions_source_id_content_hash_unique` ON `source_versions` (`source_id`,`content_hash`);
--> statement-breakpoint
CREATE INDEX `idx_versions_status` ON `source_versions` (`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX `idx_versions_owner` ON `source_versions` (`owner_id`,`created_at`);
--> statement-breakpoint

CREATE TABLE `inline_blobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`media_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`content` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint

-- ============================================================================
-- 2. CHUNK (unità citabile; contiene solo testo non generato dall'AI)
-- ============================================================================

CREATE TABLE `chunks` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`source_version_id` text NOT NULL,
	`source_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`heading_path` text,
	`page_start` integer,
	`page_end` integer,
	`char_start` integer NOT NULL,
	`char_end` integer NOT NULL,
	`text` text NOT NULL,
	`context_text` text,
	`text_hash` text NOT NULL,
	`token_estimate` integer,
	`origin` text DEFAULT 'source_original' NOT NULL,
	`review_status` text DEFAULT 'unverified' NOT NULL,
	`embedding_model` text,
	`vector_id` text,
	`is_current` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "chunks_origin_check" CHECK("chunks"."origin" IN ('source_original', 'user_note')),
	CONSTRAINT "chunks_review_status_check" CHECK("chunks"."review_status" IN ('unverified', 'approved', 'rejected')),
	CONSTRAINT "chunks_is_current_check" CHECK("chunks"."is_current" IN (0, 1)),
	CONSTRAINT "chunks_char_range_check" CHECK("chunks"."char_end" > "chunks"."char_start"),
	FOREIGN KEY (`source_version_id`) REFERENCES `source_versions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chunks_id_unique` ON `chunks` (`id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `chunks_source_version_id_ordinal_unique` ON `chunks` (`source_version_id`,`ordinal`);
--> statement-breakpoint
CREATE INDEX `idx_chunks_source` ON `chunks` (`source_id`,`is_current`);
--> statement-breakpoint
CREATE INDEX `idx_chunks_owner` ON `chunks` (`owner_id`,`is_current`);
--> statement-breakpoint
CREATE INDEX `idx_chunks_hash` ON `chunks` (`text_hash`);
--> statement-breakpoint
CREATE INDEX `idx_chunks_prov` ON `chunks` (`origin`,`review_status`);
--> statement-breakpoint
CREATE INDEX `idx_chunks_version` ON `chunks` (`source_version_id`,`ordinal`);
--> statement-breakpoint

-- ============================================================================
-- 3. IDENTIFICATORI TECNICI (percorso esatto, indipendente dal dominio)
-- ============================================================================

CREATE TABLE `chunk_identifiers` (
	`chunk_id` text NOT NULL,
	`scheme` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`chunk_id`, `scheme`, `value`),
	FOREIGN KEY (`chunk_id`) REFERENCES `chunks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scheme`) REFERENCES `identifier_schemes`(`scheme`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_ident_lookup` ON `chunk_identifiers` (`scheme`,`value`);
--> statement-breakpoint

-- ============================================================================
-- 5. ELEMENTI DERIVATI (estratti, note, riassunti e affermazioni AI)
-- ============================================================================

CREATE TABLE `derived_items` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`origin` text NOT NULL,
	`review_status` text DEFAULT 'unverified' NOT NULL,
	`body` text NOT NULL,
	`model` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`reviewed_by` text,
	`reviewed_at` text,
	CONSTRAINT "derived_items_origin_check" CHECK("derived_items"."origin" IN ('source_extract', 'user_note', 'ai_summary', 'ai_claim')),
	CONSTRAINT "derived_items_review_status_check" CHECK("derived_items"."review_status" IN ('unverified', 'approved', 'rejected')),
	CONSTRAINT "derived_items_model_required_check" CHECK(("derived_items"."origin" IN ('ai_summary', 'ai_claim')) = ("derived_items"."model" IS NOT NULL)),
	CONSTRAINT "derived_items_reviewed_at_check" CHECK(("derived_items"."review_status" = 'unverified') = ("derived_items"."reviewed_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_derived_owner` ON `derived_items` (`owner_id`,`origin`,`review_status`);
--> statement-breakpoint

CREATE TABLE `derived_evidence` (
	`derived_id` text NOT NULL,
	`chunk_id` text NOT NULL,
	`quote` text,
	`quote_char_start` integer,
	`quote_char_end` integer,
	PRIMARY KEY(`derived_id`, `chunk_id`),
	CONSTRAINT "derived_evidence_quote_range_check" CHECK("derived_evidence"."quote" IS NULL OR ("derived_evidence"."quote_char_start" IS NOT NULL AND "derived_evidence"."quote_char_end" > "derived_evidence"."quote_char_start")),
	FOREIGN KEY (`derived_id`) REFERENCES `derived_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chunk_id`) REFERENCES `chunks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_derived_evidence_chunk` ON `derived_evidence` (`chunk_id`);
--> statement-breakpoint

-- ============================================================================
-- 6. GRAFO DELLA CONOSCENZA
-- ============================================================================

CREATE TABLE `concepts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`label` text NOT NULL,
	`concept_type` text NOT NULL,
	`external_id` text,
	`description` text,
	`origin` text DEFAULT 'ai_claim' NOT NULL,
	`review_status` text DEFAULT 'unverified' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "concepts_origin_check" CHECK("concepts"."origin" IN ('source_original', 'user_note', 'ai_claim')),
	CONSTRAINT "concepts_review_status_check" CHECK("concepts"."review_status" IN ('unverified', 'approved', 'rejected')),
	FOREIGN KEY (`concept_type`) REFERENCES `concept_types`(`concept_type`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `concepts_owner_id_concept_type_label_unique` ON `concepts` (`owner_id`,`concept_type`,`label`);
--> statement-breakpoint
CREATE INDEX `idx_concepts_owner` ON `concepts` (`owner_id`,`concept_type`);
--> statement-breakpoint
CREATE INDEX `idx_concepts_ext` ON `concepts` (`external_id`);
--> statement-breakpoint

CREATE TABLE `concept_aliases` (
	`concept_id` text NOT NULL,
	`alias` text NOT NULL,
	PRIMARY KEY(`concept_id`, `alias`),
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint

CREATE TABLE `concept_mentions` (
	`concept_id` text NOT NULL,
	`chunk_id` text NOT NULL,
	PRIMARY KEY(`concept_id`, `chunk_id`),
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chunk_id`) REFERENCES `chunks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_mentions_chunk` ON `concept_mentions` (`chunk_id`);
--> statement-breakpoint

CREATE TABLE `edges` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`src_id` text NOT NULL,
	`dst_id` text NOT NULL,
	`relation` text NOT NULL,
	`origin` text NOT NULL,
	`review_status` text DEFAULT 'unverified' NOT NULL,
	`confidence` real,
	`created_at` text NOT NULL,
	CONSTRAINT "edges_origin_check" CHECK("edges"."origin" IN ('source_original', 'user_note', 'ai_claim')),
	CONSTRAINT "edges_review_status_check" CHECK("edges"."review_status" IN ('unverified', 'approved', 'rejected')),
	CONSTRAINT "edges_no_self_loop_check" CHECK("edges"."src_id" <> "edges"."dst_id"),
	CONSTRAINT "edges_confidence_only_ai_check" CHECK("edges"."origin" = 'ai_claim' OR "edges"."confidence" IS NULL),
	FOREIGN KEY (`src_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`dst_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`relation`) REFERENCES `relation_types`(`relation`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `edges_src_id_dst_id_relation_unique` ON `edges` (`src_id`,`dst_id`,`relation`);
--> statement-breakpoint
CREATE INDEX `idx_edges_src` ON `edges` (`src_id`,`relation`);
--> statement-breakpoint
CREATE INDEX `idx_edges_dst` ON `edges` (`dst_id`,`relation`);
--> statement-breakpoint

CREATE TABLE `edge_evidence` (
	`edge_id` text NOT NULL,
	`chunk_id` text NOT NULL,
	`quote` text,
	PRIMARY KEY(`edge_id`, `chunk_id`),
	FOREIGN KEY (`edge_id`) REFERENCES `edges`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chunk_id`) REFERENCES `chunks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_edge_evidence_chunk` ON `edge_evidence` (`chunk_id`);
--> statement-breakpoint

-- ============================================================================
-- 7. PIPELINE DI INGESTIONE
-- ============================================================================

CREATE TABLE `ingestion_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`source_version_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`step` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "ingestion_jobs_step_check" CHECK("ingestion_jobs"."step" IN ('extract', 'scan', 'chunk', 'index', 'embed', 'graph')),
	CONSTRAINT "ingestion_jobs_state_check" CHECK("ingestion_jobs"."state" IN ('pending', 'running', 'done', 'failed', 'skipped')),
	FOREIGN KEY (`source_version_id`) REFERENCES `source_versions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ingestion_jobs_source_version_id_step_unique` ON `ingestion_jobs` (`source_version_id`,`step`);
--> statement-breakpoint
CREATE INDEX `idx_jobs_state` ON `ingestion_jobs` (`state`,`updated_at`);
--> statement-breakpoint

-- ============================================================================
-- 8. QUOTA E ALLERTA PRIMA DELLA DEGRADAZIONE (Constitution principio 2)
-- ============================================================================

CREATE TABLE `quota_usage_day` (
	`day` text NOT NULL,
	`metric` text NOT NULL,
	`value` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`day`, `metric`),
	CONSTRAINT "quota_usage_day_metric_check" CHECK("quota_usage_day"."metric" IN ('d1_rows_written', 'd1_rows_read', 'queue_ops', 'ai_calls', 'vector_dims_stored'))
);
--> statement-breakpoint

CREATE TABLE `ops_events` (
	`id` text PRIMARY KEY NOT NULL,
	`ts` text NOT NULL,
	`level` text NOT NULL,
	`code` text NOT NULL,
	`owner_id` text,
	`subject` text,
	`detail` text,
	CONSTRAINT "ops_events_level_check" CHECK("ops_events"."level" IN ('info', 'warning', 'alert', 'error'))
);
--> statement-breakpoint
CREATE INDEX `idx_ops_events_ts` ON `ops_events` (`ts`);
--> statement-breakpoint
CREATE INDEX `idx_ops_events_code` ON `ops_events` (`code`,`ts`);
