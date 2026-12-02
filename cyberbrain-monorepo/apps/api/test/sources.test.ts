import { describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import type { Env } from "../src/types";
import { createSource } from "../src/db/sources";

/**
 * Stesso pattern di `test/review-queue.test.ts`: Hono con binding Env finto,
 * nessun runtime Workers reale, nessuna rete. D1 è un fake **con stato**
 * (array in memoria per `sources`/`source_versions`/`inline_blobs`), non solo
 * risposte fisse, perché il dedup (I8) e l'incremento di `version_no`
 * richiedono che una seconda chiamata veda l'effetto della prima.
 */

interface FakeSourceRow {
  id: string;
  owner_id: string;
  title: string;
  kind: string;
  canonical_uri: string | null;
}

interface FakeVersionRow {
  id: string;
  source_id: string;
  owner_id: string;
  version_no: number;
  content_hash: string;
  byte_size: number;
  mime_type: string;
  original_ref: string;
  status: string;
}

interface FakeBlobRow {
  id: string;
  owner_id: string;
  media_type: string;
  byte_size: number;
  content: string;
}

/** D1 finto con stato: basta per esercitare `db/sources.ts` senza wrangler. */
function fakeStatefulD1() {
  const sourcesRows: FakeSourceRow[] = [];
  const versionRows: FakeVersionRow[] = [];
  const blobRows: FakeBlobRow[] = [];

  function makeStatement(sql: string) {
    let boundArgs: unknown[] = [];
    return {
      bind(...args: unknown[]) {
        boundArgs = args;
        return this;
      },
      async all<T>() {
        if (sql.includes("FROM sources WHERE owner_id")) {
          const [ownerId, canonicalUri] = boundArgs as [string, string];
          const found = sourcesRows.filter(
            (r) => r.owner_id === ownerId && r.canonical_uri === canonicalUri,
          );
          return { results: found.map((r) => ({ id: r.id })) as unknown as T[], meta: {} };
        }
        if (sql.includes("FROM source_versions") && sql.includes("content_hash")) {
          const [sourceId, contentHash] = boundArgs as [string, string];
          const found = versionRows.filter(
            (r) => r.source_id === sourceId && r.content_hash === contentHash,
          );
          return {
            results: found.map((r) => ({
              id: r.id,
              version_no: r.version_no,
              status: r.status,
            })) as unknown as T[],
            meta: {},
          };
        }
        if (sql.includes("MAX(version_no)")) {
          const [sourceId] = boundArgs as [string];
          const found = versionRows.filter((r) => r.source_id === sourceId);
          const max = found.length > 0 ? Math.max(...found.map((r) => r.version_no)) : null;
          return { results: [{ max_version_no: max }] as unknown as T[], meta: {} };
        }
        return { results: [] as unknown as T[], meta: {} };
      },
      async run() {
        if (sql.includes("INSERT INTO sources")) {
          const [id, ownerId, title, kind, canonicalUri] = boundArgs as [
            string,
            string,
            string,
            string,
            string | null,
          ];
          sourcesRows.push({ id, owner_id: ownerId, title, kind, canonical_uri: canonicalUri });
        } else if (sql.includes("INSERT INTO inline_blobs")) {
          const [id, ownerId, mediaType, byteSize, content] = boundArgs as [
            string,
            string,
            string,
            number,
            string,
          ];
          blobRows.push({ id, owner_id: ownerId, media_type: mediaType, byte_size: byteSize, content });
        } else if (sql.includes("INSERT INTO source_versions")) {
          const [id, sourceId, ownerId, versionNo, contentHash, byteSize, mimeType, originalRef] =
            boundArgs as [string, string, string, number, string, number, string, string];
          versionRows.push({
            id,
            source_id: sourceId,
            owner_id: ownerId,
            version_no: versionNo,
            content_hash: contentHash,
            byte_size: byteSize,
            mime_type: mimeType,
            original_ref: originalRef,
            status: "pending",
          });
        }
        return { success: true, meta: { changes: 1 } };
      },
    };
  }

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(stmts: { run: () => Promise<unknown> }[]) {
      const results = [];
      for (const stmt of stmts) results.push(await stmt.run());
      return results;
    },
  } as unknown as Env["DB"];

  return { db, sourcesRows, versionRows, blobRows };
}

