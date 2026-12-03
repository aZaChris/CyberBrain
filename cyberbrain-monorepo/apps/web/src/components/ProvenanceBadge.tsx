import type { ProvenanceLabel } from "../lib/api/types";

/**
 * Distinzione visiva obbligatoria (learning-ux.md §1): le quattro etichette
 * di `provenance.label` sono le uniche che esistono nel contratto. Ogni stato
 * ha testo visibile oltre a icona/colore (il colore non è l'unico canale).
 */
const CONFIG: Record<
  ProvenanceLabel,
  { text: string; icon: string; classes: string }
> = {
  contenuto_originale: {
    text: "Fonte originale",
    icon: "📄",
    classes: "border border-neutral-400 bg-neutral-50 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-100",
  },
  nota_utente: {
    text: "Nota personale",
    icon: "📝",
    classes: "border border-neutral-400 bg-neutral-50 text-neutral-800 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-100",
  },
  suggerimento_non_verificato: {
    text: "Bozza non verificata",
    icon: "⏳",
    classes: "border border-dashed border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-500 dark:bg-amber-950 dark:text-amber-100",
  },
  conoscenza_approvata: {
    text: "Conoscenza approvata",
    icon: "✅",
    classes: "border border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950 dark:text-emerald-100",
  },
};

export function ProvenanceBadge({ label }: { label: ProvenanceLabel }) {
  const cfg = CONFIG[label];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium ${cfg.classes}`}
    >
      <span aria-hidden="true">{cfg.icon}</span>
      <span>{cfg.text}</span>
    </span>
  );
}
