import { Hono } from "hono";
import { z } from "zod";
import { desc } from "drizzle-orm";
import { getDb } from "../db/client";
import { healthchecks } from "../db/schema";
import type { Env } from "../types";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export const health = new Hono<{ Bindings: Env }>();

/**
 * Healthcheck end-to-end: valida input, scrive e legge da D1 tramite Drizzle.
 * Principio 2 della Constitution (no fallback silenzioso): se D1 non risponde
 * non si finge "ok" — si risponde 503 con stato esplicito e si logga un
 * evento di errore strutturato che un alert (es. su wrangler tail / Workers
 * Logs) può intercettare prima di una degradazione totale del servizio.
 */
health.get("/", async (c) => {
  const parsed = querySchema.safeParse({
    limit: c.req.query("limit") ?? undefined,
  });
  if (!parsed.success) {
    return c.json(
      { error: "invalid_query", details: parsed.error.flatten() },
      400,
    );
  }
  const { limit } = parsed.data;

  const db = getDb(c.env);
  const now = new Date();

  try {
    await db.insert(healthchecks).values({ checkedAt: now, note: "healthcheck" });
    const rows = await db
      .select()
      .from(healthchecks)
      .orderBy(desc(healthchecks.checkedAt))
      .limit(limit);

    return c.json({ status: "ok", db: "reachable", recent: rows });
  } catch (err) {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "healthcheck_db_failed",
        error: String(err),
      }),
    );
    return c.json({ status: "degraded", db: "unreachable" }, 503);
  }
});
