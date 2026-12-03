import { useState, type FormEvent } from "react";
import { createPath, listItems, updatePathItems } from "../lib/api/learning";
import { useApiQuery } from "../lib/useApiQuery";
import { LoadingBanner, ErrorBanner, EmptyBanner } from "../components/StateBanner";
import { addLocalPath, listLocalPaths } from "../lib/localPaths";

/**
 * S7 Percorsi — elenco (US-5), learning-ux.md §3/§4.
 *
 * Limite dichiarato (vedi lib/localPaths.ts e lib/api/types.ts): non esiste
 * una rotta `GET /api/learning/paths` (elenco server-side). L'elenco qui è
 * una cache locale dei percorsi creati o aperti da questo browser, non
 * un elenco completo lato server — dichiarato visibilmente nella schermata.
 */
export function PathsPage() {
  const [localPaths, setLocalPaths] = useState(listLocalPaths());
  const [title, setTitle] = useState("");
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const approved = useApiQuery(() => listItems("approved"), []);

  function toggleItem(id: string) {
    setSelectedItems((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setCreateError(null);
    const created = await createPath({ title: title.trim() });
    if (!created.ok) {
      setCreating(false);
      setCreateError(
        created.error.kind === "unavailable"
          ? "Il database non è raggiungibile. Riprova tra poco."
          : "Richiesta non valida.",
      );
      return;
    }
    const itemIds = Array.from(selectedItems);
    if (itemIds.length > 0) {
      const withItems = await updatePathItems(created.data.id, { itemIds });
      if (!withItems.ok) {
        setCreating(false);
        setCreateError("Il percorso è stato creato, ma non è stato possibile aggiungere gli item selezionati.");
      }
    }
    setCreating(false);
    addLocalPath({ id: created.data.id, title: created.data.title, createdAt: new Date().toISOString() });
    setLocalPaths(listLocalPaths());
    setTitle("");
    setSelectedItems(new Set());
    window.location.hash = `/percorsi/${encodeURIComponent(created.data.id)}`;
  }

  return (
    <section aria-labelledby="percorsi-heading" className="flex flex-col gap-6">
      <h1 id="percorsi-heading" className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
        Percorsi
      </h1>

      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-medium text-neutral-900 dark:text-neutral-100">I tuoi percorsi</h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Elenco locale (solo percorsi creati o aperti da questo browser): il Backend non espone ancora una
          rotta di elenco.
        </p>
        {localPaths.length === 0 ? (
          <EmptyBanner>Nessun percorso. Crea un percorso con item approvati.</EmptyBanner>
        ) : (
          <ul className="flex flex-col gap-2">
            {localPaths.map((p) => (
              <li key={p.id}>
                <a
                  href={`#/percorsi/${encodeURIComponent(p.id)}`}
                  className="text-blue-700 underline underline-offset-2 hover:text-blue-900 dark:text-blue-400 dark:hover:text-blue-200"
                >
                  {p.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={submitCreate} className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900">
        <h2 className="text-lg font-medium text-neutral-900 dark:text-neutral-100">Nuovo percorso</h2>
        <label htmlFor="path-title" className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
          Titolo
        </label>
        <input
          id="path-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="rounded-md border border-neutral-400 px-3 py-2 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-neutral-600 dark:bg-neutral-900"
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
            Item approvati da includere (opzionale)
          </legend>
          {approved.status === "loading" && <LoadingBanner />}
          {approved.status === "error" && <ErrorBanner error={approved.error} onRetry={approved.reload} />}
          {approved.status === "success" && approved.data.items.length === 0 && (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Nessun item approvato disponibile ancora.
            </p>
          )}
          {approved.status === "success" &&
            approved.data.items.map((item) => (
              <label key={item.id} className="flex items-start gap-2 text-sm text-neutral-800 dark:text-neutral-200">
                <input
                  type="checkbox"
                  checked={selectedItems.has(item.id)}
                  onChange={() => toggleItem(item.id)}
                  className="mt-1"
                />
                <span>{item.prompt}</span>
              </label>
            ))}
        </fieldset>

        {createError && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {createError}
          </p>
        )}

        <button
          type="submit"
          disabled={!title.trim() || creating}
          className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white outline-offset-2 hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
        >
          Crea percorso
        </button>
      </form>
    </section>
  );
}