function fakeQueue(impl?: () => Promise<void>) {
  const send = vi.fn(impl ?? (async () => {}));
  return { send } as unknown as Env["INGEST_Q"] & { send: typeof send };
}

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

// ----------------------------------------------------------------------------
// createSource — dedup (I8), nuova versione, isolamento owner (I7)
// ----------------------------------------------------------------------------

describe("createSource — dedup per hash (I8)", () => {
  it("stesso owner, stesso canonicalUri, stesso contenuto ⇒ seconda chiamata duplicate:true, stesso sourceId/versionId", async () => {
    const { db } = fakeStatefulD1();
    const input = {
      ownerId: "owner-1",
      title: "Nota",
      kind: "note" as const,
      canonicalUri: "https://example.test/doc",
      mimeType: "text/plain",
      content: "contenuto identico",
    };
    const first = await createSource(db, input);
    expect(first.duplicate).toBe(false);
    expect(first.versionNo).toBe(1);

    const second = await createSource(db, input);
    expect(second.duplicate).toBe(true);
    expect(second.sourceId).toBe(first.sourceId);
    expect(second.versionId).toBe(first.versionId);
  });

  it("stesso owner, stesso canonicalUri, contenuto diverso ⇒ nuova versione (version_no+1), non duplicate", async () => {
    const { db } = fakeStatefulD1();
    const base = {
      ownerId: "owner-1",
      title: "Nota",
      kind: "note" as const,
      canonicalUri: "https://example.test/doc",
      mimeType: "text/plain",
    };
    const first = await createSource(db, { ...base, content: "versione 1" });
    const second = await createSource(db, { ...base, content: "versione 2" });
    expect(second.duplicate).toBe(false);
    expect(second.sourceId).toBe(first.sourceId); // stessa fonte
    expect(second.versionId).not.toBe(first.versionId);
    expect(second.versionNo).toBe(2);
  });

  it("senza canonicalUri, contenuto identico ⇒ sempre nuova fonte (nessuna chiave stabile per il dedup tra fonti)", async () => {
    const { db } = fakeStatefulD1();
    const input = {
      ownerId: "owner-1",
      title: "Nota libera",
      kind: "note" as const,
      canonicalUri: null,
      mimeType: "text/plain",
      content: "stesso testo",
    };
    const first = await createSource(db, input);
    const second = await createSource(db, input);
    expect(first.sourceId).not.toBe(second.sourceId);
    expect(second.duplicate).toBe(false);
  });
});

describe("createSource — isolamento per ownerId (I7)", () => {
  it("due owner con lo stesso canonicalUri e lo stesso contenuto non condividono la fonte", async () => {
    const { db } = fakeStatefulD1();
    const ownerAResult = await createSource(db, {
      ownerId: "owner-A",
      title: "Doc",
      kind: "file",
      canonicalUri: "https://example.test/shared",
      mimeType: "text/markdown",
      content: "testo",
    });
    const ownerBResult = await createSource(db, {
      ownerId: "owner-B",
      title: "Doc",
      kind: "file",
      canonicalUri: "https://example.test/shared",
      mimeType: "text/markdown",
      content: "testo",
    });
    expect(ownerBResult.duplicate).toBe(false); // non è un duplicato dell'altro owner
    expect(ownerBResult.sourceId).not.toBe(ownerAResult.sourceId);
  });
});

describe("createSource — nessun approved creato da questo percorso", () => {
  it("la riga di versione inserita non ha alcun campo di revisione", async () => {
    const { db, versionRows } = fakeStatefulD1();
    await createSource(db, {
      ownerId: "owner-1",
      title: "Doc",
      kind: "file",
      canonicalUri: null,
      mimeType: "text/plain",
      content: "testo",
    });
    expect(versionRows).toHaveLength(1);
    expect(versionRows[0]).not.toHaveProperty("review_status");
    expect(versionRows[0]).not.toHaveProperty("reviewed_by");
  });
});

// ----------------------------------------------------------------------------
// Endpoint HTTP — ACL, validazione Zod, accodamento, 503 esplicito
// ----------------------------------------------------------------------------

function postSource(body: unknown, env: Env) {
  return app.request(
    "/api/sources",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    env,
  );
}

