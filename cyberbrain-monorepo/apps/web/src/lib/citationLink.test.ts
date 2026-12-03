import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCitationHref,
  extractHashQuery,
  extractRequestedChunkId,
  isCitation,
  parseCitationLink,
} from "./citationLink.ts";
import type { Citation } from "./api/types.ts";

/**
 * Test unitari per `citationLink.ts` (Task 8, step 3).
 *
 * Eseguiti con il test runner nativo di Node (`node --test`, nessuna nuova
 * dipendenza: vitest/testing-library non sono installati in `apps/web` e il
 * vincolo del dispatch impone di non introdurne). Copertura: solo la logica
 * pura (encode/decode/validazione), non il rendering React — limite
 * dichiarato nel report di consegna, non una scelta silenziosa.
 */

const SAMPLE_CITATION: Citation = {
  chunkId: "ver-1:3",
  sourceId: "src-1",
  sourceTitle: "OWASP Testing Guide",
  versionId: "ver-1",
  versionNo: 2,
  charStart: 100,
  charEnd: 240,
  headingPath: "Capitolo 4 > Autenticazione",
  textHash: "abcdef1234567890",
  provenance: {
    origin: "source_original",
    reviewStatus: "approved",
    sourceTrust: "trusted",
    label: "contenuto_originale",
  },
};

test("buildCitationHref produce un hash #/fonte/<chunkId>?c=<citazione codificata>", () => {
  const href = buildCitationHref(SAMPLE_CITATION);
  assert.ok(href.startsWith(`#/fonte/${encodeURIComponent(SAMPLE_CITATION.chunkId)}?c=`));
  const roundTrip = parseCitationLink(href);
  assert.equal(roundTrip.status, "ok");
  if (roundTrip.status === "ok") {
    assert.deepEqual(roundTrip.citation, SAMPLE_CITATION);
  }
});

test("extractHashQuery ritorna la stringa vuota senza '?'", () => {
  assert.equal(extractHashQuery("#/fonte/abc"), "");
  assert.equal(extractHashQuery("#/fonte/abc?c=xyz"), "c=xyz");
});

test("extractRequestedChunkId legge il secondo segmento di path", () => {
  assert.equal(extractRequestedChunkId("#/fonte/ver-1%3A3?c=xyz"), "ver-1:3");
  assert.equal(extractRequestedChunkId("#/studio"), null);
});

test("isCitation rifiuta un valore con un campo obbligatorio mancante", () => {
  const { provenance, ...withoutProvenance } = SAMPLE_CITATION;
  void provenance;
  assert.equal(isCitation(withoutProvenance), false);
});

test("isCitation rifiuta una provenance con label fuori enum", () => {
  const malformed = { ...SAMPLE_CITATION, provenance: { ...SAMPLE_CITATION.provenance, label: "non_esistente" } };
  assert.equal(isCitation(malformed), false);
});

test("parseCitationLink: 'missing' quando il parametro c non c'è", () => {
  const result = parseCitationLink("#/fonte/ver-1:3");
  assert.deepEqual(result, { status: "missing" });
});

test("parseCitationLink: 'invalid' quando il JSON è malformato", () => {
  const result = parseCitationLink("#/fonte/ver-1:3?c=%7Bnon-json");
  assert.equal(result.status, "invalid");
});

test("parseCitationLink: 'invalid' quando il JSON è valido ma non è una Citation", () => {
  const href = `#/fonte/ver-1:3?c=${encodeURIComponent(JSON.stringify({ foo: "bar" }))}`;
  const result = parseCitationLink(href);
  assert.equal(result.status, "invalid");
});

test("parseCitationLink: 'mismatch' quando il chunkId di path differisce da quello nella citazione", () => {
  const href = buildCitationHref(SAMPLE_CITATION).replace(
    encodeURIComponent(SAMPLE_CITATION.chunkId),
    "altro-chunk",
  );
  const result = parseCitationLink(href);
  assert.equal(result.status, "mismatch");
  if (result.status === "mismatch") {
    assert.equal(result.requestedChunkId, "altro-chunk");
  }
});

test("parseCitationLink: 'ok' con headingPath nullo (campo opzionale)", () => {
  const citation: Citation = { ...SAMPLE_CITATION, headingPath: null };
  const result = parseCitationLink(buildCitationHref(citation));
  assert.equal(result.status, "ok");
});

// --- QA 2026-12-03, difetto A: reviewStatus "rejected" è un valore reale ---

test("isCitation accetta provenance.reviewStatus = 'rejected' (dominio reale del Backend)", () => {
  const rejected: Citation = {
    ...SAMPLE_CITATION,
    provenance: { ...SAMPLE_CITATION.provenance, reviewStatus: "rejected" },
  };
  assert.equal(isCitation(rejected), true);
});

test("parseCitationLink: 'ok' per un chunk con reviewStatus 'rejected', non un errore", () => {
  const rejected: Citation = {
    ...SAMPLE_CITATION,
    provenance: { ...SAMPLE_CITATION.provenance, reviewStatus: "rejected" },
  };
  const result = parseCitationLink(buildCitationHref(rejected));
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.equal(result.citation.provenance.reviewStatus, "rejected");
  }
});

test("isCitation rifiuta un reviewStatus fuori dal dominio reale del Backend", () => {
  const malformed = {
    ...SAMPLE_CITATION,
    provenance: { ...SAMPLE_CITATION.provenance, reviewStatus: "pending" },
  };
  assert.equal(isCitation(malformed), false);
});

// --- QA 2026-12-03, difetto D: doppia decodifica con titoli contenenti "%" ---

test("round-trip con '%' nel titolo della fonte (es. 'Sconto 50% test')", () => {
  const citation: Citation = { ...SAMPLE_CITATION, sourceTitle: "Sconto 50% test" };
  const result = parseCitationLink(buildCitationHref(citation));
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.equal(result.citation.sourceTitle, "Sconto 50% test");
  }
});

test("round-trip con '+', '&', '#', spazi e caratteri Unicode nel titolo", () => {
  const citation: Citation = { ...SAMPLE_CITATION, sourceTitle: "A+B & C#D café 日本語 50%" };
  const result = parseCitationLink(buildCitationHref(citation));
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.equal(result.citation.sourceTitle, "A+B & C#D café 日本語 50%");
  }
});

test("un link costruito a mano con '%' letterale (non percent-encoded) nel parametro c non va in doppia decodifica errata", () => {
  // Riproduce il caso di difetto D: un titolo con "%" già incluso nel JSON
  // del parametro di query, codificato una sola volta da `encodeURIComponent`
  // come farebbe `buildCitationHref`.
  const citation: Citation = { ...SAMPLE_CITATION, sourceTitle: "100%" };
  const json = JSON.stringify(citation);
  const href = `#/fonte/${encodeURIComponent(citation.chunkId)}?c=${encodeURIComponent(json)}`;
  const result = parseCitationLink(href);
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.equal(result.citation.sourceTitle, "100%");
  }
});
