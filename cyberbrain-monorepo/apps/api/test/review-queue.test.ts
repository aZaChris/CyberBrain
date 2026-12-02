import { describe, expect, it } from "vitest";
import { app } from "../src/index";
import type { Env } from "../src/types";
import {
  groupConceptRows,
  groupDerivedItemRows,
  groupEdgeRows,
  decideReviewItem,
  findReviewTarget,
} from "../src/db/review-queue";

/**
 * Stesso pattern di `test/search.test.ts`: Hono con binding Env finto, nessun
 * runtime Workers reale. Le invarianti che richiedono più righe/tabelle reali
 * (isolamento owner end-to-end su dati seedati, race su approve/reject) sono
 * state verificate anche con `wrangler d1 execute cyberbrain-dev --local` in
 * questa sessione (vedi report di consegna); questa suite copre i percorsi
 * HTTP raggiungibili senza D1 reale più la logica pura di raggruppamento, che
 * NON richiede D1 per essere verificata in modo esaustivo.
 */

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

/** D1 finto: risponde a `.all()` con righe fisse e a `.run()` con `meta.changes`. */
function fakeD1(options: {
  allBySqlFragment?: { match: string; results: unknown[] }[];
  runChanges?: number;
} = {}): Env["DB"] {
  const allBySqlFragment = options.allBySqlFragment ?? [];
  const runChanges = options.runChanges ?? 0;
  return {
    prepare(sql: string) {
      const found = allBySqlFragment.find((r) => sql.includes(r.match));
      const results = found?.results ?? [];
      const statement = {
        all: async () => ({ results, meta: {} }),
        run: async () => ({ success: true, meta: { changes: runChanges } }),
        bind: () => statement,
      };
      return statement;
    },
  } as unknown as Env["DB"];
}

// ----------------------------------------------------------------------------
// Logica pura di raggruppamento (nessuna evidenza su chunk reale ⇒ fuori coda)
// ----------------------------------------------------------------------------

const EVIDENCE_COLS = {
  quote: "testo citato",
  source_id: "src-1",
  version_id: "ver-1",
  chunk_origin: "source_original" as const,
  chunk_review_status: "unverified" as const,
  source_title: "Documento di prova",
  source_trust: "untrusted" as const,
  version_no: 1,
};

describe("groupDerivedItemRows — criterio 2: solo evidenza su chunk reale", () => {
  it("un derived_item con almeno una riga di evidenza entra in coda con la citazione", () => {
    const items = groupDerivedItemRows([
      {
        item_id: "di-1",
        item_origin: "ai_claim",
        item_body: "Affermazione proposta dal modello",
        item_model: "llama-3-8b",
        item_created_by: "agent-document-analyst",
        item_created_at: "2026-12-01T10:00:00.000Z",
        chunk_id: "chunk-1",
        ...EVIDENCE_COLS,
      },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "derived_item", id: "di-1", reviewStatus: "unverified" });
    expect(items[0]!.evidence).toHaveLength(1);
    expect(items[0]!.evidence[0]!.chunkId).toBe("chunk-1");
    expect(items[0]!.evidence[0]!.provenance.label).toBe("contenuto_originale");
  });

  it("nessuna riga di input (nessuna evidenza su chunk reale per la JOIN) ⇒ nessun item in uscita", () => {
    // La query SQL usa JOIN (non LEFT JOIN): un derived_item senza evidenza
    // valida non produce mai righe. Qui si verifica il lato puro: un elenco
    // di righe vuoto non genera item fantasma.
    expect(groupDerivedItemRows([])).toEqual([]);
  });

  it("due righe di evidenza per lo stesso item vengono aggregate in un solo elemento della coda", () => {
    const base = {
      item_id: "di-2",
      item_origin: "ai_summary",
      item_body: "Riassunto",
      item_model: "llama-3-8b",
      item_created_by: "agent-document-analyst",
      item_created_at: "2026-12-01T10:00:00.000Z",
      ...EVIDENCE_COLS,
    };
    const items = groupDerivedItemRows([
      { ...base, chunk_id: "chunk-1" },
      { ...base, chunk_id: "chunk-2" },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]!.evidence.map((e) => e.chunkId)).toEqual(["chunk-1", "chunk-2"]);
  });
});

describe("groupConceptRows / groupEdgeRows", () => {
  it("un concetto con evidenza produce un riepilogo leggibile", () => {
    const items = groupConceptRows([
      {
        item_id: "co-1",
        item_origin: "ai_claim",
        item_label: "SQL Injection",
        item_concept_type: "vulnerability_class",
        item_created_at: "2026-12-01T10:00:00.000Z",
        chunk_id: "chunk-1",
        ...EVIDENCE_COLS,
      },
    ]);
    expect(items[0]!.summary).toBe("SQL Injection (vulnerability_class)");
  });

  it("un arco con evidenza produce un riepilogo src/relation/dst", () => {
    const items = groupEdgeRows([
      {
        item_id: "e-1",
        item_origin: "ai_claim",
        item_relation: "exploits",
        item_created_at: "2026-12-01T10:00:00.000Z",
        src_label: "CVE-2024-3094",
        dst_label: "OpenSSH",
        chunk_id: "chunk-1",
        ...EVIDENCE_COLS,
      },
    ]);
    expect(items[0]!.summary).toContain("CVE-2024-3094");
    expect(items[0]!.summary).toContain("OpenSSH");
  });
});

