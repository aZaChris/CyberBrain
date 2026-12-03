import { listItems } from "../lib/api/learning";
import { useApiQuery } from "../lib/useApiQuery";
import { LoadingBanner, ErrorBanner, EmptyBanner } from "../components/StateBanner";
import { CitationBlock } from "../components/CitationBlock";

/**
 * S5 Elenco conoscenza approvata, learning-ux.md §4.
 * Limite dichiarato: `learningItemSchema` non espone `reviewedAt`, quindi
 * la data di approvazione ("Approvata da te il <data>" del §1) non è
 * disponibile da questa rotta — mostriamo solo l'etichetta e la citazione,
 * senza inventare una data.
 */
export function ApprovedItemsPage() {
  const query = useApiQuery(() => listItems("approved"), []);

  return (
    <section aria-labelledby="approvate-heading" className="flex flex-col gap-4">
      <h1 id="approvate-heading" className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
        Conoscenza approvata
      </h1>

      {query.status === "loading" && <LoadingBanner />}
      {query.status === "error" && <ErrorBanner error={query.error} onRetry={query.reload} />}

      {query.status === "success" && (query.data?.items?.length ?? 0) === 0 && (
        <EmptyBanner>Non hai ancora approvato nulla. Approva una bozza per iniziare.</EmptyBanner>
      )}

      {query.status === "success" && (query.data?.items?.length ?? 0) > 0 && (
        <ul className="flex flex-col gap-4">
          {(query.data?.items ?? []).map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900"
            >
              <p className="font-medium text-neutral-900 dark:text-neutral-100">{item.prompt}</p>
              <CitationBlock citation={item.citation} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
