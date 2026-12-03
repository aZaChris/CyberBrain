import { useEffect, useState } from "react";

/**
 * Router minimale basato su `location.hash`, senza dipendenze aggiuntive
 * (il monorepo non ha un router installato; evitiamo di aggiungerne uno
 * solo per 8 schermate). Formato: `#/segmento/param`.
 */
function parseHash(): string[] {
  const raw = window.location.hash.replace(/^#\/?/, "");
  if (raw === "") return ["studio"];
  return raw.split("/").filter(Boolean);
}

export function useHashRoute(): [string[], (path: string) => void] {
  const [segments, setSegments] = useState<string[]>(parseHash());

  useEffect(() => {
    const onHashChange = () => setSegments(parseHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = (path: string) => {
    window.location.hash = path.startsWith("/") ? path : `/${path}`;
  };

  return [segments, navigate];
}
