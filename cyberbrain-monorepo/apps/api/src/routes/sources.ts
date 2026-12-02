import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../types";
import { withPrincipal } from "./search";
import { createSource, buildIngestMessage } from "../db/sources";

/**
 * Import delle fonti (Task 6, fase 2): `POST /api/sources` registra una
 * fonte+versione e accoda un messaggio di `extract` su `INGEST_Q`. Nessun
 * consumer, nessuna estrazione/chunk/concetti/agente/chiamata AI in questo
 * file (fuori perimetro della fase, vedi dispatch).
 *
 * Input limitato a testo/Markdown/HTML fornito inline nel corpo JSON: nessun
 * `kind: 'url'` con fetch remoto in questa fase (il design §4.1 lo prevede
 * come input futuro, ma il dispatch esclude esplicitamente il fetch di URL
 * remoti qui — limite dichiarato, non un'omissione silenziosa).
 *
 * Contenuto trattato come non attendibile (principio 6): nessuna istruzione
 * nel testo del documento viene eseguita; il payload resta un valore
 * stringa passato a D1/Queue, mai interpretato come codice da questo file.
 */

type SourcesVariables = { ownerId: string };

export const sources = new Hono<{ Bindings: Env; Variables: SourcesVariables }>();

// Limite dichiarato in D5/§4.1 del design: testo UTF-8 <= 128 KB in MVP
// (d1_inline, nessun bucket R2 approvato). 128 * 1024 byte, non caratteri:
// il controllo esatto sui byte avviene dopo il parsing (vedi sotto), perché
// un carattere multi-byte (es. emoji, accenti) non rispetta 1 carattere = 1
// byte e Zod opera solo sulla lunghezza stringa.
const MAX_CONTENT_BYTES = 128 * 1024;
// Margine di sicurezza lato Zod (caratteri, non byte) prima del controllo
// byte esatto: evita di tenere in memoria payload enormi solo per scoprire
// dopo che sono troppo grandi.
const MAX_CONTENT_CHARS = MAX_CONTENT_BYTES; // 1 carattere >= 1 byte in UTF-8: limite superiore sicuro

const SUPPORTED_MIME_TYPES = ["text/plain", "text/markdown", "text/html"] as const;

export const createSourceRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    kind: z.enum(["file", "note"]),
    canonicalUri: z.string().trim().min(1).max(2048).optional(),
    mimeType: z.enum(SUPPORTED_MIME_TYPES),
    content: z.string().min(1).max(MAX_CONTENT_CHARS),
  })
  .strict();

export type CreateSourceRequest = z.infer<typeof createSourceRequestSchema>;

sources.post("/", withPrincipal, async (c) => {
  const body = await c.req.json().catch(() => undefined);
  const parsed = createSourceRequestSchema.safeParse(body);
  if (!parsed.success) {
    // Copre sia "mime non supportato" (enum Zod) sia input vuoto/malformato:
    // stesso contratto di errore del resto del repository (invalid_body).
    return c.json({ error: "invalid_body", details: parsed.error.flatten() }, 400);
  }
  const { title, kind, canonicalUri, mimeType, content } = parsed.data;

  const byteSize = new TextEncoder().encode(content).length;
  if (byteSize > MAX_CONTENT_BYTES) {
    return c.json({ error: "payload_too_large", maxBytes: MAX_CONTENT_BYTES }, 400);
  }

  const ownerId = c.get("ownerId");

  try {
    const result = await createSource(c.env.DB, {
      ownerId,
      title,
      kind,
      canonicalUri: canonicalUri ?? null,
      mimeType,
      content,
    });

    if (result.duplicate) {
      // Byte identici già presenti per questa fonte (I8): nessun lavoro,
      // nessun messaggio accodato (il design §4.1 lo impone esplicitamente).
      return c.json(
        { duplicate: true, sourceId: result.sourceId, versionId: result.versionId },
        200,
      );
    }

    // Accodamento come producer (§4.2): solo id, mai contenuto. Un
    // fallimento qui non deve far perdere i dati già persistiti (sono già in
    // D1), ma deve essere visibile: `queued: false` più log strutturato, non
    // un 500 generico che farebbe perdere la posizione (sourceId/versionId)
    // già creata.
    let queued = true;
    try {
      await c.env.INGEST_Q.send(buildIngestMessage(result.versionId));
    } catch (err) {
      queued = false;
      console.error(
        JSON.stringify({
          level: "error",
          msg: "ingest_enqueue_failed",
          sourceVersionId: result.versionId,
          error: String(err),
        }),
      );
    }

    return c.json(
      {
        sourceId: result.sourceId,
        versionId: result.versionId,
        status: result.status,
        queued,
      },
      201,
    );
  } catch (err) {
    console.error(JSON.stringify({ level: "error", msg: "source_create_failed", error: String(err) }));
    return c.json({ status: "degraded", db: "unreachable" }, 503);
  }
});
