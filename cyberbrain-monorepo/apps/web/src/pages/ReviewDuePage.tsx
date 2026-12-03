import { useRef, useState, type KeyboardEvent } from "react";
import { getReviewDue, submitAnswer } from "../lib/api/learning";
import { useApiQuery } from "../lib/useApiQuery";
import { LoadingBanner, ErrorBanner, EmptyBanner, apiErrorMessage } from "../components/StateBanner";
import { CitationBlock } from "../components/CitationBlock";
import { shouldFlipCardOnKeyDown } from "../lib/cardKeyboard";
import type { LearningItem } from "../lib/api/types";

/**
 * S2 Ripasso di oggi (US-4), learning-ux.md §3/§4/§6.
 * - Lettura senza scrittura (AC-4.4): l'apertura non registra nulla.
 * - Regola di intervallo dichiarata: [1, 3, 7, 16, 35] giorni.
 * - Flashcard: ruoli ARIA, Invio/Spazio per girare, pulsanti "Ricordavo"/
 *   "Non ricordavo" nell'ordine di lettura, focus sull'esito dopo la risposta.
 */

function daysUntil(dueAtIso: string): number {
  const due = new Date(dueAtIso).getTime();
  const now = Date.now();
  return Math.max(0, Math.round((due - now) / (1000 * 60 * 60 * 24)));
}

