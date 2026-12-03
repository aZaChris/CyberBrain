import { useRef, useState } from "react";
import { listItems, reviewItem } from "../lib/api/learning";
import { useApiQuery } from "../lib/useApiQuery";
import { LoadingBanner, ErrorBanner, EmptyBanner } from "../components/StateBanner";
import { CitationBlock } from "../components/CitationBlock";
import type { LearningItem } from "../lib/api/types";

/**
 * S4 Revisione bozze "Da approvare" (US-2), learning-ux.md §3/§5.
 * - Idempotenza (AC-2.2): stessa decisione ripetuta -> 200, nessun errore.
 * - Conflitto (409 decision_conflict): niente sovrascrittura, messaggio e
 *   ricarica dell'item (qui: rimozione dalla coda locale e messaggio).
 * - Coda di revisione SEPARATA (decisione utente confermata): solo
 *   `POST /api/learning/items/:id/review`, nessuna coda unica con Task 6.
 */

export function ReviewQueuePage() {
  const query = useApiQuery(() => listItems("unverified"), []);
  const [queue, setQueue] = useState<LearningItem[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, string>>({});
  const headingRef = useRef<HTMLHeadingElement>(null);
  const itemRefs = useRef<Record<string, HTMLLIElement | null>>({});

  if (queue === null && query.status === "success") {
    setQueue(query.data.items);
  }

  async function decide(item: LearningItem, decision: "approved" | "rejected") {
    setPending(item.id);
    const res = await reviewItem(item.id, decision);
    setPending(null);

    if (!res.ok) {
      if (res.error.kind === "conflict") {
        const body = res.error.body as { reviewStatus?: string } | null;
        const other = body?.reviewStatus === "approved" ? "approvata" : "rifiutata";
        setMessages((m) => ({ ...m, [item.id]: `Questa bozza è già stata ${other}. Aggiorno l'elenco.` }));
        setQueue((q) => (q ? q.filter((i) => i.id !== item.id) : q));
        return;
      }
      if (res.error.kind === "not_found") {
        setMessages((m) => ({ ...m, [item.id]: "Elemento non disponibile." }));
        setQueue((q) => (q ? q.filter((i) => i.id !== item.id) : q));
        return;
      }
      setMessages((m) => ({ ...m, [item.id]: "Il database non è raggiungibile. Riprova tra poco." }));
      return;
    }

    // 200: sia prima decisione sia ripetizione idempotente della stessa
    // decisione (AC-2.2) escono entrambe dalla coda "Da approvare".
    setQueue((q) => {
      if (!q) return q;
      const rest = q.filter((i) => i.id !== item.id);
      const idx = q.findIndex((i) => i.id === item.id);
      const focusTarget = rest[Math.min(idx, rest.length - 1)];
      requestAnimationFrame(() => {
        if (focusTarget) itemRefs.current[focusTarget.id]?.focus();
        else headingRef.current?.focus();
      });
      return rest;
    });
  }

  return (
    <section aria-labelledby="revisione-heading" className="flex flex-col gap-4">
      <h1
        id="revisione-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100"
      >
        Da approvare
      </h1>

      {query.status === "loading" && queue === null && <LoadingBanner />}
      {query.status === "error" && <ErrorBanner error={query.error} onRetry={query.reload} />}

      {queue !== null && queue.length === 0 && (
        <EmptyBanner>Nessuna bozza da approvare. Genera bozze da una fonte.</EmptyBanner>
      )}

      {queue && queue.length > 0 && (
        <ul className="flex flex-col gap-4">
          {queue.map((item) => (
            <li
              key={item.id}
              ref={(el) => {
                itemRefs.current[item.id] = el;
              }}
              tabIndex={-1}
              className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900"
            >
              <p className="font-medium text-neutral-900 dark:text-neutral-100">{item.prompt}</p>
              <CitationBlock citation={item.citation} />
              {messages[item.id] && (
                <p role="status" aria-live="polite" className="text-sm text-amber-700 dark:text-amber-300">
                  {messages[item.id]}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pending === item.id}
                  onClick={() => decide(item, "approved")}
                  className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white outline-offset-2 hover:bg-emerald-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50"
                >
                  Approva
                </button>
                <button
                  type="button"
                  disabled={pending === item.id}
                  onClick={() => decide(item, "rejected")}
                  className="rounded-md border border-neutral-400 px-3 py-1.5 text-sm font-medium outline-offset-2 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:hover:bg-neutral-800"
                >
                  Rifiuta
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
