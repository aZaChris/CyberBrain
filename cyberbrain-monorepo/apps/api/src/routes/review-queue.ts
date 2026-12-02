import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import type { Env } from "../types";
import { withPrincipal } from "./search";
import {
  decideReviewItem,
  findReviewTarget,
  listReviewQueue,
  type ReviewQueueItem,
} from "../db/review-queue";

/**
 * Review queue (Task 6, fase 1): unico punto di scrittura di `review_status`
 * / `reviewed_by` / `reviewed_at` su `derived_items`/`concepts`/`edges`
 * (principio 7 della Constitution — nessun percorso che coinvolge un modello
 * o il consumer di ingestione importa `decideReviewItem`). Nessuna UI:
 * endpoint pensati per essere chiamati da un operatore autenticato o da uno
 * script interno.
 *
 * `reviewedBy`: in questo MVP non esiste ancora un sistema di autenticazione
 * utente (Task 9, non ancora costruita): l'unico principale disponibile è
 * `ownerId` da `withPrincipal`/`DEV_OWNER_ID`. Finché non esiste un attore
 * distinto dal proprietario dei dati, `reviewedBy = ownerId` — decisione
 * dichiarata qui, non un'assunzione nascosta, da rivedere quando esisterà
 * un principale reale separato dall'owner.
 */

type ReviewQueueVariables = { ownerId: string };

export const reviewQueue = new Hono<{ Bindings: Env; Variables: ReviewQueueVariables }>();

const idParamSchema = z.object({ id: z.string().min(1) });

// Corpo opzionale, nessun campo oggi necessario oltre l'id in path; `strict()`
// per rifiutare campi inattesi (coerente con il resto del repository) invece
// di ignorarli silenziosamente.
const decisionBodySchema = z.object({}).strict();

export const reviewQueueItemSchema = z.object({
  kind: z.enum(["derived_item", "concept", "edge"]),
  id: z.string(),
  origin: z.string(),
  reviewStatus: z.literal("unverified"),
  createdAt: z.string(),
  createdBy: z.string().nullable(),
  model: z.string().nullable(),
  summary: z.string(),
  evidence: z.array(
    z.object({
      chunkId: z.string(),
      sourceId: z.string(),
      sourceTitle: z.string(),
      versionId: z.string(),
      versionNo: z.number().int(),
      quote: z.string().nullable(),
      provenance: z.object({
        origin: z.enum(["source_original", "user_note"]),
        reviewStatus: z.enum(["unverified", "approved"]),
        sourceTrust: z.enum(["untrusted", "reviewed", "trusted"]),
        label: z.enum([
          "contenuto_originale",
          "nota_utente",
          "conoscenza_approvata",
          "suggerimento_non_verificato",
        ]),
      }),
    }),
  ),
});

export const reviewQueueListResponseSchema = z.object({
  items: z.array(reviewQueueItemSchema),
});

reviewQueue.get("/", withPrincipal, async (c) => {
  const ownerId = c.get("ownerId");
  try {
    const items: ReviewQueueItem[] = await listReviewQueue(c.env.DB, ownerId);
    return c.json({ items }, 200);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "review_queue_list_failed", error: String(err) }));
    return c.json({ status: "degraded", db: "unreachable" }, 503);
  }
});

async function handleDecision(
  c: Context<{ Bindings: Env; Variables: ReviewQueueVariables }>,
  decision: "approved" | "rejected",
) {
  const paramParsed = idParamSchema.safeParse(c.req.param());
  if (!paramParsed.success) {
    return c.json({ error: "invalid_id" }, 400);
  }
  const bodyRaw = await c.req.json().catch(() => ({}));
  const bodyParsed = decisionBodySchema.safeParse(bodyRaw ?? {});
  if (!bodyParsed.success) {
    return c.json({ error: "invalid_body", details: bodyParsed.error.flatten() }, 400);
  }

  const ownerId = c.get("ownerId");
  const { id } = paramParsed.data;

  try {
    const target = await findReviewTarget(c.env.DB, { id, ownerId });
    if (!target) {
      // Id inesistente o di un altro owner: stessa risposta, nessuna fuga
      // di informazione sull'esistenza altrui (I7).
      return c.json({ error: "not_found" }, 404);
    }
    if (target.reviewStatus !== "unverified") {
      // Già deciso: non è un 404 (l'elemento esiste ed è dell'owner), ma non
      // è più in coda. Nessuna riscrittura di una decisione presa (I6).
      return c.json({ error: "already_decided", reviewStatus: target.reviewStatus }, 409);
    }

    const result = await decideReviewItem(c.env.DB, {
      kind: target.kind,
      id,
      ownerId,
      reviewedBy: ownerId,
      decision,
    });
    if (result.outcome === "already_decided") {
      // Race: deciso da un'altra richiesta tra il find e l'update.
      return c.json({ error: "already_decided" }, 409);
    }

    return c.json({ id, kind: target.kind, reviewStatus: decision }, 200);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "review_queue_decide_failed", error: String(err) }));
    return c.json({ status: "degraded", db: "unreachable" }, 503);
  }
}

reviewQueue.post("/:id/approve", withPrincipal, (c) => handleDecision(c, "approved"));
reviewQueue.post("/:id/reject", withPrincipal, (c) => handleDecision(c, "rejected"));
