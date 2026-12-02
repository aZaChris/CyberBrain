-- CyberBrain — Knowledge Core: DDL normativo (D1 / SQLite)
--
-- STATO: contratto di riferimento, NON ancora una migrazione applicata.
-- Prodotto da Senior IT Architect (Task 3, fase 1). Implementazione a carico del
-- Backend Engineer, che deve:
--   1. tradurre le tabelle non virtuali in `src/db/schema.ts` (Drizzle) e generare
--      `migrations/0002_knowledge_core.sql` con `pnpm --filter @cyberbrain/api run db:generate`;
--   2. confrontare il generato con questo file (devono coincidere nelle colonne,
--      nei CHECK e negli indici; se divergono vince questo file o si emenda il doc);
--   3. aggiungere a mano `migrations/0003_knowledge_core_fts.sql` con la sezione 4
--      (FTS5 + trigger): drizzle-kit non modella le tabelle virtuali FTS5;
--   4. aggiungere `migrations/0004_seed_registries.sql` con la sezione 10 (registri).
--
-- ORDINE DI CREAZIONE: le tabelle di registro della sezione 9
-- (identifier_schemes, concept_types, relation_types) sono riferite da FK nelle
-- sezioni 3 e 6, quindi nella migrazione reale vanno create PRIMA. Qui sono in
-- fondo solo per leggibilità del documento.
--
-- Convenzioni (coerenti con lo scaffold Task 2):
--   - ID applicativi: TEXT (ULID/UUID generati dal Worker). `chunks.seq` è l'unico
--     intero autoincrementale, serve solo come content_rowid per FTS5: NON è un ID
--     pubblico e non compare nelle citazioni.
--   - Timestamp: TEXT ISO-8601 UTC. (Lo scaffold Task 2 usa integer/timestamp solo
--     per `healthchecks`; qui serve leggibilità nei dump e ordinamento lessicale.)
--   - ACL: `owner_id` su ogni tabella interrogabile; ogni query DEVE filtrarlo.
--   - Dominio (Cyber Security) solo nei registri della sezione 10, mai nel DDL
--     (Constitution principio 12).
--
-- NON VERIFICATO in questa sessione (shell non disponibile): comportamento di
-- `PRAGMA foreign_keys` su D1, supporto FTS5 su D1, write amplification dei
-- trigger FTS. Vedi "Punti aperti" in knowledge-core-design.md.

-- ============================================================================
-- 1. FONTI E VERSIONI
-- ============================================================================

CREATE TABLE sources (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  title         TEXT NOT NULL,
  -- modalità di acquisizione, non formato né dominio: il formato sta in mime_type
  kind          TEXT NOT NULL CHECK (kind IN ('file', 'url', 'note')),
  canonical_uri TEXT,                        -- URL o nome file: base della dedup logica
  trust_level   TEXT NOT NULL DEFAULT 'untrusted'
                CHECK (trust_level IN ('untrusted', 'reviewed', 'trusted')),
  visibility    TEXT NOT NULL DEFAULT 'private'
                CHECK (visibility IN ('private', 'shared')),
  created_at    TEXT NOT NULL,
  UNIQUE (owner_id, canonical_uri)
);
CREATE INDEX idx_sources_owner ON sources (owner_id, created_at);

