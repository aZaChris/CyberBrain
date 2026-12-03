import type { ReactNode } from "react";
import type { ApiError } from "../lib/api/client";

/**
 * Stati comuni (learning-ux.md §2): caricamento, vuoto, 503, 401, 400, 404.
 * Un solo componente per il messaggio e l'azione, così ogni schermata resta
 * coerente senza ridefinire il testo.
 */

export function LoadingBanner({ label = "Caricamento in corso…" }: { label?: string }) {
  return (
    <p role="status" aria-live="polite" className="text-neutral-600 dark:text-neutral-400">
      {label}
    </p>
  );
}

export function EmptyBanner({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-neutral-200 bg-neutral-50 p-4 text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
      {children}
    </div>
  );
}

/**
 * Messaggio coerente con il tipo di errore (`ApiError.kind`), non con lo
 * stato della singola schermata: un 400 di validazione (`invalid_request`)
 * non è un 503 di database irraggiungibile (`unavailable`) né un errore di
 * rete (`network`). Esportata perché anche schermate con una gestione
 * d'errore locale (es. `ReviewDuePage`, risposta di una carta) devono usare
 * la stessa mappatura invece di un messaggio fisso per qualunque fallimento
 * (QA 2026-12-03, difetto B-frontend: un 400 `invalid_body` veniva mostrato
 * come "Il database non è raggiungibile").
 */
export function apiErrorMessage(error: ApiError): string {
  return messageFor(error).title;
}

function messageFor(error: ApiError): { title: string; detail?: string } {
  switch (error.kind) {
    case "unavailable":
      return { title: "Il database non è raggiungibile. Riprova tra poco." };
    case "unauthorized":
      return { title: "Accesso richiesto." };
    case "not_found":
      return { title: "Elemento non disponibile." };
    case "network":
      return { title: "Connessione non disponibile. Verifica la rete e riprova." };
    case "invalid_request": {
      const body = error.body as { error?: string; details?: unknown } | null;
      if (body?.error === "insufficient_items") return { title: "" }; // gestito dal chiamante
      const details = typeof body?.details === "string" ? body.details : undefined;
      return { title: details ? `Richiesta non valida: ${details}` : "Richiesta non valida. Controlla i dati inseriti." };
    }
    case "conflict":
      return { title: "Operazione in conflitto con lo stato attuale." };
    default:
      return { title: "Si è verificato un errore imprevisto." };
  }
}

export function ErrorBanner({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  const { title } = messageFor(error);
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-4 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100"
    >
      <p>{title}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="self-start rounded-md border border-red-400 bg-white px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-100 dark:border-red-600 dark:bg-red-900 dark:text-red-100 dark:hover:bg-red-800"
        >
          Riprova
        </button>
      )}
    </div>
  );
}
