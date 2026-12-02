import { describe, expect, it } from "vitest";
import { evaluateSufficiency } from "../src/search/thresholds";

describe("evaluateSufficiency (invariante R8)", () => {
  it("insufficient con zero candidati", () => {
    const result = evaluateSufficiency({
      candidateCount: 0,
      topFtsScore: null,
      topTermCoverage: null,
      hasIdentifierMatch: false,
      allUnverified: false,
    });
    expect(result.verdict).toBe("insufficient");
    expect(result.reasons).toEqual(["no_candidates"]);
  });

  it("insufficient quando score e coverage sono entrambi bassi e non c'è match da identificatore", () => {
    const result = evaluateSufficiency({
      candidateCount: 1,
      topFtsScore: 0.1,
      topTermCoverage: 0.1,
      hasIdentifierMatch: false,
      allUnverified: false,
    });
    expect(result.verdict).toBe("insufficient");
    expect(result.reasons).toEqual(["low_score", "low_term_coverage"]);
  });

  it("un match esatto da identificatore porta il verdetto almeno a weak, anche con score basso", () => {
    const result = evaluateSufficiency({
      candidateCount: 1,
      topFtsScore: 0.1,
      topTermCoverage: 0.1,
      hasIdentifierMatch: true,
      allUnverified: false,
    });
    expect(result.verdict).toBe("weak");
  });

  it("weak con una sola delle due condizioni basse", () => {
    const result = evaluateSufficiency({
      candidateCount: 1,
      topFtsScore: 5.0,
      topTermCoverage: 0.1,
      hasIdentifierMatch: false,
      allUnverified: false,
    });
    expect(result.verdict).toBe("weak");
    expect(result.reasons).toEqual(["low_term_coverage"]);
  });

  it("sufficient quando nessuna condizione è bassa e non tutti i risultati sono unverified", () => {
    const result = evaluateSufficiency({
      candidateCount: 1,
      topFtsScore: 5.0,
      topTermCoverage: 0.9,
      hasIdentifierMatch: false,
      allUnverified: false,
    });
    expect(result.verdict).toBe("sufficient");
    expect(result.reasons).toEqual([]);
  });

  it("weak se tutti i risultati sono unverified anche con punteggi buoni", () => {
    const result = evaluateSufficiency({
      candidateCount: 1,
      topFtsScore: 5.0,
      topTermCoverage: 0.9,
      hasIdentifierMatch: false,
      allUnverified: true,
    });
    expect(result.verdict).toBe("weak");
    expect(result.reasons).toEqual(["only_unverified"]);
  });

  it("espone sempre le soglie usate nella decisione", () => {
    const result = evaluateSufficiency({
      candidateCount: 1,
      topFtsScore: 5.0,
      topTermCoverage: 0.9,
      hasIdentifierMatch: false,
      allUnverified: false,
      minScore: 2.0,
      minTermCoverage: 0.3,
    });
    expect(result.thresholds).toEqual({ minScore: 2.0, minTermCoverage: 0.3 });
  });
});
