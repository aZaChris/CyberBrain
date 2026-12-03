/**
 * Navigazione principale. Tastiera: ogni voce è un `<a>` nativo, quindi
 * raggiungibile con Tab e attivabile con Invio senza JS aggiuntivo
 * (learning-ux.md §6).
 */
const ITEMS: { path: string; label: string }[] = [
  { path: "studio", label: "Studio" },
  { path: "ripasso", label: "Ripasso di oggi" },
  { path: "quiz", label: "Quiz" },
  { path: "revisione", label: "Da approvare" },
  { path: "approvate", label: "Conoscenza approvata" },
  { path: "genera", label: "Crea bozze" },
  { path: "percorsi", label: "Percorsi" },
];

export function Nav({ current }: { current: string }) {
  return (
    <nav aria-label="Navigazione apprendimento" className="border-b border-neutral-200 dark:border-neutral-800">
      <ul className="mx-auto flex max-w-3xl flex-wrap gap-1 px-4 py-2">
        {ITEMS.map((item) => {
          const active = current === item.path;
          return (
            <li key={item.path}>
              <a
                href={`#/${item.path}`}
                aria-current={active ? "page" : undefined}
                className={
                  "rounded-md px-3 py-1.5 text-sm font-medium outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 " +
                  (active
                    ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900"
                    : "text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800")
                }
              >
                {item.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
