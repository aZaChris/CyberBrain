import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../db/client";
import type { Env } from "../types";
import { retrieveCandidates } from "../search/retrieve";
import { evaluateSufficiency } from "../search/thresholds";
import {
  buildSearchResults,
  citationSchema,
  recordCitationIncomplete,
  withPrincipal,
  type BuiltSearchResult,
} from "./search";
import { routeChat, type RouteAttempt } from "../ai/router";
import { buildRagMessages, findUngroundedCitations } from "../ai/prompt";

/**
 * Endpoint RAG dell'Assistente AI (Task 5, criterio 3): riusa lo stesso
 * retriever di `routes/search.ts` (via `search/retrieve.ts`) per il pool di
 * chunk candidati, poi costruisce una risposta citata. Senza nessun
 * provider AI disponibile la risposta è esplicitamente degradata
 * (`status: "degraded_no_provider"`, `answer: null`): mai testo inventato
 * al posto di un modello assente (vincolo non negoziabile della task).
 *
 * Stesso principio fail-closed di `search.ts` (§5.1): unica fonte di
 * `ownerId` è `withPrincipal`/`DEV_OWNER_ID`.
 */

export const assistantRequestSchema = z
  .object({
    q: z.string().trim().min(2).max(512),
    filters: z
      .object({
        sourceIds: z.array(z.string().min(1)).max(20).optional(),
        reviewStatus: z.array(z.enum(["unverified", "approved"])).min(1).optional(),
        minTrustLevel: z.enum(["untrusted", "reviewed", "trusted"]).optional(),
      })
      .strict()
      .default({}),
    // Numero massimo di chunk inviati come contesto al modello: tetto di
    // token/costo (regola 9 della skill llm-agent-engineering), separato dal
    // numero di citazioni mostrate (quelle sono tutte quelle usate).
    maxContextChunks: z.number().int().min(1).max(10).default(5),
  })
  .strict();

export type AssistantRequest = z.infer<typeof assistantRequestSchema>;

const aiDegradationReasonSchema = z.enum([
  "disabled",
  "unavailable",
  "unsupported_capability",
  "quota_exhausted",
  "bad_request",
  "timeout",
  "no_candidates", // nessun provider configurato nella route (caso teorico, route vuota)
]);

export const assistantResponseSchema = z.object({
  queryId: z.string(),
  status: z.enum(["ok", "insufficient_sources", "degraded_no_provider"]),
  answer: z.string().nullable(),
  citations: z.array(citationSchema),
  retrieval: z.object({
    mode: z.enum(["fts", "hybrid", "hybrid_degraded"]),
    fused: z.number().int(),
  }),
  sufficiency: z.object({
    verdict: z.enum(["sufficient", "weak", "insufficient"]),
    reasons: z.array(z.enum(["no_candidates", "low_score", "low_term_coverage", "only_unverified"])),
  }),
  ai: z.object({
    provider: z.string().nullable(),
    model: z.string().nullable(),
    attempted: z.array(
      z.object({
        provider: z.string(),
        outcome: z.enum(["ok", "skipped_disabled", "error"]),
        reason: z.string().optional(),
      }),
    ),
    fallbackFrom: z.string().optional(),
    degraded: z
      .object({ component: z.literal("llm"), reason: aiDegradationReasonSchema })
      .nullable(),
  }),
  warnings: z.array(z.string()),
});

export type AssistantResponse = z.infer<typeof assistantResponseSchema>;

type AssistantVariables = { ownerId: string };

export const assistant = new Hono<{ Bindings: Env; Variables: AssistantVariables }>();

// Tetto di output: contiene il costo per chiamata (regola 9, nessun limite
// implicito lasciato al provider).
const MAX_OUTPUT_TOKENS = 500;

function toAttemptedPublic(attempted: RouteAttempt[]) {
  return attempted.map((a) => ({ provider: a.provider, outcome: a.outcome, reason: a.reason }));
}

