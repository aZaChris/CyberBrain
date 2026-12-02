-- Knowledge Core — FTS5 + trigger (Task 3).
--
-- Scritta a mano: drizzle-kit non modella le tabelle virtuali FTS5, come
-- indicato dall'Architetto in `docs/knowledge-core-schema.sql` (sezione 4).
-- Copiata testualmente da quel DDL, senza modifiche.
--
-- NON VERIFICATO in questa sessione (shell non disponibile): se D1 accetta
-- `CREATE VIRTUAL TABLE ... USING fts5` e se i trigger scrivono correttamente
-- su insert/update/delete di `chunks`. Applicare in locale con
-- `pnpm --filter @cyberbrain/api run db:migrate:local` e verificare con un
-- insert/delete di prova (invariante I3 del design doc) prima di considerare
-- la Task 3 completa.

CREATE VIRTUAL TABLE chunks_fts USING fts5 (
  text,
  heading_path,
  context_text,
  content = 'chunks',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint

CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts (rowid, text, heading_path, context_text)
  VALUES (new.seq, new.text, new.heading_path, new.context_text);
END;
--> statement-breakpoint

CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text, heading_path, context_text)
  VALUES ('delete', old.seq, old.text, old.heading_path, old.context_text);
END;
--> statement-breakpoint

CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text, heading_path, context_text)
  VALUES ('delete', old.seq, old.text, old.heading_path, old.context_text);
  INSERT INTO chunks_fts (rowid, text, heading_path, context_text)
  VALUES (new.seq, new.text, new.heading_path, new.context_text);
END;
