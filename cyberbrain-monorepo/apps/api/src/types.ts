/**
 * Binding del Worker (D1, R2, Queue) dichiarati a mano.
 *
 * Normalmente vanno generati con `wrangler types` in `worker-configuration.d.ts`
 * (vedi riferimento `cloudflare-development/references/templates.md`). In questa
 * sessione non è stato possibile eseguire `wrangler` (vedi report di consegna):
 * rigenerare i tipi con `pnpm --filter @cyberbrain/api run types` quando possibile
 * e, se il risultato coincide, rimuovere questo file manuale a favore di quello
 * generato.
 */
export interface Env {
  DB: D1Database;
  DOCS: R2Bucket;
  INGEST_Q: Queue;
  /**
   * Solo nell'ambiente `dev` di `wrangler.jsonc` (Task 4, search-design.md
   * §5.1): principale fittizio per la demo locale finché l'autenticazione
   * vera non esiste (Task 9). Assente in staging/prod per costruzione
   * ⇒ `withPrincipal` risponde 401 fail-closed, non un bypass accidentale.
   */
  DEV_OWNER_ID?: string;
  /**
   * Binding Workers AI (Task 5). Opzionale: assente di default in questo
   * repository (non dichiarato in `wrangler.jsonc`, nessuna connessione
   * remota aperta da questa task). Anche se presente, il provider resta
   * disabilitato finché `AI_ENABLE_WORKERS_AI` non è esplicitamente "true"
   * (costo zero di default, llm-agent-engineering skill, regola 1/3).
   */
  AI?: Ai;
  /** Abilitazione esplicita del provider Workers AI. Mai di default. */
  AI_ENABLE_WORKERS_AI?: string;
  /** Abilitazione esplicita del provider Ollama locale. Mai di default. */
  AI_ENABLE_OLLAMA?: string;
  /** Endpoint Ollama (es. "http://localhost:11434"), richiesto solo se Ollama è abilitato. */
  OLLAMA_BASE_URL?: string;
  /** Nome modello Ollama; default applicativo se assente (vedi src/ai/providers/ollama.ts). */
  OLLAMA_MODEL?: string;
}
