import { useRef, useState, type KeyboardEvent } from "react";
import { getQuiz, submitAnswer } from "../lib/api/learning";
import { useApiQuery } from "../lib/useApiQuery";
import { LoadingBanner, ErrorBanner } from "../components/StateBanner";
import { CitationBlock } from "../components/CitationBlock";
import type { Citation, LearningItem } from "../lib/api/types";

/**
 * S3 Quiz (US-3), learning-ux.md §3/§4/§6.
 * - Soglia 4 item approvati (422 insufficient_items).
 * - Radiogroup con aria-labelledby/aria-checked, frecce per navigare.
 * - Il contratto non espone quale opzione sia corretta prima della risposta
 *   (learning-ux.md §3, "Nota di contratto"): la UI non lo deduce. Dopo una
 *   risposta sbagliata il contratto non restituisce nemmeno l'ordinale
 *   corretto (`POST /answers` risponde solo `correct`/`citation`/`dueAt`):
 *   la UI non può evidenziare quale opzione fosse giusta — limite dichiarato,
 *   non un'omissione silenziosa.
 */

type Phase = { kind: "question" } | { kind: "answered"; correct: boolean; citation: Citation };

export function QuizPage() {
  const query = useApiQuery(() => getQuiz(10), []);
  const [items, setItems] = useState<LearningItem[] | null>(null);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "question" });
  const [results, setResults] = useState<{ correct: boolean; citation: Citation }[]>([]);
  const [sending, setSending] = useState(false);
  const optionRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const feedbackRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLHeadingElement>(null);

  if (items === null && query.status === "success") {
    setItems(query.data?.items ?? []);
  }

  if (query.status === "loading" && items === null) return <LoadingBanner />;

  if (query.status === "error") {
    const body = query.error.body as { error?: string; available?: number; required?: number } | null;
    if (query.error.kind === "invalid_request" && body?.error === "insufficient_items") {
      return (
        <section className="flex flex-col gap-3">
          <h1 className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">Quiz</h1>
          <p className="rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            Per un quiz ti servono almeno {body.required ?? 4} bozze approvate. Ne hai {body.available ?? 0}.
          </p>
          <a
            href="#/revisione"
            className="self-start rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-neutral-100 dark:text-neutral-900"
          >
            Vai alla revisione
          </a>
        </section>
      );
    }
    return <ErrorBanner error={query.error} onRetry={query.reload} />;
  }

  if (!items || items.length === 0) return <LoadingBanner />;

  const current = items[index];
  const total = items.length;

  function onOptionKeyDown(e: KeyboardEvent, ordinal: number, allOrdinals: number[]) {
    const pos = allOrdinals.indexOf(ordinal);
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      const next = allOrdinals[(pos + 1) % allOrdinals.length];
      setSelected(next);
      optionRefs.current[next]?.focus();
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = allOrdinals[(pos - 1 + allOrdinals.length) % allOrdinals.length];
      setSelected(prev);
      optionRefs.current[prev]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelected(ordinal);
    }
  }

  async function confirmAnswer() {
    if (selected === null) return;
    setSending(true);
    const res = await submitAnswer({ itemId: current.id, selectedOrdinal: selected });
    setSending(false);
    if (!res.ok) return; // errore generico: resta sulla domanda, nessuno stato fittizio
    setPhase({ kind: "answered", correct: res.data.correct, citation: res.data.citation });
    setResults((r) => [...r, { correct: res.data.correct, citation: res.data.citation }]);
    requestAnimationFrame(() => feedbackRef.current?.focus());
  }

  function nextQuestion() {
    setSelected(null);
    setPhase({ kind: "question" });
    setIndex((i) => i + 1);
    requestAnimationFrame(() => questionRef.current?.focus());
  }

  if (index >= total) {
    const correctCount = results.filter((r) => r.correct).length;
    const toReview = results.filter((r) => !r.correct);
    return (
      <section aria-labelledby="quiz-summary-heading" className="flex flex-col gap-4">
        <h1 id="quiz-summary-heading" tabIndex={-1} ref={questionRef} className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
          Riepilogo quiz
        </h1>
        <p className="text-lg text-neutral-800 dark:text-neutral-200">
          {correctCount} di {total} risposte corrette.
        </p>
        {toReview.length > 0 && (
          <div className="flex flex-col gap-3">
            <h2 className="text-lg font-medium text-neutral-900 dark:text-neutral-100">Passaggi da riprendere</h2>
            {toReview.map((r, i) => (
              <CitationBlock key={i} citation={r.citation} />
            ))}
          </div>
        )}
        <a
          href="#/studio"
          className="self-start rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-neutral-100 dark:text-neutral-900"
        >
          Torna a Studio
        </a>
      </section>
    );
  }

  const ordinals = current.options.map((o) => o.ordinal);
  const questionId = `quiz-question-${current.id}`;

  return (
    <section aria-labelledby={questionId} className="flex flex-col gap-4">
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        Domanda {index + 1} di {total}
      </p>
      <h1 id={questionId} tabIndex={-1} ref={questionRef} className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">
        {current.prompt}
      </h1>

      {phase.kind === "question" && (
        <>
          <div role="radiogroup" aria-labelledby={questionId} className="flex flex-col gap-2">
            {current.options.map((opt) => (
              <div
                key={opt.ordinal}
                ref={(el) => {
                  optionRefs.current[opt.ordinal] = el;
                }}
                role="radio"
                aria-checked={selected === opt.ordinal}
                tabIndex={selected === opt.ordinal || (selected === null && opt.ordinal === ordinals[0]) ? 0 : -1}
                onClick={() => setSelected(opt.ordinal)}
                onKeyDown={(e) => onOptionKeyDown(e, opt.ordinal, ordinals)}
                className={
                  "cursor-pointer rounded-md border p-3 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 " +
                  (selected === opt.ordinal
                    ? "border-blue-600 bg-blue-50 dark:bg-blue-950"
                    : "border-neutral-300 dark:border-neutral-700")
                }
              >
                {opt.label}
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={selected === null || sending}
            onClick={confirmAnswer}
            className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white outline-offset-2 hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
          >
            Rispondi
          </button>
        </>
      )}

      {phase.kind === "answered" && (
        <div ref={feedbackRef} tabIndex={-1} aria-live="polite" className="flex flex-col gap-3">
          <p
            className={
              "rounded-md border p-3 font-medium " +
              (phase.correct
                ? "border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100"
                : "border-red-400 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100")
            }
          >
            {phase.correct ? "Risposta corretta." : "Risposta sbagliata."}
          </p>
          <CitationBlock citation={phase.citation} />
          <button
            type="button"
            onClick={nextQuestion}
            className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white outline-offset-2 hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:bg-neutral-100 dark:text-neutral-900"
          >
            Domanda successiva
          </button>
        </div>
      )}
    </section>
  );
}
