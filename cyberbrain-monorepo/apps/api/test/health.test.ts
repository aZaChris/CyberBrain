import { describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import type { Env } from "../src/types";

/**
 * Test unitari su Hono (app.request con binding finto, senza runtime Workers
 * reale — pattern "Unit su Hono" del riferimento templates.md). Non
 * sostituiscono la verifica in `wrangler dev --local` con D1 reale, che non è
 * stato possibile eseguire in questa sessione (vedi report di consegna).
 */
function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    DOCS: {} as Env["DOCS"],
    INGEST_Q: {} as Env["INGEST_Q"],
    ...overrides,
  };
}

describe("GET /api/health", () => {
  it("risponde 400 con limit non valido (percorso input non valido)", async () => {
    const res = await app.request("/api/health?limit=0", {}, fakeEnv());
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; details?: unknown };
    expect(body.error).toBe("invalid_query");
  });

  it("risponde 503 con stato esplicito se D1 non è raggiungibile, senza fallback silenzioso", async () => {
    // Binding D1 finto (oggetto vuoto `{}`): drizzle(env.DB) costruisce comunque
    // il client, ma alla prima query reale il binding non ha `.prepare`, quindi
    // lancia `TypeError: this.client.prepare is not a function`. È il comportamento
    // VOLUTO per simulare "D1 irraggiungibile" senza un binding D1 reale in test
    // unitari: l'errore è catturato da health.ts e tradotto in 503 "degraded",
    // mai mascherato da "ok" (principio 2 della Constitution). Il log di errore
    // nello stderr del test è lo stesso evento strutturato che un alert
    // reale (wrangler tail / Workers Logs) intercetterebbe in produzione.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request("/api/health", {}, fakeEnv());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "degraded", db: "unreachable" });
    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(errSpy.mock.calls[0][0] as string);
    expect(logged.msg).toBe("healthcheck_db_failed");
    errSpy.mockRestore();
  });
});

describe("rotte sconosciute", () => {
  it("risponde 404 su rotta inesistente", async () => {
    const res = await app.request("/api/does-not-exist", {}, fakeEnv());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});
