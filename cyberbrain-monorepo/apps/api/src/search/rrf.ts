/**
 * Fusione RRF (Reciprocal Rank Fusion) a liste pesate, con parità risolta in
 * modo deterministico (search-design.md §3, §S2/S3, invariante R10 —
 * paginazione stabile su fusioni ripetute con lo stesso input).
 *
 * Funzione pura: non interroga D1, lavora solo su id e ranghi già prodotti
 * dalle liste `ident`/`fts`/`vec`. Il deduplicato per `text_hash` e
 * l'idratazione dei campi di citazione restano a carico del chiamante
 * (`src/routes/search.ts`), che ha accesso alle righe complete.
 */

export type ListName = "ident" | "fts" | "vec";

export interface RankedList {
  name: ListName;
  weight: number;
  /** id dei candidati, in ordine di rilevanza (il migliore per primo). */
  rankedIds: string[];
  truncated: boolean;
}

export interface FusedCandidate {
  id: string;
  rrfScore: number;
  /** Rango 1-based per ciascuna lista che ha prodotto questo id. */
  ranks: Partial<Record<ListName, number>>;
}

export interface FuseOptions {
  /** Costante di smoothing RRF (default 60, invariato dal design). */
  k?: number;
  /**
   * Comparatore di parità deterministico, applicato solo quando `rrfScore`
   * coincide esattamente. Deve essere una funzione pura di `(a, b)` basata
   * su dati già noti al chiamante (punteggio FTS normalizzato, poi
   * `source_version_id`, poi `ordinal`, come da §3). Fallback: ordine
   * lessicografico sull'id, per restare comunque deterministico.
   */
  tieBreak?: (a: string, b: string) => number;
}

export function fuseRrf(lists: RankedList[], options: FuseOptions = {}): FusedCandidate[] {
  const k = options.k ?? 60;
  const byId = new Map<string, FusedCandidate>();

  for (const list of lists) {
    list.rankedIds.forEach((id, index) => {
      const rank = index + 1; // rango 1-based
      const contribution = list.weight / (k + rank);
      const existing = byId.get(id);
      if (existing) {
        existing.rrfScore += contribution;
        existing.ranks[list.name] = rank;
      } else {
        byId.set(id, { id, rrfScore: contribution, ranks: { [list.name]: rank } });
      }
    });
  }

  const candidates = Array.from(byId.values());
  candidates.sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
    if (options.tieBreak) {
      const tie = options.tieBreak(a.id, b.id);
      if (tie !== 0) return tie;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return candidates;
}

/**
 * Deduplica preservando il primo elemento per ciascuna chiave (il migliore,
 * se l'array in ingresso è già ordinato per rilevanza — come lo è l'uscita
 * di `fuseRrf`). Usata per il deduplicato per `text_hash` del §3.
 */
export function dedupeByKey<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
