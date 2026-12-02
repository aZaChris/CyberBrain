/**
 * Adapter Ollama locale (Task 5, criterio 2). **Disabilitato di default**:
 * richiede sia `AI_ENABLE_OLLAMA === "true"` sia `OLLAMA_BASE_URL`
 * configurato. Nessuna chiamata di rete reale eseguita in questa sessione
 * (vincolo della task): il formato della risposta è quello dichiarato dalla
 * skill llm-agent-engineering (`references/code-templates.md`), non
 * verificato con uno smoke test reale — da fare prima di abilitare il
 * provider in un ambiente con un'istanza Ollama raggiungibile.
 *
 * `baseUrl` deve essere un endpoint autenticato se raggiunto da un Worker
 * remoto (non c'è autenticazione implementata qui: è responsabilità di chi
 * configura l'endpoint, vedi skill, "Azioni che richiedono conferma
 * esplicita dell'utente" — esporre un endpoint locale in rete).
 */

import type { Env } from "../../types";
import type { AiProvider, ChatRequest, ChatResult } from "../types";
import { AiError } from "../types";

// Non verificato con smoke test in questa sessione — vedi commento sopra.
export const OLLAMA_DEFAULT_MODEL = "qwen2.5:7b";
// Contesto predefinito di Ollama (routing-and-fallback.md §4): un modello
// locale diverso potrebbe richiedere un taglio del contesto diverso.
const NUM_CTX = 4096;

interface OllamaChatBody {
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
}

export class OllamaProvider implements AiProvider {
  readonly id = "ollama" as const;
  readonly capabilities: ReadonlySet<"chat"> = new Set(["chat"]);

  constructor(private readonly env: Env) {}

  isEnabled(): boolean {
    return this.env.AI_ENABLE_OLLAMA === "true" && Boolean(this.env.OLLAMA_BASE_URL);
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (!this.isEnabled() || !this.env.OLLAMA_BASE_URL) {
      throw new AiError(
        "disabled",
        this.id,
        "ollama disabilitato di default: richiede AI_ENABLE_OLLAMA=\"true\" e OLLAMA_BASE_URL",
      );
    }
    const baseUrl = this.env.OLLAMA_BASE_URL;
    const model = this.env.OLLAMA_MODEL ?? OLLAMA_DEFAULT_MODEL;

    let res: Response;
    try {
      res = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          messages: req.messages,
          stream: false, // Ollama di default fa streaming: va impostato esplicitamente a false
          options: {
            num_ctx: NUM_CTX,
            num_predict: req.maxOutputTokens,
            temperature: req.temperature ?? 0,
          },
        }),
      });
    } catch (err) {
      throw new AiError("unavailable", this.id, `ollama non raggiungibile: ${String(err)}`);
    }

    if (!res.ok) {
      const kind = res.status === 429 ? "quota_exhausted" : "unavailable";
      throw new AiError(kind, this.id, `ollama ha risposto ${res.status}`);
    }

    let body: OllamaChatBody;
    try {
      body = (await res.json()) as OllamaChatBody;
    } catch (err) {
      throw new AiError("bad_request", this.id, `risposta ollama non JSON: ${String(err)}`);
    }

    if (typeof body.message?.content !== "string") {
      throw new AiError("bad_request", this.id, "risposta ollama senza 'message.content' testuale");
    }

    return {
      text: body.message.content,
      usage: {
        inputTokens: typeof body.prompt_eval_count === "number" ? body.prompt_eval_count : null,
        outputTokens: typeof body.eval_count === "number" ? body.eval_count : null,
      },
      finish: "stop",
      provider: this.id,
      model,
    };
  }
}
