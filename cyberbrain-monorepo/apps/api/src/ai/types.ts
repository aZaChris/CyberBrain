/**
 * Interfaccia normalizzata dei provider AI (Task 5, criterio 1).
 *
 * Regole vincolanti (llm-agent-engineering skill, "Regole non negoziabili"):
 * - costo zero di default: ogni provider è `isEnabled() === false` finché
 *   non è abilitato esplicitamente via env (nessun default "true" in codice);
 * - nessun fallback silenzioso: il router (`../router.ts`) riporta ogni
 *   tentativo, anche quello saltato perché disabilitato;
 * - nessuna logica di business negli adapter (regola 1 di
 *   `provider-abstraction.md`): un adapter traduce richiesta/risposta e
 *   classifica l'errore, non decide se chiamare un altro provider.
 */

export type AiCapability = "chat";

export type ProviderId = "workers-ai" | "ollama";

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  route: string;
  messages: AiMessage[];
  /** Sempre impostato: il tetto è parte della richiesta (provider-abstraction.md). */
  maxOutputTokens: number;
  temperature?: number;
  requestId: string;
}

export interface ChatUsage {
  /** Token riportati dal provider; `null` = sconosciuti, mai una stima spacciata per misura. */
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface ChatResult {
  text: string;
  usage: ChatUsage;
  finish: "stop" | "length" | "error";
  provider: ProviderId;
  model: string;
}

/**
 * Classificazione degli errori (provider-abstraction.md, regola 2), ridotta
 * alle categorie rilevanti per la sola capability `chat` usata in questa
 * task.
 */
export type AiErrorKind =
  | "disabled"
  | "unavailable"
  | "unsupported_capability"
  | "quota_exhausted"
  | "bad_request"
  | "timeout";

export class AiError extends Error {
  readonly kind: AiErrorKind;
  readonly provider: ProviderId;

  constructor(kind: AiErrorKind, provider: ProviderId, message: string) {
    super(message);
    this.name = "AiError";
    this.kind = kind;
    this.provider = provider;
  }
}

export interface AiProvider {
  readonly id: ProviderId;
  readonly capabilities: ReadonlySet<AiCapability>;
  /** Gate di configurazione, nessuna chiamata di rete: deve restare sincrono e puro. */
  isEnabled(): boolean;
  chat(req: ChatRequest): Promise<ChatResult>;
}
