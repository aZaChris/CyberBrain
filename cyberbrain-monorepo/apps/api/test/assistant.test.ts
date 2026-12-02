import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import type { Env } from "../src/types";

/**
 * Test unitari su Hono per l'endpoint RAG (Task 5), stesso pattern di
 * `test/search.test.ts`: nessun runtime Workers reale, D1 e i provider AI
 * sono finti/mock. Non sostituiscono una verifica end-to-end con D1 locale
 * reale (stesso limite dichiarato per `search.test.ts`, qui esteso al layer
 * AI: nessuna chiamata di rete reale a Ollama/Workers AI in questo file).
 */

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

function rawCandidateRow(overrides: Record<string, unknown> = {}) {
  return {
    chunk_id: "sv1:0",
    source_id: "src-1",
    source_version_id: "sv1",
    ordinal: 0,
    heading_path: null,
    page_start: null,
    page_end: null,
    char_start: 0,
    char_end: 48,
    text_hash: "a".repeat(64),
    origin: "source_original",
    review_status: "unverified",
    full_text: "Testo su CVE-2024-1234 riguardo una vulnerabilita nota.",
    source_title: "Fonte di test",
    source_trust: "trusted",
    version_no: 1,
    acquired_at: "2026-01-01T00:00:00.000Z",
    normalized_text_available: 1,
    ...overrides,
  };
}

/** D1 finto: stesso pattern di `test/search.test.ts`, righe per fragment SQL. */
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

/** D1 con un identificatore CVE risolvibile a un chunk completo (per i test che richiedono una citazione). */
function d1WithOneIdentifierMatch(): Env["DB"] {
  return fakeD1([
    { match: "identifier_schemes", results: [{ scheme: "CVE", pattern: "CVE-\\d{4}-\\d+" }] },
    { match: "chunk_identifiers", results: [rawCandidateRow()] },
  ]);
}

function postAssistant(body: unknown, env: Env) {
  return app.request(
    "/api/assistant",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    env,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/assistant — ACL fail-closed (stesso §5.1 di search)", () => {
  it("risponde 401 senza DEV_OWNER_ID", async () => {
    const res = await postAssistant({ q: "cve" }, fakeEnv());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });
});

describe("POST /api/assistant — validazione al confine", () => {
  it("risponde 400 invalid_query su query troppo corta", async () => {
    const res = await postAssistant({ q: "x" }, fakeEnv({ DEV_OWNER_ID: "owner-1" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toBe("invalid_query");
  });

  it("risponde 400 query_unusable senza termini utili né identificatori", async () => {
    const res = await postAssistant(
      { q: ": * - +" },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: fakeD1([{ match: "identifier_schemes", results: [] }]) }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "query_unusable" });
  });
});

describe("POST /api/assistant — degradazione dichiarata, mai testo inventato", () => {
  it("503 esplicito se D1 non è raggiungibile", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await postAssistant({ q: "cve backdoor" }, fakeEnv({ DEV_OWNER_ID: "owner-1" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "unreachable" });
    errSpy.mockRestore();
  });

  it("nessun candidato: insufficient_sources, nessuna citazione, nessun tentativo AI (risparmio della chiamata)", async () => {
    const res = await postAssistant(
      { q: "parola assente ovunque" },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: fakeD1([{ match: "identifier_schemes", results: [] }]) }),
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { status: string; citations: unknown[]; answer: unknown; ai: { attempted: unknown[] } };
    expect(body.status).toBe("insufficient_sources");
    expect(body.citations).toEqual([]);
    expect(body.answer).toBeNull();
    expect(body.ai.attempted).toEqual([]); // nessuna chiamata AI tentata senza evidenza
  });

  it("evidenza sufficiente ma nessun provider AI abilitato: degraded_no_provider con citazioni reali, answer null", async () => {
    const res = await postAssistant(
      { q: "CVE-2024-1234" },
      fakeEnv({ DEV_OWNER_ID: "owner-1", DB: d1WithOneIdentifierMatch() }),
    );
    expect(res.status).toBe(200);
    const body = await res.json() as {
      status: string;
      answer: unknown;
      citations: { chunkId: string }[];
      ai: { provider: unknown; degraded: { component: string; reason: string } | null; attempted: { provider: string; outcome: string }[] };
    };
    expect(body.status).toBe("degraded_no_provider");
    expect(body.answer).toBeNull(); // nessuna risposta inventata senza modello
    expect(body.citations).toHaveLength(1);
    expect(body.citations[0].chunkId).toBe("sv1:0");
    expect(body.ai.provider).toBeNull();
    expect(body.ai.degraded).toEqual({ component: "llm", reason: "disabled" });
    expect(body.ai.attempted).toEqual([
      { provider: "ollama", outcome: "skipped_disabled", reason: "disabled" },
      { provider: "workers-ai", outcome: "skipped_disabled", reason: "disabled" },
    ]);
  });

  it("provider Ollama abilitato e mock funzionante: risposta citata, nessuna rete reale", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: { content: "La vulnerabilita' e' descritta in [sv1:0]." } }), {
        status: 200,
      }),
    );
    const res = await postAssistant(
      { q: "CVE-2024-1234" },
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: d1WithOneIdentifierMatch(),
        AI_ENABLE_OLLAMA: "true",
        OLLAMA_BASE_URL: "http://localhost:11434",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json() as { status: string; answer: string; ai: { provider: string }; citations: unknown[] };
    expect(body.status).toBe("ok");
    expect(body.answer).toContain("[sv1:0]");
    expect(body.ai.provider).toBe("ollama");
    expect(body.citations).toHaveLength(1);
  });

  it("provider abilitato ma la risposta cita un chunk non fornito: warning 'ungrounded_citation', nessun blocco", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: { content: "Fonte inventata: [sv9:9]." } }), { status: 200 }),
    );
    const res = await postAssistant(
      { q: "CVE-2024-1234" },
      fakeEnv({
        DEV_OWNER_ID: "owner-1",
        DB: d1WithOneIdentifierMatch(),
        AI_ENABLE_OLLAMA: "true",
        OLLAMA_BASE_URL: "http://localhost:11434",
      }),
    );
    const body = await res.json() as { warnings: string[] };
    expect(body.warnings).toContain("ungrounded_citation");
  });
});
