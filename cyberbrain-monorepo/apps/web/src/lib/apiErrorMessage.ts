import type { ApiError } from "./api/client";

/**
 * Messaggio coerente con il tipo di errore (`ApiError.kind`), non con lo
 * stato della singola schermata: un 400 di validazione (`invalid_request`)
 * non è un 503 di database irraggiungibile (`unavailable`) né un errore di
 * rete (`network`). Condivisa tra `StateBanner.ErrorBanner` (schermate che
 * affidano l'errore all'hook `useApiQuery`) e schermate con una gestione
 * d'errore locale su una singola azione (es. `ReviewDuePage`, risposta di
 * una carta), così nessuna delle due reintroduce un messaggio fisso per
 * qualunque fallimento (QA 2026-12-03, difetto B-frontend: un 400
 * `invalid_body` veniva mostrato come "Il database non è raggiungibile").
 *
 * Isolata in questo modulo (non in `components/StateBanner.tsx`) perché è
 * una funzione pura, non un componente: tenerla in un file di soli
 * componenti preserva il fast refresh di quel file.
 */
export function apiErrorMessage(error: ApiError): string {
  switch (error.kind) {
    case "unavailable":
      return "Il database non è raggiungibile. Riprova tra poco.";
    case "unauthorized":
      return "Accesso richiesto.";
    case "not_found":
      return "Elemento non disponibile.";
    case "network":
      return "Connessione non disponibile. Verifica la rete e riprova.";
    case "invalid_request": {
      const body = error.body as { error?: string; details?: unknown } | null;
      if (body?.error === "insufficient_items") return ""; // gestito dal chiamante
      const details = typeof body?.details === "string" ? body.details : undefined;
      return details ? `Richiesta non valida: ${details}` : "Richiesta non valida. Controlla i dati inseriti.";
    }
    case "conflict":
      return "Operazione in conflitto con lo stato attuale.";
    default:
      return "Si è verificato un errore imprevisto.";
  }
}
