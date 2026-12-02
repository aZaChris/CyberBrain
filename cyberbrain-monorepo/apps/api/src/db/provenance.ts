/**
 * `provenanceLabel` — funzione pura condivisa richiamata da `search-design.md`
 * §6 punto 2 come "D10 del Knowledge Core". **Confermato** (2026-12-02): D10
 * in `docs/knowledge-core-design.md` §1 fissava solo il meccanismo (funzione
 * pura, non vista SQL), non il contenuto delle etichette. La mappatura sotto,
 * proposta dal Backend Engineer in Task 4, è stata promossa a decisione di
 * progetto e il testo di D10 è stato aggiornato di conseguenza: non è più un
 * punto aperto. Resta comunque un prodotto di dominio (il testo delle 4
 * etichette mostrate all'utente) — una revisione linguistica successiva va
 * fatta cambiando solo questo file, senza toccare la logica.
 *
 * Mappatura — biiezione su origin × reviewStatus (`sourceTrust` resta
 * un campo parallelo nella risposta, non viene piegato nell'etichetta, perché
 * il contratto Zod lo riporta già come campo separato):
 *
 * | origin            | reviewStatus | label                      |
 * |-------------------|--------------|-----------------------------|
 * | source_original   | unverified   | contenuto_originale         |
 * | source_original   | approved     | conoscenza_approvata        |
 * | user_note         | unverified   | suggerimento_non_verificato |
 * | user_note         | approved     | nota_utente                 |
 */

export type ProvenanceOrigin = "source_original" | "user_note";
export type ProvenanceReviewStatus = "unverified" | "approved";
export type ProvenanceSourceTrust = "untrusted" | "reviewed" | "trusted";
export type ProvenanceLabel =
  | "contenuto_originale"
  | "nota_utente"
  | "conoscenza_approvata"
  | "suggerimento_non_verificato";

export interface ProvenanceInput {
  origin: ProvenanceOrigin;
  reviewStatus: ProvenanceReviewStatus;
  sourceTrust: ProvenanceSourceTrust;
}

export function provenanceLabel(input: ProvenanceInput): ProvenanceLabel {
  if (input.origin === "source_original") {
    return input.reviewStatus === "approved" ? "conoscenza_approvata" : "contenuto_originale";
  }
  return input.reviewStatus === "approved" ? "nota_utente" : "suggerimento_non_verificato";
}
