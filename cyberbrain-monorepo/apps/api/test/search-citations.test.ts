import { describe, expect, it, vi } from "vitest";
import {
  buildSearchResults,
  toCitation,
  type BuildSearchResultsInput,
} from "../src/routes/search";
import type { CandidateRow, FtsCandidateRow } from "../src/search/fts";

/**
 * Test dedicati ai criteri di accettazione residui di Task 4
 * (search-design.md §6, R5, R6): citazione per chunk con posizione nel
 * documento, versione della fonte (document_id/version/hash) in ogni
 * citazione, ed etichetta di provenienza (D10, confermata in
 * `docs/knowledge-core-design.md`). Operano su `buildSearchResults`/
 * `toCitation` direttamente (funzioni pure a parte l'hook di side-effect):
 * nessun D1/Hono reale, coerente con gli altri test di `src/search/*`.
 */

function baseRow(overrides: Partial<CandidateRow> = {}): CandidateRow {
  return {
    chunkId: "sv1:0",
    sourceId: "src-1",
    sourceVersionId: "sv1",
    ordinal: 0,
    headingPath: "Capitolo 2 > Autenticazione",
    pageStart: 4,
    pageEnd: 4,
    charStart: 120,
    charEnd: 340,
    textHash: "a".repeat(64),
    origin: "source_original",
    reviewStatus: "unverified",
    sourceTitle: "Guida OAuth",
    sourceTrust: "trusted",
    versionNo: 2,
    acquiredAt: "2026-11-01T00:00:00.000Z",
    normalizedTextAvailable: true,
    fullText: "testo completo del chunk con la parola cercata dentro",
    ...overrides,
  };
}

function ftsRow(overrides: Partial<FtsCandidateRow> = {}): FtsCandidateRow {
  return {
    ...baseRow(),
    ftsScore: 3.2,
    snippetRaw: "testo \u0002cercata\u0003 nel documento",
    ...overrides,
  };
}

