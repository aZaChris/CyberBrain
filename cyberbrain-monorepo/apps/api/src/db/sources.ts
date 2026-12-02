/**
 * Import delle fonti (Task 6, fase 2): registra `sources` + `source_versions`
 * + testo originale, dedup per hash (I8), accodamento su `INGEST_Q` come
 * producer (il consumer non esiste ancora: fase 3).
 *
 * Storage (dispatch: "scegli quello già previsto dal repo e riporta la
 * scelta"): `knowledge-core-design.md` §5 confirma R2 come bersaglio ma
 * dichiara la riserva operativa ancora aperta ("il bucket R2 non è creato...
 * finché l'utente non approva"). Questo file scrive quindi sempre
 * `original_store = 'd1_inline'` via `inline_blobs`, mai R2: è la sola
 * opzione già approvata nel design per testo ≤ 128 KB. Passare a R2 richiede
 * solo una nuova implementazione di `persistOriginal`, non un cambio di
 * contratto HTTP.
 *
 * SQL grezzo parametrizzato, stesso stile di `review-queue.ts` e `fts.ts`
 * (Drizzle resta solo sorgente di tipi/migrazioni, §9 del design).
 */

export type SourceKind = "file" | "note";

export interface CreateSourceInput {
  ownerId: string;
  title: string;
  kind: SourceKind;
  canonicalUri: string | null;
  mimeType: string;
  content: string;
}

export interface CreateSourceResult {
  duplicate: boolean;
  sourceId: string;
  versionId: string;
  versionNo: number;
  status: string; // 'pending' per una versione nuova; stato corrente per un duplicato
}

/** SHA-256 esadecimale dei byte UTF-8 del contenuto (dedup I8, non del titolo). */
export async function sha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function byteSizeOf(content: string): number {
  return new TextEncoder().encode(content).length;
}

interface SourceRow {
  id: string;
}

const FIND_SOURCE_BY_CANONICAL_URI_SQL = `
  SELECT id FROM sources WHERE owner_id = ?1 AND canonical_uri = ?2 LIMIT 1;
`;

async function findSourceByCanonicalUri(
  db: D1Database,
  ownerId: string,
  canonicalUri: string,
): Promise<string | null> {
  const result = await db
    .prepare(FIND_SOURCE_BY_CANONICAL_URI_SQL)
    .bind(ownerId, canonicalUri)
    .all<SourceRow>();
  return result.results[0]?.id ?? null;
}

interface VersionRow {
  id: string;
  version_no: number;
  status: string;
}

const FIND_VERSION_BY_HASH_SQL = `
  SELECT id, version_no, status FROM source_versions
  WHERE source_id = ?1 AND content_hash = ?2 LIMIT 1;
`;

async function findVersionByHash(
  db: D1Database,
  sourceId: string,
  contentHash: string,
): Promise<VersionRow | null> {
  const result = await db
    .prepare(FIND_VERSION_BY_HASH_SQL)
    .bind(sourceId, contentHash)
    .all<VersionRow>();
  return result.results[0] ?? null;
}

const MAX_VERSION_NO_SQL = `
  SELECT MAX(version_no) AS max_version_no FROM source_versions WHERE source_id = ?1;
`;

async function nextVersionNo(db: D1Database, sourceId: string): Promise<number> {
  const result = await db
    .prepare(MAX_VERSION_NO_SQL)
    .bind(sourceId)
    .all<{ max_version_no: number | null }>();
  const current = result.results[0]?.max_version_no ?? 0;
  return current + 1;
}

const INSERT_SOURCE_SQL = `
  INSERT INTO sources (id, owner_id, title, kind, canonical_uri, trust_level, visibility, created_at)
  VALUES (?1, ?2, ?3, ?4, ?5, 'untrusted', 'private', ?6);
`;

const INSERT_BLOB_SQL = `
  INSERT INTO inline_blobs (id, owner_id, media_type, byte_size, content, created_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6);
`;

const INSERT_VERSION_SQL = `
  INSERT INTO source_versions (
    id, source_id, owner_id, version_no, content_hash, byte_size, mime_type,
    original_store, original_ref, status, injection_risk, created_at, updated_at
  )
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'd1_inline', ?8, 'pending', 'unknown', ?9, ?9);
`;

/**
 * Crea fonte+versione o rileva un duplicato (I8). Nessuna cancellazione,
 * nessuna scrittura di `review_status`/`trust_level` oltre il default
 * `untrusted`/`private` imposto alla creazione (principio 7: solo una rotta
 * guidata dall'utente — non questa, non un modello — può cambiarli in
 * seguito).
 *
 * Isolamento owner (I7): sia la ricerca per `canonical_uri` sia l'inserimento
 * filtrano/legano sempre `owner_id`; due owner con lo stesso `canonical_uri`
 * non condividono mai la stessa fonte (vincolo anche a livello di indice
 * `sources_owner_id_canonical_uri_unique`).
 */
export async function createSource(
  db: D1Database,
  input: CreateSourceInput,
): Promise<CreateSourceResult> {
  const contentHash = await sha256Hex(input.content);
  const byteSize = byteSizeOf(input.content);
  const now = new Date().toISOString();

  let sourceId: string;
  let isNewSource = true;

  if (input.canonicalUri) {
    const existingSourceId = await findSourceByCanonicalUri(db, input.ownerId, input.canonicalUri);
    if (existingSourceId) {
      sourceId = existingSourceId;
      isNewSource = false;
      const existingVersion = await findVersionByHash(db, sourceId, contentHash);
      if (existingVersion) {
        return {
          duplicate: true,
          sourceId,
          versionId: existingVersion.id,
          versionNo: existingVersion.version_no,
          status: existingVersion.status,
        };
      }
    } else {
      sourceId = crypto.randomUUID();
    }
  } else {
    sourceId = crypto.randomUUID();
  }

  const versionNo = isNewSource ? 1 : await nextVersionNo(db, sourceId);
  const versionId = crypto.randomUUID();
  const blobId = crypto.randomUUID();

  const statements = [];
  if (isNewSource) {
    statements.push(
      db
        .prepare(INSERT_SOURCE_SQL)
        .bind(sourceId, input.ownerId, input.title, input.kind, input.canonicalUri, now),
    );
  }
  statements.push(
    db.prepare(INSERT_BLOB_SQL).bind(blobId, input.ownerId, input.mimeType, byteSize, input.content, now),
  );
  statements.push(
    db
      .prepare(INSERT_VERSION_SQL)
      .bind(versionId, sourceId, input.ownerId, versionNo, contentHash, byteSize, input.mimeType, blobId, now),
  );
  // db.batch (§9 del design): transazione D1, non db.transaction() (non verificato su D1).
  await db.batch(statements);

  return { duplicate: false, sourceId, versionId, versionNo, status: "pending" };
}

// ----------------------------------------------------------------------------
// Messaggio di coda (§4.2 del design): solo id, mai contenuto del documento.
// ----------------------------------------------------------------------------

export interface IngestMessage {
  v: 1;
  sourceVersionId: string;
  step: "extract";
}

export function buildIngestMessage(sourceVersionId: string): IngestMessage {
  return { v: 1, sourceVersionId, step: "extract" };
}
