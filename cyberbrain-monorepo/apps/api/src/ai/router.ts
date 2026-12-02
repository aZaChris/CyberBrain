/**
 * Routing esplicito (Task 5, criterio 1) — logica pura sopra gli adapter,
 * nessuna chiamata diretta a un provider dall'applicazione (regola 6 della
 * skill llm-agent-engineering: "l'applicazione chiede una route").
 *
 * Nessun fallback silenzioso (regola 2): ogni candidato tentato — incluso
 * quello saltato perché disabilitato — compare in `attempted`; un fallback
 * avvenuto compare in `fallbackFrom`. Il chiamante decide se e come mostrare
 * la degradazione (vedi `routes/assistant.ts`).
 */

import type { Env } from "../types";
import type { AiProvider, ChatRequest, ChatResult, ProviderId } from "./types";
import { AiError } from "./types";
import { WorkersAiProvider } from "./providers/workers-ai";
import { OllamaProvider } from "./providers/ollama";

export type AiRouteName = "rag.answer";

interface RouteConfig {
  requires: "chat";
  /** Ordine esplicito di preferenza e fallback: locale prima (nessuna quota/costo), Workers AI dopo e solo se abilitato esplicitamente. */
  candidates: ProviderId[];
}

const ROUTES: Record<AiRouteName, RouteConfig> = {
  "rag.answer": { requires: "chat", candidates: ["ollama", "workers-ai"] },
};

export interface RouteAttempt {
  provider: ProviderId;
  outcome: "ok" | "skipped_disabled" | "error";
  reason?: string;
}

export interface RouteOutcome {
  result: ChatResult | null;
  attempted: RouteAttempt[];
  /** Presente solo se un candidato precedente è stato provato e ha fallito prima di questo. */
  fallbackFrom?: ProviderId;
}

function buildProvider(id: ProviderId, env: Env): AiProvider {
  return id === "ollama" ? new OllamaProvider(env) : new WorkersAiProvider(env);
}

export async function routeChat(
  routeName: AiRouteName,
  env: Env,
  req: Omit<ChatRequest, "route">,
): Promise<RouteOutcome> {
  const route = ROUTES[routeName];
  const attempted: RouteAttempt[] = [];
  let fallbackFrom: ProviderId | undefined;

  for (const candidateId of route.candidates) {
    const provider = buildProvider(candidateId, env);

    if (!provider.capabilities.has(route.requires)) {
      attempted.push({ provider: candidateId, outcome: "skipped_disabled", reason: "unsupported_capability" });
      continue;
    }
    if (!provider.isEnabled()) {
      attempted.push({ provider: candidateId, outcome: "skipped_disabled", reason: "disabled" });
      continue;
    }

    try {
      const result = await provider.chat({ ...req, route: routeName });
      attempted.push({ provider: candidateId, outcome: "ok" });
      return { result, attempted, fallbackFrom };
    } catch (err) {
      const reason = err instanceof AiError ? err.kind : "unavailable";
      attempted.push({ provider: candidateId, outcome: "error", reason });
      // Il prossimo candidato tentato (se esiste) è un fallback esplicito
      // da questo, non un ripiego silenzioso: viene riportato al chiamante.
      fallbackFrom = candidateId;
    }
  }

  return { result: null, attempted, fallbackFrom };
}