CREATE TABLE source_versions (
  id               TEXT PRIMARY KEY,
  source_id        TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
  owner_id         TEXT NOT NULL,            -- denormalizzato per filtrare l'ACL senza join
  version_no       INTEGER NOT NULL,
  content_hash     TEXT NOT NULL,            -- SHA-256 dei byte originali
  byte_size        INTEGER NOT NULL,
  mime_type        TEXT,
  -- Indirezione di storage: 'r2' (bersaglio) oppure 'd1_inline' (solo testo, MVP
  -- finché il bucket R2 non è approvato). Vedi decisione D5 nel design.
  original_store   TEXT NOT NULL CHECK (original_store IN ('r2', 'd1_inline')),
  original_ref     TEXT NOT NULL,            -- r2 key oppure inline_blobs.id
  normalized_store TEXT CHECK (normalized_store IN ('r2', 'd1_inline')),
  normalized_ref   TEXT,
  normalized_chars INTEGER,                  -- lunghezza del testo normalizzato: base degli offset
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'extracting', 'scanning', 'chunking',
                                     'indexing', 'indexed', 'failed', 'quarantined',
                                     'superseded')),
  failure_code     TEXT,                     -- 'unsupported_mime','needs_ocr','extract_failed','quota_stop',...
  failure_detail   TEXT,
  injection_risk   TEXT NOT NULL DEFAULT 'unknown'
                   CHECK (injection_risk IN ('unknown', 'low', 'medium', 'high')),
  indexed_fts_at   TEXT,                     -- NOT NULL => interrogabile senza AI (principio 3)
  indexed_vector_at TEXT,                    -- NOT NULL => indice vettoriale derivato presente
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (source_id, version_no),
  UNIQUE (source_id, content_hash),          -- stessi byte => nessuna nuova versione
  CHECK ((normalized_store IS NULL) = (normalized_ref IS NULL))
);
CREATE INDEX idx_versions_status ON source_versions (status, updated_at);
CREATE INDEX idx_versions_owner  ON source_versions (owner_id, created_at);

