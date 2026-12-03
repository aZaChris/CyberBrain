import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Helper standard shadcn/ui per combinare classi Tailwind condizionali.
 * Nessuna schermata la usa ancora (fase 1: solo scaffolding); è pronta per
 * quando i componenti shadcn verranno aggiunti con `pnpm dlx shadcn add ...`.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
