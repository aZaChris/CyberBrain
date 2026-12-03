import type { Citation, Provenance, ProvenanceLabel } from "./api/types";
import { learningReviewStatusValues } from "./api/types.ts";

/**
 * Collegamento citazione -> pagina fonte (Task 8, step 3).
 *
 * Limite di contratto dichiarato (vedi anche CitationBlock.tsx e
 * SourcePage.tsx): nessuna rotta pubblica del Backend permette di leggere
 * fonte/versione/chunk per id (`routes/sources.ts` espone solo `POST /`,
 * nessun `GET /api/sources/:id` né `GET .../chunks/:id`; `chunks.text`
 * esiste nello schema D1 ma non è mai restituito da alcuna risposta HTTP
 * pubblica). L'oggetto `Citation` che arriva già nelle risposte esistenti
 * (`/items`, `/quiz`, `/review-due`, `/paths/:id`) è quindi la SOLA fonte di
 * dati reali disponibile per questa fase: lo trasportiamo nell'URL (hash +
 * query, nessuna chiamata di rete aggiuntiva, nessun POST) così la pagina
 * fonte rende i campi già presenti nel contratto, senza inventare un
 * endpoint né il testo verbatim del chunk (che nessuna rotta espone).
 *
 * Non è un sostituto di un vero endpoint `GET` futuro: se il Backend
 * aggiungerà una rotta di lettura per chunk, questo modulo va aggiornato per
 * chiamarla invece di affidarsi al solo URL.
 */

const QUERY_PARAM = "c";

/** Costruisce l'href `#/fonte/...` da una citazione già ricevuta dal Backend. */
export function buildCitationHref(citation: Citation): string {
  const encoded = encodeURIComponent(JSON.stringify(citation));
  return `#/fonte/${encodeURIComponent(citation.chunkId)}?${QUERY_PARAM}=${encoded}`;
}

/** Estrae la parte di query (dopo il primo `?`) da un hash tipo `#/fonte/x?c=...`. */
export function extractHashQuery(hash: string): string {
  const qIndex = hash.indexOf("?");
  return qIndex === -1 ? "" : hash.slice(qIndex + 1);
}

/** Estrae il segmento `chunkId` di path da un hash tipo `#/fonte/<chunkId>?c=...`. */
export function extractRequestedChunkId(hash: string): string | null {
  const withoutHash = hash.replace(/^#\/?/, "");
  const beforeQuery = withoutHash.split("?")[0] ?? "";
  const segments = beforeQuery.split("/").filter(Boolean);
  // segments[0] === "fonte"; segments[1] è il chunkId.
  const raw = segments[1];
  return raw ? decodeURIComponent(raw) : null;
}

const PROVENANCE_LABELS: readonly ProvenanceLabel[] = [
  "contenuto_originale",
  "nota_utente",
  "conoscenza_approvata",
  "suggerimento_non_verificato",
];

function isProvenance(value: unknown): value is Provenance {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.origin === "source_original" || v.origin === "user_note") &&
    // Dominio reale (QA 2026-12-03, difetto A): il Backend restituisce anche
    // "rejected" per chunk citati da item generati prima del rifiuto. Un
    // valore fuori da questo dominio resta invece un dato davvero malformato.
    typeof v.reviewStatus === "string" &&
    (learningReviewStatusValues as readonly string[]).includes(v.reviewStatus) &&
    (v.sourceTrust === "untrusted" || v.sourceTrust === "reviewed" || v.sourceTrust === "trusted") &&
    typeof v.label === "string" &&
    PROVENANCE_LABELS.includes(v.label as ProvenanceLabel)
  );
}

/**
 * Guardia a runtime sul contratto `Citation` (stesso set di campi di
 * `lib/api/types.ts`): un valore che arriva dall'URL non è attendibile
 * (può essere stato modificato, troncato o condiviso da un'altra versione
 * del contratto) e non va mai assunto valido solo perché `JSON.parse` è
 * riuscito.
 */
export function isCitation(value: unknown): value is Citation {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.chunkId === "string" &&
    v.chunkId.length > 0 &&
    typeof v.sourceId === "string" &&
    v.sourceId.length > 0 &&
    typeof v.sourceTitle === "string" &&
    typeof v.versionId === "string" &&
    typeof v.versionNo === "number" &&
    typeof v.charStart === "number" &&
    typeof v.charEnd === "number" &&
    (v.headingPath === null || typeof v.headingPath === "string") &&
    typeof v.textHash === "string" &&
    isProvenance(v.provenance)
  );
}

export type ParsedCitationLink =
  | { status: "ok"; citation: Citation }
  | { status: "missing" }
  | { status: "invalid" }
  | { status: "mismatch"; requestedChunkId: string; citation: Citation };

/**
 * Funzione pura (nessun accesso a `window`): riceve l'hash corrente e decide
 * cosa deve mostrare la pagina fonte. Separata da `SourcePage.tsx` per
 * essere testabile senza DOM/jsdom (non presente in questo pacchetto: nessuna
 * nuova dipendenza introdotta per i test, vedi report).
 */
export function parseCitationLink(hash: string): ParsedCitationLink {
  const requestedChunkId = extractRequestedChunkId(hash);
  const query = extractHashQuery(hash);
  const params = new URLSearchParams(query);
  const raw = params.get(QUERY_PARAM);
  if (!raw) return { status: "missing" };

  let parsed: unknown;
  try {
    // `URLSearchParams.get` ha già fatto l'unica decodifica percent-encoding
    // prevista per un valore di query string. Applicare di nuovo
    // `decodeURIComponent` qui è una doppia decodifica: un titolo con "%"
    // (es. "Sconto 50% test", codificato da `encodeURIComponent` come
    // "Sconto%2050%25%20test") torna da `.get()` già come "Sconto 50% test",
    // e un secondo decode interpreta quel "%" residuo come inizio di una
    // sequenza percent-encoded non valida, facendo fallire `decodeURIComponent`
    // (QA 2026-12-03, difetto D). Il JSON è già testo decodificato: va solo
    // fatto il parse.
    parsed = JSON.parse(raw);
  } catch {
    return { status: "invalid" };
  }

  if (!isCitation(parsed)) return { status: "invalid" };

  if (requestedChunkId && requestedChunkId !== parsed.chunkId) {
    return { status: "mismatch", requestedChunkId, citation: parsed };
  }

  return { status: "ok", citation: parsed };
}