// ----------------------------------------------------------------------------
// findReviewTarget / decideReviewItem — isolamento owner e non riscrivibilità
// ----------------------------------------------------------------------------

describe("findReviewTarget — isolamento owner (I7)", () => {
  it("nessuna riga trovata ⇒ null (id inesistente o di un altro owner, stessa risposta)", async () => {
    const db = fakeD1({ allBySqlFragment: [] });
    const target = await findReviewTarget(db, { id: "missing", ownerId: "owner-1" });
    expect(target).toBeNull();
  });

  it("riga trovata ⇒ kind e reviewStatus correnti", async () => {
    const db = fakeD1({
      allBySqlFragment: [
        { match: "derived_items", results: [{ kind: "derived_item", id: "di-1", review_status: "unverified" }] },
      ],
    });
    const target = await findReviewTarget(db, { id: "di-1", ownerId: "owner-1" });
    expect(target).toEqual({ kind: "derived_item", id: "di-1", reviewStatus: "unverified" });
  });
});

describe("decideReviewItem — nessun approved senza azione umana ripetibile (I6)", () => {
  it("prima decisione: UPDATE applica 1 riga ⇒ outcome 'decided'", async () => {
    const db = fakeD1({ runChanges: 1 });
    const result = await decideReviewItem(db, {
      kind: "derived_item",
      id: "di-1",
      ownerId: "owner-1",
      reviewedBy: "owner-1",
      decision: "approved",
    });
    expect(result.outcome).toBe("decided");
  });

  it("decisione già presa (WHERE review_status='unverified' non più soddisfatto) ⇒ 'already_decided', nessuna riscrittura", async () => {
    const db = fakeD1({ runChanges: 0 });
    const result = await decideReviewItem(db, {
      kind: "derived_item",
      id: "di-1",
      ownerId: "owner-1",
      reviewedBy: "owner-1",
      decision: "approved",
    });
    expect(result.outcome).toBe("already_decided");
  });
});

// ----------------------------------------------------------------------------
// Endpoint HTTP — ACL fail-closed, validazione, 404 cross-owner
// ----------------------------------------------------------------------------

function getQueue(env: Env) {
  return app.request("/api/review-queue", { method: "GET" }, env);
}

function postDecision(path: string, env: Env) {
  return app.request(
    path,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) },
    env,
  );
}

describe("GET /api/review-queue — ACL fail-closed", () => {
  it("risponde 401 senza DEV_OWNER_ID", async () => {
    const res = await getQueue(fakeEnv());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });

  it("risponde 503 esplicito se D1 non è raggiungibile (nessun fallback silenzioso)", async () => {
    const brokenDb = {
      prepare() {
        throw new Error("d1 unreachable");
      },
    } as unknown as Env["DB"];
    const res = await getQueue(fakeEnv({ DEV_OWNER_ID: "owner-1", DB: brokenDb }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "unreachable" });
  });

  it("con coda vuota risponde 200 { items: [] }", async () => {
    const res = await getQueue(fakeEnv({ DEV_OWNER_ID: "owner-1", DB: fakeD1() }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [] });
  });
});

describe("POST /api/review-queue/:id/approve e /reject — ACL e validazione", () => {
  it("risponde 401 senza DEV_OWNER_ID", async () => {
    const res = await postDecision("/api/review-queue/di-1/approve", fakeEnv());
    expect(res.status).toBe(401);
  });

  it("risponde 404 su id inesistente o di un altro owner (stessa risposta, nessuna distinzione)", async () => {
    const res = await postDecision(
      "/api/review-queue/other-owner-item/approve",
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: fakeD1({ allBySqlFragment: [] }) }),
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("risponde 409 se l'elemento esiste per l'owner ma non è più 'unverified' (nessuna riscrittura di una decisione presa)", async () => {
    const res = await postDecision(
      "/api/review-queue/di-1/approve",
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: fakeD1({
          allBySqlFragment: [
            { match: "derived_items", results: [{ kind: "derived_item", id: "di-1", review_status: "approved" }] },
          ],
        }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_decided", reviewStatus: "approved" });
  });

  it("approve: elemento 'unverified' dell'owner ⇒ 200 con reviewStatus='approved'", async () => {
    const res = await postDecision(
      "/api/review-queue/di-1/approve",
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: fakeD1({
          allBySqlFragment: [
            { match: "derived_items", results: [{ kind: "derived_item", id: "di-1", review_status: "unverified" }] },
          ],
          runChanges: 1,
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "di-1", kind: "derived_item", reviewStatus: "approved" });
  });

  it("reject: elemento 'unverified' dell'owner ⇒ 200 con reviewStatus='rejected'", async () => {
    const res = await postDecision(
      "/api/review-queue/co-1/reject",
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: fakeD1({
          allBySqlFragment: [
            { match: "concepts", results: [{ kind: "concept", id: "co-1", review_status: "unverified" }] },
          ],
          runChanges: 1,
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "co-1", kind: "concept", reviewStatus: "rejected" });
  });

  it("corpo non valido (campo inatteso) risponde 400 invalid_body", async () => {
    const res = await app.request(
      "/api/review-queue/di-1/approve",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewStatus: "approved" }), // campo non ammesso: strict()
      },
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: fakeD1({
          allBySqlFragment: [
            { match: "derived_items", results: [{ kind: "derived_item", id: "di-1", review_status: "unverified" }] },
          ],
        }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toMatchObject({ error: "invalid_body" });
  });
});
