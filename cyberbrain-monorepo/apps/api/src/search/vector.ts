/**
 * Interfaccia della terza lista (vettoriale), progettata ma non abilitata
 * (search-design.md §10, decisione S1). `DisabledVectorRetriever` è la sola
 * implementazione nell'MVP: restituisce sempre una lista vuota con
 * degradazione dichiarata `reason: "disabled"`, così la fusione RRF, il
 * contratto e i test non cambiano quando il flag verrà acceso (S2).
 *
 * Nessuna chiamata a Vectorize/Workers AI in questo file.
 */

import type { ListName } from "./rrf";

export interface SearchFilters {
  sourceIds?: string[];
  reviewStatus?: ("unverified" | "approved")[];
  minTrustLevel?: "untrusted" | "reviewed" | "trusted";
}

export interface VectorMatch {
  chunkId: string;
  similarity: number;
}

export interface RetrievalListResult {
  name: ListName;
  /** chunk id, in ordine di rilevanza (il migliore per primo). */
  ids: string[];
  scores: Map<string, VectorMatch>;
  truncated: boolean;
}

export type VectorDegradationReason =
  | "disabled"
  | "quota_exhausted"
  | "unavailable"
  | "model_mismatch";

export interface VectorDegradation {
  component: "vector" | "embedding";
  reason: VectorDegradationReason;
}

export interface VectorSearchOutcome {
  list: RetrievalListResult;
  degraded: VectorDegradation | null;
}

export interface VectorRetriever {
  /** `<modello>@<dimensioni>`, es. "disabled@0" quando non c'è alcun modello. */
  readonly model: string;
  search(
    query: string,
    opts: { ownerId: string; topK: number; filters: SearchFilters },
  ): Promise<VectorSearchOutcome>;
}

export class DisabledVectorRetriever implements VectorRetriever {
  readonly model = "disabled@0";

  async search(
    _query: string,
    _opts: { ownerId: string; topK: number; filters: SearchFilters },
  ): Promise<VectorSearchOutcome> {
    return {
      list: { name: "vec", ids: [], scores: new Map(), truncated: false },
      degraded: { component: "vector", reason: "disabled" },
    };
  }
}
