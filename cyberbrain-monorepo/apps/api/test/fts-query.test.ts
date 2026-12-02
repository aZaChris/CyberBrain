import { describe, expect, it } from "vitest";
import {
  computeTermCoverage,
  coverageTerms,
  extractIdentifiers,
  toFtsQuery,
} from "../src/search/fts-query";

describe("toFtsQuery — sanificazione (invariante R4)", () => {
  it("quota ogni termine ed espande a prefisso i termini >= 4 caratteri", () => {
    const { matchExpr, terms, truncated } = toFtsQuery("backdoor in xz");
    expect(terms).toEqual(["backdoor", "in", "xz"]);
    expect(matchExpr).toBe('"backdoor"* "in" "xz"');
    expect(truncated).toBe(false);
  });

  it("rimuove i caratteri speciali di FTS5 prima della tokenizzazione", () => {
    // "ab"/"cd": due termini di 2 caratteri, sotto la soglia di espansione a
    // prefisso (>= 4), così il risultato atteso resta stabile e leggibile.
    const cases = ['ab"cd', "ab*cd", "ab:cd", "ab^cd", "ab(cd)", "ab-cd", "ab+cd", "ab,cd", "ab.cd"];
    for (const input of cases) {
      const { matchExpr } = toFtsQuery(input);
      expect(matchExpr).toBe('"ab" "cd"');
    }
  });

  it("non lascia passare le parole chiave come operatori non quotati (restano termini quotati inerti)", () => {
    const { matchExpr } = toFtsQuery("firewall AND NOT bypass NEAR OR");
    expect(matchExpr).not.toMatch(/(^|\s)(AND|OR|NOT|NEAR)(\s|$)/);
    expect(matchExpr).toContain('"and"');
    expect(matchExpr).toContain('"not"');
  });

  it("scarta i termini di 1 carattere", () => {
    const { terms } = toFtsQuery("a bb c ddd");
    expect(terms).toEqual(["bb", "ddd"]);
  });

  it("tronca oltre 12 termini e lo segnala", () => {
    const words = Array.from({ length: 15 }, (_, i) => `term${i}`);
    const { terms, truncated } = toFtsQuery(words.join(" "));
    expect(terms).toHaveLength(12);
    expect(truncated).toBe(true);
  });

  it("restituisce matchExpr null quando non resta nessun termine utile", () => {
    const { matchExpr, terms } = toFtsQuery("a : * - + , .");
    expect(matchExpr).toBeNull();
    expect(terms).toEqual([]);
  });

  it("una stringa di soli operatori produce nessun termine (query_unusable a monte)", () => {
    const { matchExpr } = toFtsQuery('" * : ^ ( ) - + , .');
    expect(matchExpr).toBeNull();
  });
});

describe("computeTermCoverage", () => {
  it("è insensibile a maiuscole e diacritici", () => {
    const coverage = computeTermCoverage(["vulnerabilita"], "Questa è una VULNERABILITÀ nota");
    expect(coverage).toBe(1);
  });

  it("ritorna null se non ci sono termini di copertura", () => {
    expect(computeTermCoverage([], "qualunque testo")).toBeNull();
  });

  it("calcola la frazione corretta su più termini", () => {
    const coverage = computeTermCoverage(["cve", "backdoor", "xz"], "il backdoor nel pacchetto xz");
    expect(coverage).toBeCloseTo(2 / 3);
  });
});

describe("coverageTerms", () => {
  it("scarta i termini sotto i 3 caratteri", () => {
    expect(coverageTerms(["in", "xz", "cve", "backdoor"])).toEqual(["cve", "backdoor"]);
  });
});

describe("extractIdentifiers", () => {
  const schemes = [
    { scheme: "CVE", pattern: "CVE-\\d{4}-\\d{4,7}" },
    { scheme: "CWE", pattern: "CWE-\\d{1,4}" },
  ];

  it("estrae e normalizza in maiuscolo", () => {
    const found = extractIdentifiers("vedi cve-2024-3094 e cwe-79", schemes);
    expect(found).toEqual([
      { scheme: "CVE", value: "CVE-2024-3094" },
      { scheme: "CWE", value: "CWE-79" },
    ]);
  });

  it("non supera il massimo di 3 identificatori per query", () => {
    const manySchemes = [
      { scheme: "CVE", pattern: "CVE-\\d{4}-\\d{4,7}" },
    ];
    const found = extractIdentifiers(
      "CVE-2024-0001 CVE-2024-0002 CVE-2024-0003 CVE-2024-0004",
      manySchemes,
    );
    expect(found).toHaveLength(3);
  });

  it("scarta un pattern di registro non valido senza bloccare l'estrazione (principio 3)", () => {
    const badSchemes = [
      { scheme: "BAD", pattern: "(unclosed" },
      { scheme: "CVE", pattern: "CVE-\\d{4}-\\d{4,7}" },
    ];
    const found = extractIdentifiers("CVE-2024-3094", badSchemes);
    expect(found).toEqual([{ scheme: "CVE", value: "CVE-2024-3094" }]);
  });

  it("deduplica lo stesso identificatore ripetuto nel testo", () => {
    const found = extractIdentifiers("CVE-2024-3094 ... CVE-2024-3094", schemes);
    expect(found).toEqual([{ scheme: "CVE", value: "CVE-2024-3094" }]);
  });
});
