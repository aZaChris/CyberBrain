/**
 * Client HTTP minimo per `/api/learning`.
 *
 * - Base URL configurabile via `VITE_API_BASE_URL` (variabile pubblica di
 *   build Vite, mai un segreto: non va mai usata per credenziali).
 * - Nessun segreto nel bundle: questo client non gestisce autenticazione
 *   reale, perché il backend oggi non ne ha una (`withPrincipal` usa
 *   `DEV_OWNER_ID` solo in dev — vedi report Task 7). Quando la Task 9
 *   introdurrà un'autenticazione reale, questo client andrà aggiornato per
 *   propagarla (es. header o cookie), non per inventarla ora.
 * - Ogni chiamata ritorna un risultato discriminato: mai un'eccezione non
 *   gestita per un errore HTTP previsto dal contratto.
 */

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "";

export type ApiErrorKind =
  | "unauthorized" // 401
  | "not_found" // 404
  | "invalid_request" // 400/422 (validazione, incluso insufficient_items)
  | "conflict" // 409
  | "unavailable" // 503 { status: "degraded", db: "unreachable" }
  | "network" // fetch ha lanciato (offline, DNS, CORS)
  | "invalid_response" // 2xx ma corpo assente o non-JSON: contratto non rispettato
  | "unknown"; // status HTTP non previsto dal contratto

export interface ApiError {
  kind: ApiErrorKind;
  status: number | null; // null solo per "network"
  body: unknown; // corpo grezzo già parsato come JSON, se disponibile
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

function kindForStatus(status: number): ApiErrorKind {
  switch (status) {
    case 401:
      return "unauthorized";
    case 404:
      return "not_found";
    case 400:
    case 422:
      return "invalid_request";
    case 409:
      return "conflict";
    case 503:
      return "unavailable";
    default:
      return "unknown";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT";
  query?: Record<string, string | number | undefined>;
  body?: unknown;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const url = new URL(path, API_BASE_URL || window.location.origin);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
  }
  // Se API_BASE_URL è vuoto, restituiamo solo pathname+search (stessa origine).
  return API_BASE_URL ? url.toString() : `${url.pathname}${url.search}`;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const { method = "GET", query, body } = options;
  const url = buildUrl(path, query);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // fetch lancia solo per fallimenti di rete/CORS, non per status HTTP.
    return { ok: false, error: { kind: "network", status: null, body: null } };
  }

  let parsed: unknown = null;
  let parseFailed = false;
  try {
    parsed = await response.json();
  } catch {
    // Corpo assente o non-JSON: non è un dato valido, va segnalato come errore
    // esplicito (non più ok:true con data:null, che faceva crashare le pagine
    // su `data.items`).
    parsed = null;
    parseFailed = true;
  }

  if (response.ok) {
    if (parseFailed || parsed === null || parsed === undefined) {
      return {
        ok: false,
        error: { kind: "invalid_response", status: response.status, body: parsed },
      };
    }
    return { ok: true, data: parsed as T };
  }
  return { ok: false, error: { kind: kindForStatus(response.status), status: response.status, body: parsed } };
}
