/**
 * Sanificazione del testo utente verso un'espressione MATCH di FTS5 ed
 * estrazione degli identificatori tecnici esatti (CVE, CWE, …).
 *
 * Regola vincolante (search-design.md §4.2, principio 6 della skill RAG): il
 * testo utente non raggiunge mai `MATCH` senza passare da `toFtsQuery`.
 * Funzioni pure, senza I/O: testabili senza D1 (invariante R4).
 */

const MAX_TERMS = 12;
const MIN_TERM_LENGTH = 2; // termini di 1 carattere scartati
const PREFIX_EXPANSION_MIN_LENGTH = 4;
const MIN_COVERAGE_TERM_LENGTH = 3; // §8: copertura calcolata su termini >= 3 caratteri

// Caratteri che FTS5 interpreta come operatori/sintassi e che il testo
// utente non deve mai propagare: " * : ^ ( ) - + , .
const FTS_SPECIAL_CHARS = /["*:^()\-+,.]/g;

export interface FtsQueryResult {
  /** Espressione MATCH pronta per `WHERE chunks_fts MATCH ?`, oppure null se nessun termine utile. */
  matchExpr: string | null;
  /** Termini sanificati (senza quoting/espansione), per `query.terms` nella risposta e per la copertura (§8). */
  terms: string[];
  /** true se la query conteneva più di MAX_TERMS termini e quindi è stata troncata. */
  truncated: boolean;
}

function stripDiacritics(input: string): string {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Normalizza NFC, minuscolo, collassa gli spazi, rimuove i caratteri speciali di FTS5. */
function normalize(raw: string): string {
  return raw
    .normalize("NFC")
    .toLowerCase()
    .replace(FTS_SPECIAL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tokenizza su non-alfanumerici (unicode), scarta i termini troppo corti. */
function tokenize(normalized: string): string[] {
  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.filter((t) => t.length >= MIN_TERM_LENGTH);
}

export function toFtsQuery(raw: string): FtsQueryResult {
  const normalized = normalize(raw);
  const allTerms = tokenize(normalized);
  const truncated = allTerms.length > MAX_TERMS;
  const terms = truncated ? allTerms.slice(0, MAX_TERMS) : allTerms;

  if (terms.length === 0) {
    return { matchExpr: null, terms: [], truncated };
  }

  const matchExpr = terms
    .map((term) => {
      const quoted = `"${term}"`;
      return term.length >= PREFIX_EXPANSION_MIN_LENGTH ? `${quoted}*` : quoted;
    })
    .join(" ");

  return { matchExpr, terms, truncated };
}

/**
 * Termini sanificati utilizzabili per la copertura di §8: solo quelli con
 * almeno MIN_COVERAGE_TERM_LENGTH caratteri (i termini di 2 caratteri contano
 * per il MATCH ma non per il segnale di sufficienza, che richiede evidenza
 * più solida).
 */
export function coverageTerms(terms: string[]): string[] {
  return terms.filter((t) => t.length >= MIN_COVERAGE_TERM_LENGTH);
}

/**
 * Frazione di `terms` presente in `text`, confronto insensibile a maiuscole
 * e diacritici (coerente con `unicode61 remove_diacritics 2`). Ritorna `null`
 * se `terms` è vuoto (nessun segnale calcolabile).
 */
export function computeTermCoverage(terms: string[], text: string): number | null {
  if (terms.length === 0) return null;
  const haystack = stripDiacritics(text.toLowerCase());
  const found = terms.filter((term) => haystack.includes(stripDiacritics(term.toLowerCase())));
  return found.length / terms.length;
}

export interface IdentifierSchemeRow {
  scheme: string;
  pattern: string;
}

export interface ExtractedIdentifier {
  scheme: string;
  value: string;
}

const MAX_IDENTIFIERS_PER_QUERY = 3;

/**
 * Estrae fino a MAX_IDENTIFIERS_PER_QUERY identificatori esatti dal testo
 * grezzo, usando i pattern letti da `identifier_schemes` (il dominio Cyber
 * Security resta nei dati, mai nel codice — decisione D6 del Knowledge Core).
 * Valore normalizzato in maiuscolo, come in scrittura (§4.3). Un pattern non
 * valido come RegExp viene scartato silenziosamente con un avviso in console
 * (non blocca la ricerca: principio 3, il core non deve dipendere da un dato
 * di registro malformato).
 */
export function extractIdentifiers(
  raw: string,
  schemes: IdentifierSchemeRow[],
): ExtractedIdentifier[] {
  const found: ExtractedIdentifier[] = [];
  const seen = new Set<string>();

  for (const { scheme, pattern } of schemes) {
    if (found.length >= MAX_IDENTIFIERS_PER_QUERY) break;
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, "gi");
    } catch (err) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "identifier_scheme_pattern_invalid",
          scheme,
          error: String(err),
        }),
      );
      continue;
    }
    for (const match of raw.matchAll(regex)) {
      if (found.length >= MAX_IDENTIFIERS_PER_QUERY) break;
      const value = match[0].toUpperCase();
      const key = `${scheme}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ scheme, value });
    }
  }

  return found;
}
