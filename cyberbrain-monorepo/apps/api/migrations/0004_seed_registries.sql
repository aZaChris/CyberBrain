-- Knowledge Core — seed dei registri (Task 3).
--
-- Scritta a mano, copiata testualmente dalla sezione 10 del DDL
-- dell'Architetto (`docs/knowledge-core-schema.sql`), senza modifiche.
-- Il dominio Cyber Security vive qui, non nello schema (Constitution
-- principio 12): sostituibile/estendibile senza toccare `0002`/`0003`.
--
-- NON VERIFICATO in questa sessione (shell non disponibile): applicare in
-- locale con `pnpm --filter @cyberbrain/api run db:migrate:local` dopo
-- `0002` e `0003`, e verificare che gli INSERT non violino i CHECK/UNIQUE di
-- `0002` (le tabelle di registro non hanno CHECK sui valori, solo PRIMARY
-- KEY su `scheme`/`concept_type`/`relation`: un secondo seed con gli stessi
-- valori falisce su violazione di chiave primaria, non silenziosamente).

INSERT INTO identifier_schemes (scheme, label, pattern) VALUES
  ('CVE',    'CVE',             'CVE-\d{4}-\d{4,7}'),
  ('CWE',    'CWE',             'CWE-\d{1,4}'),
  ('CAPEC',  'CAPEC',           'CAPEC-\d{1,4}'),
  ('ATTACK', 'MITRE ATT&CK',    'T\d{4}(\.\d{3})?'),
  ('CPE',    'CPE',             'cpe:2\.3:[aho](:[^:\s]+){9}'),
  ('RFC',    'RFC',             'RFC\s?\d{1,5}');
--> statement-breakpoint

INSERT INTO concept_types (concept_type, label) VALUES
  ('vulnerability', 'Vulnerabilità'),
  ('weakness',      'Debolezza'),
  ('technique',     'Tecnica'),
  ('tool',          'Strumento'),
  ('actor',         'Attore'),
  ('control',       'Controllo'),
  ('standard',      'Standard'),
  ('asset',         'Asset');
--> statement-breakpoint

INSERT INTO relation_types (relation, label, symmetric) VALUES
  ('affects',     'interessa',       0),
  ('mitigates',   'mitiga',          0),
  ('exploits',    'sfrutta',         0),
  ('uses',        'usa',             0),
  ('instance_of', 'è istanza di',    0),
  ('part_of',     'è parte di',      0),
  ('related_to',  'è correlato a',   1),
  ('references',  'fa riferimento a', 0);
