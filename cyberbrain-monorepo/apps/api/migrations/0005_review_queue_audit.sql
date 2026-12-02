-- Task 6 (Primo Agente), fase 1 — Review queue.
--
-- Discrepanza rilevata rispetto al contratto di dispatch: `derived_items` ha
-- già `reviewed_by`/`reviewed_at` (vedi 0002_knowledge_core.sql), ma
-- `concepts` ed `edges` hanno solo `review_status`. Senza queste due colonne
-- gli endpoint approve/reject non possono registrare "chi" e "quando" ha
-- approvato un concetto o un arco, e il vincolo "approvazione umana
-- tracciabile" non sarebbe verificabile end-to-end su tutta la coda, solo sui
-- derived_items. Scritta a mano (stesso motivo delle migrazioni 0002-0004:
-- vedi docs/migrations-known-limitation.md, nessun baseline drizzle-kit).
--
-- Verificato in locale (questa sessione, shell disponibile):
-- `ALTER TABLE ... ADD COLUMN ... CHECK (...)` è accettato da D1/SQLite e il
-- CHECK è applicato (`UPDATE` che viola l'invariante fallisce con
-- SQLITE_CONSTRAINT) — non è un'assunzione.
--
-- Non eseguita su remoto: solo locale (`pnpm db:migrate:local`), coerente con
-- il vincolo "nessuna migrazione remota" del dispatch. Additiva, nessuna
-- cancellazione di dati o colonne esistenti.

ALTER TABLE `concepts` ADD COLUMN `reviewed_by` text;
--> statement-breakpoint
ALTER TABLE `concepts` ADD COLUMN `reviewed_at` text
  CHECK (("concepts"."review_status" = 'unverified') = ("concepts"."reviewed_at" IS NULL));
--> statement-breakpoint
ALTER TABLE `edges` ADD COLUMN `reviewed_by` text;
--> statement-breakpoint
ALTER TABLE `edges` ADD COLUMN `reviewed_at` text
  CHECK (("edges"."review_status" = 'unverified') = ("edges"."reviewed_at" IS NULL));
