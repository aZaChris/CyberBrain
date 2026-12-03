import { useState, type FormEvent } from "react";
import { generateDrafts } from "../lib/api/learning";

/**
 * S6 Crea bozze da fonte (US-1), learning-ux.md §3/§4.
 *
 * Decisione aperta §9.7 non chiusa dal backend in questa fase: non esiste
 * una rotta `GET` per elencare le fonti (`routes/sources.ts` espone solo
 * `POST /api/sources`). La UI non inventa un selettore: l'utente inserisce
 * l'id della fonte (`sourceId`), con il limite dichiarato in modo visibile.
 */
type Result =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "created"; created: number; duplicates: number }
  | { kind: "no_drafts"; warnings: string[] }
  | { kind: "invalid" }
  | { kind: "unavailable" };

const WARNING_TEXT: Record<string, string> = {
  no_eligible_chunks: "Nessun passaggio idoneo trovato per questa fonte.",
  chunks_below_min_length: "Alcuni passaggi sono troppo brevi e sono stati esclusi.",
  flashcard_rejected: "Alcune flashcard non sono state generate (regole di qualità).",
  quiz_mcq_skipped_insufficient_distractors: "Alcune domande quiz non sono state generate per distrattrici insufficienti.",
  quiz_mcq_skipped_insufficient_pool: "Servono almeno 3 passaggi idonei per generare domande quiz.",
};

export function GeneratePage() {
  const [sourceId, setSourceId] = useState("");
  const [result, setResult] = useState<Result>({ kind: "idle" });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!sourceId.trim()) return;
    setResult({ kind: "loading" });
    const res = await generateDrafts({ sourceId: sourceId.trim() });
    if (!res.ok) {
      if (res.error.kind === "invalid_request") {
        setResult({ kind: "invalid" });
      } else if (res.error.kind === "unavailable") {
        setResult({ kind: "unavailable" });
      } else {
        setResult({ kind: "unavailable" });
      }
      return;
    }
    if (res.data.created.length > 0) {
      setResult({ kind: "created", created: res.data.created.length, duplicates: res.data.duplicates });
    } else {
      setResult({ kind: "no_drafts", warnings: res.data.warnings });
    }
  }

  return (
    <section aria-labelledby="genera-heading" className="flex flex-col gap-4">
      <h1 id="genera-heading" className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
        Crea bozze di studio
      </h1>

      <p className="text-sm text-amber-800 dark:text-amber-300">
        Limite dichiarato: non esiste ancora un elenco delle fonti da scegliere. Inserisci l'id della
        fonte già indicizzata.
      </p>

      <form onSubmit={submit} className="flex flex-col gap-3">
        <label htmlFor="source-id" className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
          Id della fonte
        </label>
        <input
          id="source-id"
          type="text"
          value={sourceId}
          onChange={(e) => setSourceId(e.target.value)}
          className="rounded-md border border-neutral-400 px-3 py-2 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-neutral-600 dark:bg-neutral-900"
          aria-describedby="source-id-hint"
        />
        <p id="source-id-hint" className="text-xs text-neutral-500 dark:text-neutral-400">
          Visibile nella risposta di creazione fonte (`POST /api/sources`).
        </p>
        <button
          type="submit"
          disabled={!sourceId.trim() || result.kind === "loading"}
          className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white outline-offset-2 hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
        >
          Crea bozze di studio
        </button>
      </form>

      {result.kind === "loading" && (
        <p role="status" aria-live="polite" className="text-neutral-600 dark:text-neutral-400">
          Caricamento in corso…
        </p>
      )}

      {result.kind === "created" && (
        <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-4 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100">
          <p>
            Create {result.created} bozze, {result.duplicates} duplicate già presenti.
          </p>
          <a href="#/revisione" className="mt-2 inline-block font-medium underline underline-offset-2">
            Rivedi le bozze
          </a>
        </div>
      )}

      {result.kind === "no_drafts" && (
        <div role="status" className="rounded-md border border-neutral-300 bg-neutral-50 p-4 text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200">
          <p>Nessuna bozza creata.</p>
          <ul className="mt-2 list-disc pl-5">
            {result.warnings.map((w) => (
              <li key={w}>{WARNING_TEXT[w] ?? w}</li>
            ))}
          </ul>
        </div>
      )}

      {result.kind === "invalid" && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100">
          Richiesta non valida. Controlla l'id della fonte.
        </p>
      )}

      {result.kind === "unavailable" && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100">
          Il database non è raggiungibile. Riprova tra poco.
        </p>
      )}
    </section>
  );
}
