/**
 * Scrittura best-effort su `ops_events` (append-only, Constitution principio
 * 2). Estratta da `routes/search.ts` in Task 5 perché il nuovo endpoint RAG
 * deve registrare lo stesso evento `citation_incomplete` con la stessa
 * garanzia: mai testo del documento (principio 8), e un fallimento di
 * scrittura non deve mai far fallire la richiesta che lo ha generato (S10).
 */

import type { getDb } from "./client";
import { opsEvents } from "./schema";

export async function recordOpsEvent(
  db: ReturnType<typeof getDb>,
  params: { code: string; subject: string; level?: "info" | "warning" | "alert" | "error" },
): Promise<void> {
  try {
    await db.insert(opsEvents).values({
      id: crypto.randomUUID(),
      ts: new Date().toISOString(),
      level: params.level ?? "error",
      code: params.code,
      ownerId: null,
      subject: params.subject,
      detail: null, // mai testo del documento (principio 8)
    });
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", msg: "ops_event_write_failed", error: String(err) }),
    );
  }
}
