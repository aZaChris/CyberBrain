/**
 * Adapter Workers AI (Task 5, criterio 2). **Disabilitato di default**: non
 * basta che `env.AI` sia legato nel Worker, serve anche
 * `AI_ENABLE_WORKERS_AI === "true"` (nessun provider potenzialmente
 * fatturabile abilitato senza azione esplicita — vincolo non negoziabile
 * della task e regola 1/3 della skill llm-agent-engineering).
 *
 * Firma di `env.AI.run` NON verificata con un test di fumo reale in questa
 * sessione (nessuna chiamata di rete consentita dal perimetro della task):
 * il modello `MODEL_ID` e il formato dell'output sono un'ipotesi dalla
 * documentazione generale di Workers AI, non un fatto osservato. Da
 * confermare con `capability_evidence: smoke_test:<data>` prima di abilitare
 * davvero il provider in un ambiente reale (vedi report di consegna).
 */

import type { Env } from "../../types";
import type { AiProvider, ChatRequest, ChatResult } from "../types";
import { AiError } from "../types";

// Non verificato con smoke test in questa sessione — vedi commento sopra.
export const WORKERS_AI_MODEL_ID = "@cf/meta/llama-3.1-8b-instruct";

interface WorkersAiChatOutput {
  response?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class WorkersAiProvider implements AiProvider {
  readonly id = "workers-ai" as const;
  readonly capabilities: ReadonlySet<"chat"> = new Set(["chat"]);

  constructor(private readonly env: Env) {}

  isEnabled(): boolean {
    return this.env.AI_ENABLE_WORKERS_AI === "true" && Boolean(this.env.AI);
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (!this.isEnabled() || !this.env.AI) {
      throw new AiError(
        "disabled",
        this.id,
        "workers-ai disabilitato di default: richiede AI_ENABLE_WORKERS_AI=\"true\" e il binding AI",
      );
    }
    let out: unknown;
    try {
      out = await this.env.AI.run(WORKERS_AI_MODEL_ID as never, {
        messages: req.messages,
        max_tokens: req.maxOutputTokens,
        temperature: req.temperature,
      } as never);
    } catch (err) {
      // Nessun codice d'errore di quota Workers AI verificato in questa
      // sessione (punto aperto della skill): ogni eccezione reale diventa
      // "unavailable", mai un successo inventato.
      throw new AiError("unavailable", this.id, `chiamata Workers AI fallita: ${String(err)}`);
    }
    const result = out as WorkersAiChatOutput;
    if (typeof result?.response !== "string") {
      throw new AiError("bad_request", this.id, "risposta Workers AI senza campo 'response' testuale");
    }
    return {
      text: result.response,
      usage: {
        inputTokens: typeof result.usage?.prompt_tokens === "number" ? result.usage.prompt_tokens : null,
        outputTokens: typeof result.usage?.completion_tokens === "number" ? result.usage.completion_tokens : null,
      },
      finish: "stop",
      provider: this.id,
      model: WORKERS_AI_MODEL_ID,
    };
  }
}
