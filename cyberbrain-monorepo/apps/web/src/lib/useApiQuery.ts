import { useCallback, useEffect, useState } from "react";
import type { ApiError, ApiResult } from "./api/client";

export type QueryState<T> =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "success"; data: T };

/**
 * Hook minimo per una chiamata GET: carica all'avvio e ad ogni cambio di
 * `deps`, con una funzione `reload` per il pulsante "Riprova" (§2 degli
 * stati comuni). Nessuna libreria di data-fetching aggiunta: lo stato
 * da gestire è contenuto (poche schermate, nessuna cache condivisa).
 */
export function useApiQuery<T>(
  fetcher: () => Promise<ApiResult<T>>,
  deps: unknown[],
): QueryState<T> & { reload: () => void } {
  const [state, setState] = useState<QueryState<T>>({ status: "loading" });
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    setState({ status: "loading" });
    fetcher().then((result) => {
      if (result.ok) {
        setState({ status: "success", data: result.data });
      } else {
        setState({ status: "error", error: result.error });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, tick]);

  return { ...state, reload: () => setTick((t) => t + 1) };
}
