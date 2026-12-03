import { getReviewDue, listItems } from "../lib/api/learning";
import { useApiQuery } from "../lib/useApiQuery";
import { LoadingBanner, ErrorBanner } from "../components/StateBanner";

/**
 * S1 Studio (home del modulo), learning-ux.md §4.
 * Tre azioni: ripasso di oggi, quiz, percorsi. Conteggi da tre rotte.
 */
function Card({
  title,
  count,
  description,
  href,
  actionLabel,
}: {
  title: string;
  count: number | null;
  description: string;
  href: string;
  actionLabel: string;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900">
      <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">{title}</h2>
      <p className="text-3xl font-bold text-neutral-900 dark:text-neutral-100">
        {count === null ? "—" : count}
      </p>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">{description}</p>
      <a
        href={href}
        className="mt-auto self-start rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white outline-offset-2 hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
      >
        {actionLabel}
      </a>
    </div>
  );
}

export function StudioPage() {
  const due = useApiQuery(() => getReviewDue(20), []);
  const unverified = useApiQuery(() => listItems("unverified"), []);
  const approved = useApiQuery(() => listItems("approved"), []);

  const anyLoading = due.status === "loading" || unverified.status === "loading" || approved.status === "loading";
  const firstError = [due, unverified, approved].find((q) => q.status === "error");

  return (
    <section aria-labelledby="studio-heading" className="flex flex-col gap-4">
      <h1 id="studio-heading" className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100">
        Studio
      </h1>
      {anyLoading && <LoadingBanner />}
      {firstError && firstError.status === "error" && (
        <ErrorBanner
          error={firstError.error}
          onRetry={() => {
            due.reload();
            unverified.reload();
            approved.reload();
          }}
        />
      )}
      {!anyLoading && !firstError && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Card
            title="Ripasso di oggi"
            count={due.status === "success" ? due.data?.items?.length ?? null : null}
            description="Carte in scadenza oggi."
            href="#/ripasso"
            actionLabel="Vai al ripasso"
          />
          <Card
            title="Da approvare"
            count={unverified.status === "success" ? unverified.data?.items?.length ?? null : null}
            description="Bozze non verificate in attesa di revisione."
            href="#/revisione"
            actionLabel="Vai alla revisione"
          />
          <Card
            title="Conoscenza approvata"
            count={approved.status === "success" ? approved.data?.items?.length ?? null : null}
            description="Item approvati, pronti per quiz e ripasso."
            href="#/approvate"
            actionLabel="Vedi l'elenco"
          />
        </div>
      )}
    </section>
  );
}