describe("toCitation — document_id, version/revision e hash in ogni citazione (R5)", () => {
  it("una riga completa produce una citazione con chunk_id, posizione e versione della fonte", () => {
    const row = baseRow();
    const citation = toCitation(row);
    expect(citation).not.toBeNull();
    // chunk_id + posizione nel documento
    expect(citation?.chunkId).toBe("sv1:0");
    expect(citation?.charStart).toBe(120);
    expect(citation?.charEnd).toBe(340);
    expect(citation?.headingPath).toBe("Capitolo 2 > Autenticazione");
    expect(citation?.pageStart).toBe(4);
    expect(citation?.pageEnd).toBe(4);
    // document_id + version/revision + hash/identificatore di versione
    expect(citation?.sourceId).toBe("src-1");
    expect(citation?.versionId).toBe("sv1");
    expect(citation?.versionNo).toBe(2);
    expect(citation?.textHash).toBe("a".repeat(64));
    expect(citation?.acquiredAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("origin/reviewStatus determinano l'etichetta D10 confermata (knowledge-core-design.md)", () => {
    const approved = toCitation(
      baseRow({ origin: "source_original", reviewStatus: "approved" }),
    );
    expect(approved?.provenance.label).toBe("conoscenza_approvata");

    const userNote = toCitation(
      baseRow({ origin: "user_note", reviewStatus: "approved" }),
    );
    expect(userNote?.provenance.label).toBe("nota_utente");
  });

  it("caso 'versione assente': un campo del contratto mancante scarta la citazione (completezza o niente)", () => {
    // source_versions orfana/non idratata correttamente => version_no non numerico.
    const row = baseRow({ versionNo: Number.NaN });
    expect(toCitation(row)).toBeNull();
  });

  it("caso 'versione assente': stringa acquiredAt mancante scarta la citazione", () => {
    const row = baseRow({ acquiredAt: undefined as unknown as string });
    expect(toCitation(row)).toBeNull();
  });
});

describe("buildSearchResults — scarto di un candidato con riga incompleta (R5)", () => {
  it("logga 'citation_incomplete' e invoca l'hook con il solo chunk_id, mai testo", async () => {
    const row = baseRow({ chunkId: "sv1:1", versionNo: Number.NaN });
    const rowsById = new Map<string, CandidateRow>([[row.chunkId, row]]);
    const onCitationIncomplete = vi.fn().mockResolvedValue(undefined);

    const input: BuildSearchResultsInput = {
      dedupedFused: [{ id: row.chunkId, rrfScore: 0.05, ranks: { fts: 1 } }],
      rowsById,
      identRowsById: new Map(),
      ftsRowsById: new Map([[row.chunkId, ftsRow({ chunkId: row.chunkId })]]),
      terms: ["cercata"],
      coverageTermList: ["cercata"],
      onCitationIncomplete,
    };

    const { results, warnings } = await buildSearchResults(input);

    expect(results).toHaveLength(0);
    expect(warnings).toEqual(["citation_incomplete"]);
    expect(onCitationIncomplete).toHaveBeenCalledTimes(1);
    expect(onCitationIncomplete).toHaveBeenCalledWith(row.chunkId);
  });
});

describe("buildSearchResults — caso 'chunk non trovato' (id non confermato da D1, §3)", () => {
  it("un id della fusione senza riga idratata viene scartato in silenzio, senza warning né hook", async () => {
    const onCitationIncomplete = vi.fn();
    const input: BuildSearchResultsInput = {
      // Simula un id proveniente dalla lista `vec` (fase 2) che D1 non ha
      // confermato in idratazione: non esiste in `rowsById`.
      dedupedFused: [{ id: "vec-only-id", rrfScore: 0.02, ranks: { vec: 1 } }],
      rowsById: new Map(),
      identRowsById: new Map(),
      ftsRowsById: new Map(),
      terms: [],
      coverageTermList: [],
      onCitationIncomplete,
    };

    const { results, warnings } = await buildSearchResults(input);

    expect(results).toHaveLength(0);
    expect(warnings).toHaveLength(0);
    expect(onCitationIncomplete).not.toHaveBeenCalled();
  });
});

describe("buildSearchResults — risultato completo (chunk + versione + provenienza)", () => {
  it("un candidato idratato produce un risultato con citazione completa e matchedBy coerente", async () => {
    const row = baseRow({ chunkId: "sv1:2" });
    const rowsById = new Map<string, CandidateRow>([[row.chunkId, row]]);
    const ident = { ...row, identScheme: "CVE", identValue: "CVE-2024-3094" };

    const input: BuildSearchResultsInput = {
      dedupedFused: [{ id: row.chunkId, rrfScore: 0.08, ranks: { ident: 1, fts: 1 } }],
      rowsById,
      identRowsById: new Map([[row.chunkId, ident]]),
      ftsRowsById: new Map([[row.chunkId, ftsRow({ chunkId: row.chunkId })]]),
      terms: ["cercata"],
      coverageTermList: ["cercata"],
      onCitationIncomplete: vi.fn(),
    };

    const { results, warnings } = await buildSearchResults(input);

    expect(warnings).toHaveLength(0);
    expect(results).toHaveLength(1);
    const result = results[0];
    expect(result.rank).toBe(1);
    expect(result.matchedBy).toContain("identifier");
    expect(result.matchedBy).toContain("fts_text");
    expect(result.citation.chunkId).toBe(row.chunkId);
    expect(result.citation.sourceId).toBe(row.sourceId);
    expect(result.citation.versionId).toBe(row.sourceVersionId);
    expect(result.citation.versionNo).toBe(row.versionNo);
    expect(result.citation.textHash).toBe(row.textHash);
    expect(result.scores.identifier).toEqual({ rank: 1, scheme: "CVE", value: "CVE-2024-3094" });
  });

  it("un match solo-identificatore non dichiara fts_text e non inventa evidenziazioni (R6/S7)", async () => {
    const row = baseRow({ chunkId: "sv1:3" });
    const rowsById = new Map<string, CandidateRow>([[row.chunkId, row]]);
    const ident = { ...row, identScheme: "CVE", identValue: "CVE-2024-3094" };

    const input: BuildSearchResultsInput = {
      dedupedFused: [{ id: row.chunkId, rrfScore: 0.03, ranks: { ident: 1 } }],
      rowsById,
      identRowsById: new Map([[row.chunkId, ident]]),
      ftsRowsById: new Map(), // nessun hit fts
      terms: ["cve"],
      coverageTermList: ["cve"],
      onCitationIncomplete: vi.fn(),
    };

    const { results } = await buildSearchResults(input);
    expect(results).toHaveLength(1);
    expect(results[0].matchedBy).toEqual(["identifier"]);
    expect(results[0].snippet.text).toBe("");
    expect(results[0].snippet.highlights).toEqual([]);
  });
});
