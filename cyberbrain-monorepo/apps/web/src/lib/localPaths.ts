/**
 * Cache locale (non autoritativa) degli id di percorso creati in questa fase.
 *
 * Limite dichiarato (vedi types.ts): non esiste una rotta
 * `GET /api/learning/paths` (elenco). Il backend espone solo creazione
 * (`POST /paths`) e lettura per id (`GET /paths/:id`). Senza un elenco
 * server-side, la UI non può mostrare "tutti i percorsi dell'owner" in modo
 * affidabile — solo quelli creati o aperti da questo browser. Questa cache
 * va dichiarata come tale nella schermata, non presentata come elenco
 * completo.
 */

const STORAGE_KEY = "cyberbrain.learning.localPaths.v1";

export interface LocalPathEntry {
  id: string;
  title: string;
  createdAt: string;
}

export function listLocalPaths(): LocalPathEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

export function addLocalPath(entry: LocalPathEntry): void {
  const current = listLocalPaths();
  const next = [entry, ...current.filter((p) => p.id !== entry.id)];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // localStorage non disponibile (es. modalità privata restrittiva):
    // la cache resta solo in memoria per questa sessione, degrado silenzioso
    // accettabile perché non è dato autoritativo.
  }
}