export function ReviewDuePage() {
  const query = useApiQuery(() => getReviewDue(20), []);
  const [queue, setQueue] = useState<LearningItem[] | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string } | null>(null);
  const [itemError, setItemError] = useState<string | null>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  // Sincronizza la coda locale con il risultato della query, solo una volta
  // per caricamento (non sovrascrive la coda già in corso di consumo).
  if (queue === null && query.status === "success") {
    setQueue(query.data?.items ?? []);
  }

  const current = queue && queue.length > 0 ? queue[0] : null;

  async function answer(result: "remembered" | "forgot") {
    if (!current) return;
    setSending(true);
    setItemError(null);
    const res = await submitAnswer({ itemId: current.id, result });
    setSending(false);
    if (!res.ok) {
      if (res.error.kind === "invalid_request") {
        const body = res.error.body as { error?: string } | null;
        if (body?.error === "item_not_approved") {
          setItemError("Questa carta non è più disponibile.");
          setQueue((q) => (q ? q.slice(1) : q));
          return;
        }
      }
      // QA 2026-12-03, difetto B-frontend: un 400 `invalid_body` (es.
      // "selectedOrdinal richiesto per quiz_mcq", causa lato Backend non
      // risolta qui) non è un 503 di database irraggiungibile. Il messaggio
      // segue ora il tipo reale dell'errore (`apiErrorMessage`, condiviso con
      // `ErrorBanner`), non un testo fisso per qualunque fallimento.
      setItemError(apiErrorMessage(res.error));
      return;
    }
    const text =
      result === "remembered"
        ? `Ricordata. Riapparirà tra ${daysUntil(res.data.dueAt)} giorni.`
        : "Da rivedere. Riapparirà domani.";
    setOutcome({ text });
    setQueue((q) => (q ? q.slice(1) : q));
    setFlipped(false);
    requestAnimationFrame(() => outcomeRef.current?.focus());
  }

  function nextCard() {
    setOutcome(null);
    setItemError(null);
    requestAnimationFrame(() => cardRef.current?.focus());
  }

  function onCardKeyDown(e: KeyboardEvent) {
    // QA 2026-12-03, difetto C: `onKeyDown` è sulla carta, ma gli eventi di
    // tastiera di controlli annidati (es. il link "Vai alla fonte" dentro
    // `CitationBlock`, o il pulsante "Gira") risalgono (bubbling) fino a
    // questo handler. Un Invio premuto su quel link veniva intercettato qui
    // con `preventDefault()`, che annullava l'azione predefinita del link
    // (la navigazione) e girava di nuovo la carta invece di aprire la
    // pagina fonte. L'handler deve rispondere solo a Invio/Spazio originati
    // sulla carta stessa, non a eventi che hanno già un target interattivo
    // proprio.
    // Logica pura estratta in `lib/cardKeyboard.ts` (testata con
    // `node --test`, senza DOM/jsdom).
    if (!shouldFlipCardOnKeyDown(e)) return;
    e.preventDefault();
    setFlipped((f) => !f);
  }

  return (
    <section aria-labelledby="ripasso-heading" className="flex flex-col gap-4">
      <h1 id="ripasso-heading" className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
        Ripasso di oggi
      </h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Le carte tornano dopo intervalli fissi: 1, 3, 7, 16 e 35 giorni. Una risposta sbagliata riporta la
        carta al primo intervallo.
      </p>

      {query.status === "loading" && queue === null && <LoadingBanner />}
      {query.status === "error" && <ErrorBanner error={query.error} onRetry={query.reload} />}

      {queue !== null && queue.length === 0 && (
        <EmptyBanner>
          <p>Nessuna carta da ripassare oggi.</p>
          <p className="mt-1 text-sm">Approva delle bozze per iniziare il ripasso.</p>
        </EmptyBanner>
      )}

      {current && (
        <div className="flex flex-col gap-3">
          {outcome ? (
            <div
              ref={outcomeRef}
              tabIndex={-1}
              aria-live="polite"
              className="rounded-md border border-emerald-300 bg-emerald-50 p-4 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100"
            >
              <p>{outcome.text}</p>
              <button
                type="button"
                onClick={nextCard}
                className="mt-2 rounded-md bg-emerald-800 px-3 py-1.5 text-sm font-medium text-white outline-offset-2 hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                Carta successiva
              </button>
            </div>
          ) : (
            <>
              {itemError && (
                <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100">
                  {itemError}
                </p>
              )}
              <div
                ref={cardRef}
                tabIndex={0}
                role="button"
                aria-expanded={flipped}
                aria-label={flipped ? "Carta, retro. Premi Invio o Spazio per girare" : "Carta, fronte. Premi Invio o Spazio per girare"}
                onClick={() => setFlipped((f) => !f)}
                onKeyDown={onCardKeyDown}
                className="cursor-pointer rounded-lg border border-neutral-300 bg-white p-6 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:bg-neutral-900"
              >
                <p className="text-lg text-neutral-900 dark:text-neutral-100">{current.prompt}</p>
                {flipped && (
                  <div className="mt-4 flex flex-col gap-3 border-t border-neutral-200 pt-4 dark:border-neutral-700">
                    {/*
                     * Limite di contratto dichiarato: nessuna rotta pubblica
                     * (`GET /review-due`, `GET /items`) espone il testo della
                     * risposta (`answer`) per una flashcard — il contratto
                     * Zod (`learningItemSchema`) non lo include. La citazione
                     * dà fonte, versione e intervallo di caratteri, non il
                     * passaggio stesso. Non inventiamo il testo: lo
                     * dichiariamo "non disponibile", punto da collegare se il
                     * Backend aggiungerà il campo.
                     */}
                    <p className="text-neutral-700 dark:text-neutral-300">
                      Risposta: non disponibile da questa rotta (il contratto non espone il testo del
                      passaggio). Usa la citazione per individuarlo nella fonte.
                    </p>
                    <CitationBlock citation={current.citation} />
                  </div>
                )}
                {!flipped && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFlipped(true);
                    }}
                    className="mt-3 rounded-md border border-neutral-400 px-3 py-1.5 text-sm font-medium outline-offset-2 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-neutral-800"
                  >
                    Gira
                  </button>
                )}
              </div>
              {flipped && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => answer("remembered")}
                    className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white outline-offset-2 hover:bg-emerald-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50"
                  >
                    Ricordavo
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => answer("forgot")}
                    className="rounded-md border border-neutral-400 px-4 py-2 text-sm font-medium outline-offset-2 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:hover:bg-neutral-800"
                  >
                    Non ricordavo
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
