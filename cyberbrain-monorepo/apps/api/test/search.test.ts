import { describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import type { Env } from "../src/types";

/**
 * Test unitari su Hono (stesso pattern di `test/health.test.ts`): nessun
 * runtime Workers reale, D1 è un binding finto. Coprono solo i percorsi
 * raggiungibili senza una D1 reale (401, 400 di validazione, 503 su D1
 * irraggiungibile). Le invarianti R1-R11 di `search-design.md` §11
 * richiedono un corpus reale su D1 locale (owner multipli, versione in
 * quarantena, chunk rejected) e vanno verificate con
 * `wrangler d1 execute`/`wrangler dev --local`, come indicato nel report di
 * consegna: questa suite NON le sostituisce.
 */

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

/**
 * D1 finto minimale: risponde sia a `prepare(sql).all()` (usato da
 * `loadIdentifierSchemes`, senza parametri) sia a `prepare(sql).bind(...).all()`
 * (usato dalle query di ricerca), con righe fisse per frammento di SQL.
 */
function fakeD1(resultsBySqlFragment: { match: string; results: unknown[] }[] = []): Env["DB"] {
  return {
    prepare(sql: string) {
      const found = resultsBySqlFragment.find((r) => sql.includes(r.match));
      const results = found?.results ?? [];
      const statement = {
        all: async () => ({ results, meta: {} }),
        bind: () => statement,
      };
      return statement;
    },
  } as unknown as Env["DB"];
}

function postSearch(body: unknown, env: Env) {
  return app.request(
    "/api/search",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    env,
  );
}

describe("POST /api/search — ACL fail-closed (§5.1)", () => {
  it("risponde 401 senza DEV_OWNER_ID (staging/prod simulati)", async () => {
    const res = await postSearch({ q: "cve" }, fakeEnv());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });
});

describe("POST /api/search — validazione al confine", () => {
  it("risponde 400 invalid_query su corpo non valido", async () => {
    const res = await postSearch({ q: "x" }, fakeEnv({ DEV_OWNER_ID: "owner-1" })); // q sotto min(2)
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("invalid_query");
  });

  it("risponde 400 pagination_beyond_pool quando offset+limit > 100", async () => {
    const res = await postSearch(
      { q: "cve", offset: 95, limit: 10 },
      fakeEnv({ DEV_OWNER_ID: "owner-1" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "pagination_beyond_pool" });
  });

  it("risponde 400 query_unusable quando non resta nessun termine utile e nessun identificatore", async () => {
    const res = await postSearch(
      { q: ": * - +" },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: fakeD1([{ match: "identifier_schemes", results: [] }]) }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "query_unusable" });
  });

  it("rifiuta review_status 'rejected' come filtro (non è un filtro ammesso)", async () => {
    const res = await postSearch(
      { q: "cve", filters: { reviewStatus: ["rejected"] } },
      fakeEnv({ DEV_OWNER_ID: "owner-1" }),
    );
    expect(res.status).toBe(400);
  });
});

describe("POST /api/search — degradazione dichiarata, mai un fallback silenzioso", () => {
  it("risponde 503 esplicito se D1 non è raggiungibile", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await postSearch({ q: "cve backdoor" }, fakeEnv({ DEV_OWNER_ID: "owner-1" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "unreachable" });
    errSpy.mockRestore();
  });

  it("dichiara retrieval.mode='fts' e degraded=[vector:disabled] quando il retriever vettoriale è disabilitato (decisione utente, S1)", async () => {
    const res = await postSearch(
      { q: "cve backdoor" },
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: fakeD1([{ match: "identifier_schemes", results: [] }]),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      retrieval: { mode: string; degraded: { component: string; reason: string }[] };
    };
    expect(body.retrieval.mode).toBe("fts");
    expect(body.retrieval.degraded).toEqual([{ component: "vector", reason: "disabled" }]);
  });
});