-- Testo (originale o normalizzato) tenuto in D1 quando R2 non è disponibile.
-- Solo UTF-8: i binari richiedono R2 (nessun base64 in D1).
CREATE TABLE inline_blobs (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  media_type TEXT NOT NULL,
  byte_size  INTEGER NOT NULL,               -- limite applicativo: 128 KB
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- ============================================================================
-- 2. CHUNK (unità citabile; contiene solo testo non generato dall'AI)
-- ============================================================================

CREATE TABLE chunks (
  seq               INTEGER PRIMARY KEY AUTOINCREMENT, -- content_rowid per FTS5, non è un ID pubblico
  id                TEXT NOT NULL UNIQUE,              -- ID citabile, deterministico: vedi design D4
  source_version_id TEXT NOT NULL REFERENCES source_versions (id) ON DELETE CASCADE,
  source_id         TEXT NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
  owner_id          TEXT NOT NULL,
  ordinal           INTEGER NOT NULL,                  -- posizione nel documento
  heading_path      TEXT,                              -- es. "Capitolo 2 > Autenticazione > OAuth"
  page_start        INTEGER,
  page_end          INTEGER,
  char_start        INTEGER NOT NULL,                  -- offset sul testo normalizzato
  char_end          INTEGER NOT NULL,
  text              TEXT NOT NULL,                     -- testo originale, mai riscritto
  context_text      TEXT,                              -- contesto generato: migliora la ricerca, NON è citabile
  text_hash         TEXT NOT NULL,                     -- SHA-256 del testo normalizzato: dedup tra fonti
  token_estimate    INTEGER,
  origin            TEXT NOT NULL DEFAULT 'source_original'
                    CHECK (origin IN ('source_original', 'user_note')), -- contenuto AI vietato qui
  review_status     TEXT NOT NULL DEFAULT 'unverified'
                    CHECK (review_status IN ('unverified', 'approved', 'rejected')),
  embedding_model   TEXT,                              -- modello+dimensioni, per rigenerare l'indice
  vector_id         TEXT,
  is_current        INTEGER NOT NULL DEFAULT 1 CHECK (is_current IN (0, 1)),
  created_at        TEXT NOT NULL,
  UNIQUE (source_version_id, ordinal),                 -- idempotenza del passo `chunk`
  CHECK (char_end > char_start)
);
CREATE INDEX idx_chunks_source ON chunks (source_id, is_current);
CREATE INDEX idx_chunks_owner  ON chunks (owner_id, is_current);
CREATE INDEX idx_chunks_hash   ON chunks (text_hash);
CREATE INDEX idx_chunks_prov   ON chunks (origin, review_status);
CREATE INDEX idx_chunks_version ON chunks (source_version_id, ordinal);

-- ============================================================================
-- 3. IDENTIFICATORI TECNICI (percorso esatto, indipendente dal dominio)
-- ============================================================================

CREATE TABLE chunk_identifiers (
  chunk_id TEXT NOT NULL REFERENCES chunks (id) ON DELETE CASCADE,
  scheme   TEXT NOT NULL REFERENCES identifier_schemes (scheme),
  value    TEXT NOT NULL,                    -- normalizzato maiuscolo, es. 'CVE-2024-3094'
  PRIMARY KEY (chunk_id, scheme, value)
);
CREATE INDEX idx_ident_lookup ON chunk_identifiers (scheme, value);

-- ============================================================================
-- 4. FULL-TEXT (FTS5 external content: il testo non viene duplicato)
--    -> migrations/0003_knowledge_core_fts.sql (fuori dalla portata di drizzle-kit)
-- ============================================================================

CREATE VIRTUAL TABLE chunks_fts USING fts5 (
  text,
  heading_path,
  context_text,
  content = 'chunks',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts (rowid, text, heading_path, context_text)
  VALUES (new.seq, new.text, new.heading_path, new.context_text);
END;

CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text, heading_path, context_text)
  VALUES ('delete', old.seq, old.text, old.heading_path, old.context_text);
END;

CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text, heading_path, context_text)
  VALUES ('delete', old.seq, old.text, old.heading_path, old.context_text);
  INSERT INTO chunks_fts (rowid, text, heading_path, context_text)
  VALUES (new.seq, new.text, new.heading_path, new.context_text);
END;

-- ============================================================================
-- 5. ELEMENTI DERIVATI (estratti, note, riassunti e affermazioni AI)
--    Il contenuto AI non entra in `chunks` e non è mai evidenza di un fatto.
-- ============================================================================

CREATE TABLE derived_items (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  origin        TEXT NOT NULL
                CHECK (origin IN ('source_extract', 'user_note', 'ai_summary', 'ai_claim')),
  review_status TEXT NOT NULL DEFAULT 'unverified'
                CHECK (review_status IN ('unverified', 'approved', 'rejected')),
  body          TEXT NOT NULL,
  model         TEXT,                        -- obbligatorio per i contenuti AI, vietato altrove
  created_by    TEXT NOT NULL,               -- id attore (utente o agente)
  created_at    TEXT NOT NULL,
  reviewed_by   TEXT,
  reviewed_at   TEXT,
  CHECK ((origin IN ('ai_summary', 'ai_claim')) = (model IS NOT NULL)),
  CHECK ((review_status = 'unverified') = (reviewed_at IS NULL))
);
CREATE INDEX idx_derived_owner ON derived_items (owner_id, origin, review_status);

CREATE TABLE derived_evidence (
  derived_id       TEXT NOT NULL REFERENCES derived_items (id) ON DELETE CASCADE,
  chunk_id         TEXT NOT NULL REFERENCES chunks (id) ON DELETE CASCADE,
  quote            TEXT,                     -- estratto verbatim dal chunk
  quote_char_start INTEGER,                  -- offset DENTRO chunks.text: rende l'estratto verificabile
  quote_char_end   INTEGER,
  PRIMARY KEY (derived_id, chunk_id),
  CHECK (quote IS NULL OR (quote_char_start IS NOT NULL AND quote_char_end > quote_char_start))
);
CREATE INDEX idx_derived_evidence_chunk ON derived_evidence (chunk_id);

-- ============================================================================
-- 6. GRAFO DELLA CONOSCENZA
-- ============================================================================

CREATE TABLE concepts (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  label         TEXT NOT NULL,
  concept_type  TEXT NOT NULL REFERENCES concept_types (concept_type),
  external_id   TEXT,                        -- es. 'CWE-79', 'T1059' (nessun significato nel core)
  description   TEXT,
  origin        TEXT NOT NULL DEFAULT 'ai_claim'
                CHECK (origin IN ('source_original', 'user_note', 'ai_claim')),
  review_status TEXT NOT NULL DEFAULT 'unverified'
                CHECK (review_status IN ('unverified', 'approved', 'rejected')),
  created_at    TEXT NOT NULL,
  UNIQUE (owner_id, concept_type, label)
);
CREATE INDEX idx_concepts_owner ON concepts (owner_id, concept_type);
CREATE INDEX idx_concepts_ext   ON concepts (external_id);

CREATE TABLE concept_aliases (
  concept_id TEXT NOT NULL REFERENCES concepts (id) ON DELETE CASCADE,
  alias      TEXT NOT NULL,
  PRIMARY KEY (concept_id, alias)
);

CREATE TABLE concept_mentions (
  concept_id TEXT NOT NULL REFERENCES concepts (id) ON DELETE CASCADE,
  chunk_id   TEXT NOT NULL REFERENCES chunks (id) ON DELETE CASCADE,
  PRIMARY KEY (concept_id, chunk_id)
);
CREATE INDEX idx_mentions_chunk ON concept_mentions (chunk_id);

CREATE TABLE edges (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  src_id        TEXT NOT NULL REFERENCES concepts (id) ON DELETE CASCADE,
  dst_id        TEXT NOT NULL REFERENCES concepts (id) ON DELETE CASCADE,
  relation      TEXT NOT NULL REFERENCES relation_types (relation),
  origin        TEXT NOT NULL CHECK (origin IN ('source_original', 'user_note', 'ai_claim')),
  review_status TEXT NOT NULL DEFAULT 'unverified'
                CHECK (review_status IN ('unverified', 'approved', 'rejected')),
  confidence    REAL,                        -- solo per archi proposti dall'AI
  created_at    TEXT NOT NULL,
  UNIQUE (src_id, dst_id, relation),
  CHECK (src_id <> dst_id),
  CHECK (origin = 'ai_claim' OR confidence IS NULL)
);
CREATE INDEX idx_edges_src ON edges (src_id, relation);
CREATE INDEX idx_edges_dst ON edges (dst_id, relation);

CREATE TABLE edge_evidence (
  edge_id  TEXT NOT NULL REFERENCES edges (id) ON DELETE CASCADE,
  chunk_id TEXT NOT NULL REFERENCES chunks (id) ON DELETE CASCADE,
  quote    TEXT,
  PRIMARY KEY (edge_id, chunk_id)
);
CREATE INDEX idx_edge_evidence_chunk ON edge_evidence (chunk_id);

-- ============================================================================
-- 7. PIPELINE DI INGESTIONE (la coda trasporta solo id; lo stato sta qui)
-- ============================================================================

CREATE TABLE ingestion_jobs (
  id                TEXT PRIMARY KEY,
  source_version_id TEXT NOT NULL REFERENCES source_versions (id) ON DELETE CASCADE,
  owner_id          TEXT NOT NULL,
  step              TEXT NOT NULL
                    CHECK (step IN ('extract', 'scan', 'chunk', 'index', 'embed', 'graph')),
  state             TEXT NOT NULL DEFAULT 'pending'
                    CHECK (state IN ('pending', 'running', 'done', 'failed', 'skipped')),
  cursor            INTEGER NOT NULL DEFAULT 0, -- ripresa entro il limite CPU di 10 ms
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT,
  updated_at        TEXT NOT NULL,
  UNIQUE (source_version_id, step)              -- un job per passo: idempotenza
);
CREATE INDEX idx_jobs_state ON ingestion_jobs (state, updated_at);

-- ============================================================================
-- 8. QUOTA E ALLERTA PRIMA DELLA DEGRADAZIONE (Constitution principio 2)
-- ============================================================================

-- Consumo misurato (non stimato) per giorno UTC. Una riga per metrica/giorno,
-- aggiornata in upsert una volta per passo di pipeline, non per chunk.
CREATE TABLE quota_usage_day (
  day    TEXT NOT NULL,                      -- 'YYYY-MM-DD' UTC
  metric TEXT NOT NULL
         CHECK (metric IN ('d1_rows_written', 'd1_rows_read', 'queue_ops',
                           'ai_calls', 'vector_dims_stored')),
  value  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);

-- Eventi operativi append-only: alert di quota, quarantene, degradazioni.
-- È la sorgente dell'alert visibile richiesto prima di qualunque degradazione.
CREATE TABLE ops_events (
  id       TEXT PRIMARY KEY,
  ts       TEXT NOT NULL,
  level    TEXT NOT NULL CHECK (level IN ('info', 'warning', 'alert', 'error')),
  code     TEXT NOT NULL,                    -- 'quota_warning','quota_alert','ingestion_stopped',
                                             -- 'quarantined','extract_failed','vector_disabled',...
  owner_id TEXT,                             -- NULL per eventi di sistema
  subject  TEXT,                             -- id della fonte/versione/job coinvolto
  detail   TEXT                              -- JSON: numeri e soglie, mai contenuto del documento
);
CREATE INDEX idx_ops_events_ts ON ops_events (ts);
CREATE INDEX idx_ops_events_code ON ops_events (code, ts);

-- ============================================================================
-- 9. REGISTRI DI CONFIGURAZIONE (il dominio vive qui, non nel DDL)
-- ============================================================================

CREATE TABLE identifier_schemes (
  scheme  TEXT PRIMARY KEY,                  -- es. 'CVE'
  label   TEXT NOT NULL,
  pattern TEXT NOT NULL,                     -- regex di estrazione/validazione
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
);

CREATE TABLE concept_types (
  concept_type TEXT PRIMARY KEY,
  label        TEXT NOT NULL
);

CREATE TABLE relation_types (
  relation         TEXT PRIMARY KEY,
  label            TEXT NOT NULL,
  symmetric        INTEGER NOT NULL DEFAULT 0 CHECK (symmetric IN (0, 1)),
  inverse_relation TEXT REFERENCES relation_types (relation)
);

-- ============================================================================
-- 10. SEED DEL PRIMO DOMINIO (Cyber Security) -> migrations/0004_seed_registries.sql
--     Sostituibile/estendibile senza toccare lo schema.
-- ============================================================================

INSERT INTO identifier_schemes (scheme, label, pattern) VALUES
  ('CVE',    'CVE',             'CVE-\d{4}-\d{4,7}'),
  ('CWE',    'CWE',             'CWE-\d{1,4}'),
  ('CAPEC',  'CAPEC',           'CAPEC-\d{1,4}'),
  ('ATTACK', 'MITRE ATT&CK',    'T\d{4}(\.\d{3})?'),
  ('CPE',    'CPE',             'cpe:2\.3:[aho](:[^:\s]+){9}'),
  ('RFC',    'RFC',             'RFC\s?\d{1,5}');

INSERT INTO concept_types (concept_type, label) VALUES
  ('vulnerability', 'Vulnerabilità'),
  ('weakness',      'Debolezza'),
  ('technique',     'Tecnica'),
  ('tool',          'Strumento'),
  ('actor',         'Attore'),
  ('control',       'Controllo'),
  ('standard',      'Standard'),
  ('asset',         'Asset');

INSERT INTO relation_types (relation, label, symmetric) VALUES
  ('affects',     'interessa',       0),
  ('mitigates',   'mitiga',          0),
  ('exploits',    'sfrutta',         0),
  ('uses',        'usa',             0),
  ('instance_of', 'è istanza di',    0),
  ('part_of',     'è parte di',      0),
  ('related_to',  'è correlato a',   1),
  ('references',  'fa riferimento a', 0);
