import type { Citation } from "../lib/api/types";
import { ProvenanceBadge } from "./ProvenanceBadge";
import { buildCitationHref } from "../lib/citationLink";

/**
 * Citazione completa (V2): fonte, versione, passaggio, hash breve.
 * Il testo della fonte è dato, non markup (learning-ux.md §0): reso come
 * testo semplice, senza innerHTML.
 */
export function CitationBlock({ citation }: { citation: Citation }) {
  const shortHash = citation.textHash.slice(0, 8);
  return (
    <div className="flex flex-col gap-2 rounded-md border border-neutral-200 bg-white p-3 text-sm dark:border-neutral-700 dark:bg-neutral-900">
      <ProvenanceBadge label={citation.provenance.label} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-neutral-700 dark:text-neutral-300">
        <dt className="font-medium">Fonte</dt>
        <dd>{citation.sourceTitle}</dd>
        <dt className="font-medium">Versione</dt>
        <dd>#{citation.versionNo}</dd>
        {citation.headingPath && (
          <>
            <dt className="font-medium">Sezione</dt>
            <dd>{citation.headingPath}</dd>
          </>
        )}
        <dt className="font-medium">Passaggio</dt>
        <dd>
          caratteri {citation.charStart}–{citation.charEnd}
        </dd>
        <dt className="font-medium">Hash</dt>
        <dd className="font-mono text-xs">{shortHash}…</dd>
      </dl>
      {/*
       * learning-ux.md §3 "Accesso ai contenuti di riferimento": link "Vai
       * alla fonte" verso `#/fonte/:chunkId`. Limite di contratto dichiarato
       * (vedi `lib/citationLink.ts`): il Backend non espone ancora una rotta
       * `GET` per leggere fonte/versione/chunk per id (`routes/sources.ts`
       * espone solo `POST /`), quindi il link trasporta la `Citation` già
       * ricevuta da questo schermo nell'URL stesso, invece di chiamare un
       * endpoint che non esiste. Nessuna chiamata di rete, nessun POST.
       */}
      <a
        href={buildCitationHref(citation)}
        className="self-start text-sm text-blue-700 underline underline-offset-2 dark:text-blue-400"
      >
        Vai alla fonte
      </a>
    </div>
  );
}
