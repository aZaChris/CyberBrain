import { useEffect, useState } from "react";
import { getPath, updatePathItems } from "../lib/api/learning";
import { LoadingBanner, ErrorBanner } from "../components/StateBanner";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import type { PathItemPublic, PathResponse } from "../lib/api/types";

/**
 * S7 Percorsi — dettaglio (US-5, AC-5.1..5.4), learning-ux.md §3/§4.
 * - Riordino con pulsanti "Sposta su"/"Sposta giù" (tastiera, non solo
 *   trascinamento), via `PUT /paths/:id/items` (sostituzione completa).
 * - `completable:false` -> pulsante "Completa" disabilitato con testo
 *   esplicito, non solo grigio muto.
 * - 404 (altro owner o inesistente): "Elemento non disponibile."
 */
export function PathDetailPage({ pathId }: { pathId: string }) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error"; notFound: boolean }
    | { status: "success"; data: PathResponse }
  >({ status: "loading" });
  const [reordering, setReordering] = useState(false);

  async function load() {
    setState({ status: "loading" });
    const res = await getPath(pathId);
    if (!res.ok) {
      setState({ status: "error", notFound: res.error.kind === "not_found" });
      return;
    }
    setState({ status: "success", data: res.data });
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathId]);

  async function move(items: PathItemPublic[], index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const reordered = [...items];
    const tmp = reordered[index];
    reordered[index] = reordered[target];
    reordered[target] = tmp;
    setReordering(true);
    const res = await updatePathItems(pathId, { itemIds: reordered.map((i) => i.itemId) });
    setReordering(false);
    if (res.ok) {
      setState((s) => (s.status === "success" ? { status: "success", data: { ...s.data, items: res.data.items } } : s));
    }
  }

  if (state.status === "loading") return <LoadingBanner />;

  if (state.status === "error") {
    if (state.notFound) {
      return (
        <section className="flex flex-col gap-3">
          <p>Elemento non disponibile.</p>
          <a href="#/percorsi" className="self-start text-blue-700 underline underline-offset-2 dark:text-blue-400">
            Torna ai percorsi
          </a>
        </section>
      );
    }
    return <ErrorBanner error={{ kind: "unavailable", status: null, body: null }} onRetry={load} />;
  }

  const { data } = state;
  const noApprovedItems = data.items.every((i) => i.reviewStatus !== "approved");

  return (
    <section aria-labelledby="percorso-heading" className="flex flex-col gap-4">
      <h1 id="percorso-heading" className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
        {data.title}
      </h1>
      <p className="text-neutral-700 dark:text-neutral-300">
        {data.progress.answered} di {data.progress.total} item con risposta.
      </p>

      {!data.completable && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          Questo percorso non è completabile:{" "}
          {data.completableReason === "no_items" ? "il percorso è vuoto." : "nessun item approvato."}
        </p>
      )}

      {/*
       * "Completamento" non è un'azione dell'utente: il Backend lo calcola
       * da `study_progress` (ogni item approvato ripassato almeno una
       * volta). Mostriamo solo lo stato, senza un pulsante che non
       * invocherebbe alcuna rotta reale.
       */}
      <p
        aria-label={data.completed ? "Percorso completato" : "Percorso non ancora completato"}
        title={!data.completable ? "Percorso non completabile: aggiungi almeno un item approvato." : undefined}
        className={
          "self-start rounded-full px-3 py-1 text-sm font-medium " +
          (data.completed
            ? "border border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950 dark:text-emerald-100"
            : "border border-neutral-400 bg-neutral-50 text-neutral-700 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-300")
        }
      >
        {data.completed ? "Completato" : "Non ancora completato"}
      </p>

      {data.items.length === 0 ? (
        <p className="text-neutral-600 dark:text-neutral-400">Questo percorso non ha ancora item.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {data.items.map((item, i) => (
            <li
              key={item.itemId}
              className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-neutral-900"
            >
              <div className="flex flex-col gap-1">
                <p className="font-medium text-neutral-900 dark:text-neutral-100">{item.prompt}</p>
                <ProvenanceBadge label={item.citation.provenance.label} />
                <a
                  href={`#/ripasso`}
                  className="text-sm text-blue-700 underline underline-offset-2 dark:text-blue-400"
                >
                  Vai allo studio
                </a>
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  disabled={i === 0 || reordering}
                  onClick={() => move(data.items, i, -1)}
                  aria-label={`Sposta "${item.prompt}" su`}
                  className="rounded-md border border-neutral-400 px-2 py-1 text-xs outline-offset-2 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  Sposta su
                </button>
                <button
                  type="button"
                  disabled={i === data.items.length - 1 || reordering}
                  onClick={() => move(data.items, i, 1)}
                  aria-label={`Sposta "${item.prompt}" giù`}
                  className="rounded-md border border-neutral-400 px-2 py-1 text-xs outline-offset-2 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  Sposta giù
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}

      {noApprovedItems && data.items.length > 0 && (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Nessun item di questo percorso è ancora approvato: avanzamento e completamento restano fermi.
        </p>
      )}
    </section>
  );
}
