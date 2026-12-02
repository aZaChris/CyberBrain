/**
 * Soglie e verdetto di sufficienza (search-design.md §8, invariante R8).
 * Un solo punto di decisione: Task 5 (answer) non deve ricalcolare la soglia
 * con criteri diversi dai candidati del retrieval (S8).
 *
 * **I default non sono tarati** (A4 del design): dipendono dalla scala di
 * `bm25` sul corpus reale, che non esiste ancora. Vanno tarati con le query
 * `expect_insufficient` del golden set. Finché non accade, la risposta
 * dell'endpoint espone sempre `sufficiency.thresholds` con questi valori.
 */

export const DEFAULT_MIN_SCORE = 1.0;
export const DEFAULT_MIN_TERM_COVERAGE = 0.5;

export type SufficiencyReason =
  | "no_candidates"
  | "low_score"
  | "low_term_coverage"
  | "only_unverified";

export type SufficiencyVerdict = "sufficient" | "weak" | "insufficient";

export interface SufficiencyInput {
  /** Numero di candidati nel pool fuso/deduplicato, dopo i filtri obbligatori (S6). */
  candidateCount: number;
  /** `ftsScore` (= -bm25) del primo risultato della lista fts, o null se il primo risultato non viene da fts. */
  topFtsScore: number | null;
  /** Copertura dei termini (§4.2/§8) del primo risultato, o null se non calcolabile. */
  topTermCoverage: number | null;
  /** true se almeno un risultato proviene da un match esatto di identificatore. */
  hasIdentifierMatch: boolean;
  /** true se tutti i risultati restituiti hanno `review_status = 'unverified'`. */
  allUnverified: boolean;
  minScore?: number;
  minTermCoverage?: number;
}

export interface SufficiencyResult {
  verdict: SufficiencyVerdict;
  reasons: SufficiencyReason[];
  thresholds: { minScore: number; minTermCoverage: number };
}

/**
 * Implementa la tabella del §8:
 * - `insufficient`: nessun candidato, oppure (score basso E coverage bassa)
 *   senza nessun match da identificatore.
 * - `weak`: esattamente una delle due condizioni sopra, oppure tutti i
 *   risultati `unverified`, oppure un match da identificatore che altrimenti
 *   sarebbe stato `insufficient` ("un match esatto porta il verdetto almeno
 *   a weak indipendentemente dal punteggio bm25").
 * - `sufficient`: altrimenti.
 */
export function evaluateSufficiency(input: SufficiencyInput): SufficiencyResult {
  const minScore = input.minScore ?? DEFAULT_MIN_SCORE;
  const minTermCoverage = input.minTermCoverage ?? DEFAULT_MIN_TERM_COVERAGE;
  const thresholds = { minScore, minTermCoverage };

  if (input.candidateCount === 0) {
    return { verdict: "insufficient", reasons: ["no_candidates"], thresholds };
  }

  const scoreLow = input.topFtsScore === null || input.topFtsScore < minScore;
  const coverageLow = input.topTermCoverage === null || input.topTermCoverage < minTermCoverage;
  const lowCount = (scoreLow ? 1 : 0) + (coverageLow ? 1 : 0);

  const reasons: SufficiencyReason[] = [];
  if (scoreLow) reasons.push("low_score");
  if (coverageLow) reasons.push("low_term_coverage");

  let verdict: SufficiencyVerdict;
  if (lowCount === 2) {
    verdict = input.hasIdentifierMatch ? "weak" : "insufficient";
  } else if (lowCount === 1) {
    verdict = "weak";
  } else {
    verdict = "sufficient";
  }

  if (verdict === "insufficient") {
    return { verdict, reasons, thresholds };
  }

  if (input.allUnverified) {
    verdict = "weak";
    if (!reasons.includes("only_unverified")) reasons.push("only_unverified");
  }

  return { verdict, reasons, thresholds };
}