assistant.post("/", withPrincipal, async (c) => {
  const body = await c.req.json().catch(() => undefined);
  const parsed = assistantRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_query", details: parsed.error.flatten() }, 400);
  }
  const { q, filters, maxContextChunks } = parsed.data;

  const ownerId = c.get("ownerId");
  const d1 = c.env.DB;
  const warnings: string[] = [];
  const queryId = crypto.randomUUID();

  try {
    // Stesso pool del motore di ricerca (criterio 3): nessuna logica di
    // retrieval duplicata.
    const retrieved = await retrieveCandidates(d1, { q, ownerId, filters });
    if (retrieved.queryTruncated) warnings.push("query_truncated");
    if (retrieved.queryUnusable) {
      return c.json({ error: "query_unusable" }, 400);
    }

    const { results: built, warnings: builtWarnings } = await buildSearchResults({
      dedupedFused: retrieved.dedupedFused,
      rowsById: retrieved.rowsById,
      identRowsById: retrieved.identRowsById,
      ftsRowsById: retrieved.ftsRowsById,
      terms: retrieved.terms,
      coverageTermList: retrieved.coverageTermList,
      onCitationIncomplete: (chunkId) => recordCitationIncomplete(getDb(c.env), chunkId),
    });
    warnings.push(...builtWarnings);

    const topResult = built[0];
    const sufficiency = evaluateSufficiency({
      candidateCount: built.length,
      topFtsScore: topResult?.scores.fts?.score ?? null,
      topTermCoverage: topResult?.scores.fts?.termCoverage ?? null,
      hasIdentifierMatch: built.some((r) => r.matchedBy.includes("identifier")),
      allUnverified: built.length > 0 && built.every((r) => r.citation.provenance.reviewStatus === "unverified"),
    });

    // Nessuna chiamata AI se le fonti sono insufficienti (criterio 3: niente
    // risposta generata senza evidenza; risparmia anche la chiamata — costo
    // zero, regola 1 della skill).
    if (sufficiency.verdict === "insufficient") {
      const response: AssistantResponse = {
        queryId,
        status: "insufficient_sources",
        answer: null,
        citations: [],
        retrieval: { mode: retrieved.retrievalMode, fused: retrieved.dedupedFused.length },
        sufficiency: { verdict: sufficiency.verdict, reasons: sufficiency.reasons },
        ai: { provider: null, model: null, attempted: [], degraded: null },
        warnings: Array.from(new Set(warnings)),
      };
      return c.json(response, 200);
    }

    const contextResults: BuiltSearchResult[] = built.slice(0, maxContextChunks);
    const contextChunks = contextResults.map((r) => ({
      chunkId: r.chunkId,
      // Testo integrale del chunk, non lo snippet troncato: il modello
      // ragiona sul contenuto completo recuperato, coerente con §8 di
      // search-design.md che usa lo stesso campo per la copertura termini.
      text: retrieved.rowsById.get(r.chunkId)?.fullText ?? "",
    }));
    const citations = contextResults.map((r) => r.citation);

    const outcome = await routeChat("rag.answer", c.env, {
      messages: buildRagMessages(q, contextChunks),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      requestId: queryId,
    });

    // Telemetria best-effort (S9/S10): solo numeri/esiti, mai il testo del
    // prompt o della risposta (nessun segreto/documento nei log).
    console.info(
      JSON.stringify({
        level: "info",
        msg: "assistant_ai_attempt",
        queryId,
        attempted: outcome.attempted.map((a) => ({ provider: a.provider, outcome: a.outcome, reason: a.reason })),
      }),
    );

    if (!outcome.result) {
      const lastAttempt = outcome.attempted[outcome.attempted.length - 1];
      const rawReason = lastAttempt?.reason ?? "disabled";
      const reasonParsed = aiDegradationReasonSchema.safeParse(rawReason);
      // Una classe d'errore dell'adapter non prevista nell'enum pubblico
      // diventa "unavailable" invece di far fallire la risposta (S10): il
      // dettaglio originale resta comunque nel log di attempted sopra.
      const reason = reasonParsed.success ? reasonParsed.data : "unavailable";
      warnings.push("ai_degraded");
      const response: AssistantResponse = {
        queryId,
        status: "degraded_no_provider",
        answer: null, // niente risposta inventata senza provider disponibile
        citations,
        retrieval: { mode: retrieved.retrievalMode, fused: retrieved.dedupedFused.length },
        sufficiency: { verdict: sufficiency.verdict, reasons: sufficiency.reasons },
        ai: {
          provider: null,
          model: null,
          attempted: toAttemptedPublic(outcome.attempted),
          fallbackFrom: outcome.fallbackFrom,
          degraded: { component: "llm", reason },
        },
        warnings: Array.from(new Set(warnings)),
      };
      return c.json(response, 200);
    }

    const ungrounded = findUngroundedCitations(
      outcome.result.text,
      contextChunks.map((ch) => ch.chunkId),
    );
    if (ungrounded.length > 0) warnings.push("ungrounded_citation");

    const response: AssistantResponse = {
      queryId,
      status: "ok",
      answer: outcome.result.text,
      citations,
      retrieval: { mode: retrieved.retrievalMode, fused: retrieved.dedupedFused.length },
      sufficiency: { verdict: sufficiency.verdict, reasons: sufficiency.reasons },
      ai: {
        provider: outcome.result.provider,
        model: outcome.result.model,
        attempted: toAttemptedPublic(outcome.attempted),
        fallbackFrom: outcome.fallbackFrom,
        degraded: null,
      },
      warnings: Array.from(new Set(warnings)),
    };
    return c.json(response, 200);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "assistant_failed", error: String(err) }));
    return c.json({ status: "degraded", db: "unreachable" }, 503);
  }
});
