import { afterEach, describe, expect, it, vi } from "vitest";
import { routeChat } from "../src/ai/router";
import type { Env } from "../src/types";

/**
 * Test sul routing esplicito (Task 5, criterio 1): nessuna chiamata di rete
 * reale (`fetch`/`env.AI.run` sono sempre mock). Copre: nessun provider
 * abilitato ⇒ nessun fallback silenzioso, solo esiti riportati; fallback
 * esplicito ollama→workers-ai su errore; successo diretto senza fallback.
 */

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

const baseReq = { messages: [{ role: "user" as const, content: "ciao" }], maxOutputTokens: 100, requestId: "r1" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("routeChat — costo zero di default", () => {
  it("nessun provider abilitato: result null, entrambi i candidati 'skipped_disabled', nessun fallback registrato", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const outcome = await routeChat("rag.answer", fakeEnv(), baseReq);
    expect(outcome.result).toBeNull();
    expect(outcome.attempted).toEqual([
      { provider: "ollama", outcome: "skipped_disabled", reason: "disabled" },
      { provider: "workers-ai", outcome: "skipped_disabled", reason: "disabled" },
    ]);
    expect(outcome.fallbackFrom).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled(); // nessuna rete reale, nemmeno un tentativo
  });
});

describe("routeChat — fallback esplicito", () => {
  it("ollama abilitato e funzionante: usato direttamente, nessun fallback", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: { content: "ok ollama" } }), { status: 200 }),
    );
    const env = fakeEnv({ AI_ENABLE_OLLAMA: "true", OLLAMA_BASE_URL: "http://localhost:11434" });
    const outcome = await routeChat("rag.answer", env, baseReq);
    expect(outcome.result?.provider).toBe("ollama");
    expect(outcome.attempted).toEqual([{ provider: "ollama", outcome: "ok" }]);
    expect(outcome.fallbackFrom).toBeUndefined();
  });

  it("ollama abilitato ma fallisce, workers-ai abilitato e funzionante: fallback esplicito registrato", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const run = vi.fn().mockResolvedValue({ response: "ok workers-ai" });
    const env = fakeEnv({
      AI_ENABLE_OLLAMA: "true",
      OLLAMA_BASE_URL: "http://localhost:11434",
      AI_ENABLE_WORKERS_AI: "true",
      AI: { run } as unknown as Env["AI"],
    });
    const outcome = await routeChat("rag.answer", env, baseReq);
    expect(outcome.result?.provider).toBe("workers-ai");
    expect(outcome.fallbackFrom).toBe("ollama");
    expect(outcome.attempted).toEqual([
      { provider: "ollama", outcome: "error", reason: "unavailable" },
      { provider: "workers-ai", outcome: "ok" },
    ]);
  });

  it("entrambi abilitati ma entrambi falliscono: result null, nessuna risposta inventata", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    const env = fakeEnv({
      AI_ENABLE_OLLAMA: "true",
      OLLAMA_BASE_URL: "http://localhost:11434",
      AI_ENABLE_WORKERS_AI: "true",
      AI: { run } as unknown as Env["AI"],
    });
    const outcome = await routeChat("rag.answer", env, baseReq);
    expect(outcome.result).toBeNull();
    expect(outcome.fallbackFrom).toBe("workers-ai"); // l'ultimo tentativo fallito prima di esaurire i candidati
    expect(outcome.attempted.map((a) => a.outcome)).toEqual(["error", "error"]);
  });
});