const VALID_BODY = {
  title: "Guida OWASP",
  kind: "note" as const,
  mimeType: "text/plain" as const,
  content: "Contenuto di prova",
};

describe("POST /api/sources — ACL fail-closed", () => {
  it("risponde 401 senza DEV_OWNER_ID", async () => {
    const res = await postSource(VALID_BODY, fakeEnv());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });
});

describe("POST /api/sources — validazione Zod", () => {
  it("input vuoto ⇒ 400 invalid_body", async () => {
    const { db } = fakeStatefulD1();
    const res = await postSource({}, fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_body");
  });

  it("mimeType non supportato ⇒ 400 invalid_body", async () => {
    const { db } = fakeStatefulD1();
    const res = await postSource(
      { ...VALID_BODY, mimeType: "application/pdf" },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_body");
  });

  it("kind non supportato (es. 'url', fetch remoto escluso in questa fase) ⇒ 400 invalid_body", async () => {
    const { db } = fakeStatefulD1();
    const res = await postSource(
      { ...VALID_BODY, kind: "url" },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db }),
    );
    expect(res.status).toBe(400);
  });

  it("contenuto oltre 128 KB (byte reali, non caratteri) ⇒ 400 payload_too_large", async () => {
    const { db } = fakeStatefulD1();
    // 'é' = 2 byte UTF-8, 1 code unit UTF-16: 70.000 caratteri ⇒ 70.000 code
    // unit (sotto il limite Zod di 131.072 caratteri) ma 140.000 byte reali
    // (sopra il limite di 131.072 byte) — esercita il controllo byte dedicato,
    // non solo il limite Zod sulla lunghezza stringa.
    const content = "é".repeat(70_000);
    const res = await postSource(
      { ...VALID_BODY, content },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("payload_too_large");
  });
});

describe("POST /api/sources — successo e accodamento (mockato, esito dichiarato)", () => {
  it("accettato ⇒ 201 con sourceId/versionId/status, messaggio accodato con v1/step extract", async () => {
    const { db } = fakeStatefulD1();
    const queue = fakeQueue();
    const res = await postSource(VALID_BODY, fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db, INGEST_Q: queue }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      sourceId: string;
      versionId: string;
      status: string;
      queued: boolean;
    };
    expect(body.status).toBe("pending");
    expect(body.queued).toBe(true);
    expect(queue.send).toHaveBeenCalledTimes(1);
    expect(queue.send).toHaveBeenCalledWith({ v: 1, sourceVersionId: body.versionId, step: "extract" });
    // Nessun campo di revisione nella risposta: questo percorso non approva nulla.
    expect(body).not.toHaveProperty("reviewStatus");
  });

  it("accodamento fallito ⇒ 201 comunque (dati già persistiti) con queued:false dichiarato", async () => {
    const { db } = fakeStatefulD1();
    const queue = fakeQueue(async () => {
      throw new Error("queue unreachable");
    });
    const res = await postSource(VALID_BODY, fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db, INGEST_Q: queue }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { queued: boolean };
    expect(body.queued).toBe(false);
  });

  it("duplicato (I8) ⇒ 200 { duplicate: true }, nessun nuovo accodamento", async () => {
    const { db } = fakeStatefulD1();
    const queue = fakeQueue();
    const env = fakeEnv({ DEV_OWNER_ID: "owner-1", DB: db, INGEST_Q: queue });
    const bodyWithUri = { ...VALID_BODY, canonicalUri: "https://example.test/doc" };

    const first = await postSource(bodyWithUri, env);
    expect(first.status).toBe(201);
    queue.send.mockClear();

    const second = await postSource(bodyWithUri, env);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { duplicate: boolean };
    expect(secondBody.duplicate).toBe(true);
    expect(queue.send).not.toHaveBeenCalled();
  });

  it("risponde 503 esplicito se D1 non è raggiungibile (nessun fallback silenzioso)", async () => {
    const brokenDb = {
      prepare() {
        throw new Error("d1 unreachable");
      },
    } as unknown as Env["DB"];
    const res = await postSource(VALID_BODY, fakeEnv({ DEV_OWNER_ID: "owner-1", DB: brokenDb }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "unreachable" });
  });
});
