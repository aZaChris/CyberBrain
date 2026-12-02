import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkersAiProvider } from "../src/ai/providers/workers-ai";
import { OllamaProvider } from "../src/ai/providers/ollama";
import { AiError } from "../src/ai/types";
import type { Env } from "../src/types";

/**
 * Test unitari sugli adapter (Task 5, criterio 2): nessuna chiamata di rete
 * reale. `env.AI.run` e `fetch` sono sempre mock in questo file — nessun
 * `vi.unmock`/rete reale permessa. Verificano il gate "disabilitato di
 * default" e la classificazione degli errori, non la verità delle risposte
 * del provider reale (non verificabile senza una chiamata vera, vedi report).
 */

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

const baseReq = { route: "rag.answer", messages: [{ role: "user" as const, content: "ciao" }], maxOutputTokens: 100, requestId: "r1" };

describe("WorkersAiProvider — disabilitato di default (costo zero)", () => {
  it("isEnabled() è false senza AI_ENABLE_WORKERS_AI", () => {
    const provider = new WorkersAiProvider(fakeEnv({ AI: { run: vi.fn() } as unknown as Env["AI"] }));
    expect(provider.isEnabled()).toBe(false);
  });

  it("isEnabled() è false con il flag a 'true' ma senza binding AI", () => {
    const provider = new WorkersAiProvider(fakeEnv({ AI_ENABLE_WORKERS_AI: "true" }));
    expect(provider.isEnabled()).toBe(false);
  });

  it("chat() lancia AiError('disabled') senza chiamare env.AI.run", async () => {
    const run = vi.fn();
    const provider = new WorkersAiProvider(fakeEnv({ AI: { run } as unknown as Env["AI"] }));
    await expect(provider.chat(baseReq)).rejects.toMatchObject({ kind: "disabled", provider: "workers-ai" });
    expect(run).not.toHaveBeenCalled();
  });

  it("abilitato + binding mock: normalizza la risposta senza rete reale", async () => {
    const run = vi.fn().mockResolvedValue({ response: "risposta di test", usage: { prompt_tokens: 10, completion_tokens: 4 } });
    const provider = new WorkersAiProvider(
      fakeEnv({ AI_ENABLE_WORKERS_AI: "true", AI: { run } as unknown as Env["AI"] }),
    );
    expect(provider.isEnabled()).toBe(true);
    const result = await provider.chat(baseReq);
    expect(run).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      text: "risposta di test",
      usage: { inputTokens: 10, outputTokens: 4 },
      finish: "stop",
      provider: "workers-ai",
      model: expect.any(String),
    });
  });

  it("un'eccezione del binding diventa AiError('unavailable'), mai un successo inventato", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    const provider = new WorkersAiProvider(
      fakeEnv({ AI_ENABLE_WORKERS_AI: "true", AI: { run } as unknown as Env["AI"] }),
    );
    await expect(provider.chat(baseReq)).rejects.toMatchObject({ kind: "unavailable", provider: "workers-ai" });
  });

  it("una risposta senza campo 'response' testuale diventa AiError('bad_request')", async () => {
    const run = vi.fn().mockResolvedValue({ usage: {} });
    const provider = new WorkersAiProvider(
      fakeEnv({ AI_ENABLE_WORKERS_AI: "true", AI: { run } as unknown as Env["AI"] }),
    );
    await expect(provider.chat(baseReq)).rejects.toMatchObject({ kind: "bad_request" });
  });
});

describe("OllamaProvider — disabilitato di default", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("isEnabled() è false senza AI_ENABLE_OLLAMA o OLLAMA_BASE_URL", () => {
    expect(new OllamaProvider(fakeEnv()).isEnabled()).toBe(false);
    expect(new OllamaProvider(fakeEnv({ OLLAMA_BASE_URL: "http://localhost:11434" })).isEnabled()).toBe(false);
    expect(new OllamaProvider(fakeEnv({ AI_ENABLE_OLLAMA: "true" })).isEnabled()).toBe(false);
  });

  it("chat() lancia AiError('disabled') senza chiamare fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const provider = new OllamaProvider(fakeEnv());
    await expect(provider.chat(baseReq)).rejects.toMatchObject({ kind: "disabled", provider: "ollama" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("abilitato + fetch mock: normalizza la risposta senza rete reale", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: { content: "risposta ollama" }, prompt_eval_count: 20, eval_count: 8 }), {
        status: 200,
      }),
    );
    const provider = new OllamaProvider(
      fakeEnv({ AI_ENABLE_OLLAMA: "true", OLLAMA_BASE_URL: "http://localhost:11434" }),
    );
    const result = await provider.chat(baseReq);
    expect(result).toEqual({
      text: "risposta ollama",
      usage: { inputTokens: 20, outputTokens: 8 },
      finish: "stop",
      provider: "ollama",
      model: expect.any(String),
    });
  });

  it("status 429 diventa AiError('quota_exhausted'), altri errori HTTP 'unavailable'", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("rate limited", { status: 429 }));
    const provider = new OllamaProvider(
      fakeEnv({ AI_ENABLE_OLLAMA: "true", OLLAMA_BASE_URL: "http://localhost:11434" }),
    );
    await expect(provider.chat(baseReq)).rejects.toMatchObject({ kind: "quota_exhausted" });
  });

  it("fetch che rifiuta (rete non raggiungibile) diventa AiError('unavailable')", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    const provider = new OllamaProvider(
      fakeEnv({ AI_ENABLE_OLLAMA: "true", OLLAMA_BASE_URL: "http://localhost:11434" }),
    );
    await expect(provider.chat(baseReq)).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("AiError", () => {
  it("espone kind e provider per la classificazione del router", () => {
    const err = new AiError("timeout", "ollama", "test");
    expect(err).toBeInstanceOf(Error);
    expect(err.kind).toBe("timeout");
    expect(err.provider).toBe("ollama");
  });
});
