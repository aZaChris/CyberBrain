import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { LoadingBanner, EmptyBanner } from "../components/StateBanner";
import { parseCitationLink, type ParsedCitationLink } from "../lib/citationLink";
import type { Citation } from "../lib/api/types";

/**
 * S8 Pagina fonte (Task 8, step 3), collegata dal link "Vai alla fonte" di
 * `CitationBlock` (learning-ux.md §3 "Accesso ai contenuti di riferimento").
 *
 * Limite di contratto dichiarato (vedi `lib/citationLink.ts`): nessuna rotta
 * Backend permette di leggere fonte/versione/chunk per id, quindi questa
 * pagina non fa nessuna chiamata di rete — rende solo i campi della
 * `Citation` già ricevuta dal Backend nello schermo di provenienza e
 * trasportata nell'URL. Non mostriamo il testo verbatim del passaggio
 * perché nessuna risposta pubblica lo contiene (lo stesso limite già
 * dichiarato in `ReviewDuePage.tsx` per la risposta della flashcard):
 * dichiarato qui come stato informativo, non inventato come testo fittizio.
 *
 * Stati gestiti: caricamento (lettura dell'URL), errore (link senza dati o
 * con dati non validi/incoerenti) e successo. Nessun contenuto della fonte
 * (titolo, sezione) è trattato come markup: reso come testo React, mai
 * `dangerouslySetInnerHTML`.
 *
 * QA 2026-12-03 (correzioni in questo giro):
 * - A: un chunk con `provenance.reviewStatus === "rejected"` è un dato reale
 *   del Backend (non un link malformato) e va mostrato come tale, non con il
 *   messaggio di errore "collegamento non valido".
 * - E: titolo, hash e provenienza arrivano dall'URL del link, non da una
 *   richiesta al Backend verificata lato server: la pagina lo dichiara in
 *   chiaro, senza usare un linguaggio che suggerisca una verifica server.
 * - minore (1): dopo l'apertura da tastiera, il focus finisce sull'heading
 *   della pagina fonte, non sul `body`.
 * - minore (2): "Torna allo studio" usa `history.back()` quando disponibile,
 *   per tornare alla schermata di provenienza invece che sempre a Studio.
 *   Limite dichiarato: se la pagina fonte è stata aperta direttamente (es.
 *   ricarica diretta dell'URL, senza navigazione interna precedente), la voce
 *   di cronologia precedente non è garantita essere quella schermata; in tal
 *   caso resta il fallback `href="#/studio"`.
 */

type PageState = { status: "loading" } | { status: "ready"; result: ParsedCitationLink };

function BackToStudyLink() {
  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    // Torna alla schermata di provenienza (ripasso, quiz, revisione, ...) se
    // la cronologia del browser la contiene già, invece di andare sempre a
    // Studio. Se non c'è una voce precedente utile, l'`href` resta la
    // destinazione di fallback (navigazione reale, nessun JS necessario).
    if (window.history.length > 1) {
      e.preventDefault();
      window.history.back();
    }
  }
  return (
    <a
      href="#/studio"
      onClick={handleClick}
      className="self-start text-blue-700 underline underline-offset-2 dark:text-blue-400"
    >
      Torna allo studio
    </a>
  );
}

export function SourcePage({ chunkId }: { chunkId?: string }) {
  const [state, setState] = useState<PageState>({ status: "loading" });
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Lettura asincrona (microtask) dell'hash corrente: stesso pattern di
    // stato "loading" delle altre schermate (`useApiQuery`), anche se qui
    // non c'è una vera richiesta di rete da attendere.
    const hash = window.location.hash;
    Promise.resolve().then(() => {
      setState({ status: "ready", result: parseCitationLink(hash) });
    });
  }, [chunkId]);

  useEffect(() => {
    // QA 2026-12-03, minore (1): dopo l'apertura della fonte da tastiera
    // (Invio sul link "Vai alla fonte"), il focus deve finire su un elemento
    // significativo della pagina appena montata, non restare sul `body`.
    if (state.status === "ready") {
      headingRef.current?.focus();
    }
  }, [state.status]);

  if (state.status === "loading") return <LoadingBanner label="Apertura della fonte…" />;

  const { result } = state;

  if (result.status === "missing" || result.status === "invalid") {
    return (
      <section aria-labelledby="fonte-heading" className="flex flex-col gap-4">
        <h1
          id="fonte-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100 outline-none"
        >
          Fonte
        </h1>
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-4 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100">
          <p>Impossibile aprire questa fonte: il collegamento non contiene i dati della citazione.</p>
          <p className="text-sm">
            Limite dichiarato: non esiste una rotta del Backend per leggere una fonte/chunk per id; questa
            pagina può mostrare solo i dati di citazione già trasmessi dal link di origine.
          </p>
        </div>
        <BackToStudyLink />
      </section>
    );
  }

  if (result.status === "mismatch") {
    return (
      <section aria-labelledby="fonte-heading" className="flex flex-col gap-4">
        <h1
          id="fonte-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100 outline-none"
        >
          Fonte
        </h1>
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-4 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100">
          <p>Elemento non disponibile: il collegamento punta a un chunk diverso dai dati trasmessi.</p>
        </div>
        <BackToStudyLink />
      </section>
    );
  }

  return <SourceDetail citation={result.citation} headingRef={headingRef} />;
}

function SourceDetail({
  citation,
  headingRef,
}: {
  citation: Citation;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const shortHash = citation.textHash.slice(0, 8);
  const isOriginal = citation.provenance.label === "contenuto_originale";
  // QA 2026-12-03, difetto A: "rejected" è un valore reale di
  // `provenance.reviewStatus` (chunk citato da un item generato prima del
  // rifiuto in revisione), non un dato malformato. La mappatura
  // `provenanceLabel` del Backend non distingue "rejected" da "unverified"
  // nell'etichetta mostrata sopra: qui lo segnaliamo in più, senza inventare
  // una quinta etichetta che il Backend non definisce.
  const isRejected = citation.provenance.reviewStatus === "rejected";

  return (
    <section aria-labelledby="fonte-heading" className="flex flex-col gap-4">
      <h1
        id="fonte-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-2xl font-semibold text-neutral-900 dark:text-neutral-100 outline-none"
      >
        Fonte
      </h1>

      <ProvenanceBadge label={citation.provenance.label} />

      {isRejected && (
        <div
          role="status"
          className="flex flex-col gap-1 rounded-md border border-dashed border-amber-600 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500 dark:bg-amber-950 dark:text-amber-100"
        >
          <p>Questo chunk è stato rifiutato in revisione (reviewStatus: rejected).</p>
          <p>
            Resta citato da elementi creati prima del rifiuto: l&apos;etichetta sopra segue la mappatura del
            Backend (che non distingue &quot;rejected&quot; da &quot;unverified&quot; nel testo mostrato), ma il
            dato di rifiuto è reale e va considerato nel giudicare l&apos;affidabilità di questo passaggio.
          </p>
        </div>
      )}

      {/*
       * QA 2026-12-03, difetto E: titolo, hash e provenienza sotto arrivano
       * dall'URL del link usato per aprire questa pagina, non da una
       * richiesta verificata lato server (nessuna rotta `GET` lo permette
       * oggi). Un link costruito o modificato a mano può mostrare valori non
       * corrispondenti al chunk reale: dichiarato qui, non taciuto.
       */}
      <div className="rounded-md border border-neutral-300 bg-neutral-50 p-3 text-sm text-neutral-700 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-300">
        I dati sotto provengono dal collegamento usato per aprire questa pagina, non da una verifica del
        Backend per questo id: nessuna rotta pubblica lo permette oggi. Non trattarli come "verificati dal
        server".
      </div>

      <p className="text-sm text-neutral-700 dark:text-neutral-300">
        {isOriginal
          ? "Secondo i dati trasportati dal collegamento, questo passaggio è fonte originale: il testo proviene direttamente dal documento importato."
          : "Secondo i dati trasportati dal collegamento, questo passaggio non è fonte originale: distinguilo da un estratto o da conoscenza derivata usando l'etichetta sopra."}
      </p>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 rounded-md border border-neutral-200 bg-white p-4 text-sm text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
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
        <dt className="font-medium">Passaggio (chunk)</dt>
        <dd>
          caratteri {citation.charStart}–{citation.charEnd} (id {citation.chunkId})
        </dd>
        <dt className="font-medium">Hash</dt>
        <dd className="font-mono text-xs">{shortHash}…</dd>
        {/* QA 2026-12-03, minore: reviewStatus e sourceTrust non erano mostrati. */}
        <dt className="font-medium">Stato di revisione</dt>
        <dd>{citation.provenance.reviewStatus}</dd>
        <dt className="font-medium">Affidabilità fonte</dt>
        <dd>{citation.provenance.sourceTrust}</dd>
      </dl>

      <EmptyBanner>
        <p>Testo del passaggio non disponibile in questa pagina.</p>
        <p className="mt-1 text-sm">
          Limite dichiarato: nessuna rotta pubblica del Backend restituisce il testo verbatim di un chunk
          per id (`chunks.text` esiste in D1 ma non è mai esposto da una risposta HTTP). Questa pagina mostra
          solo i metadati di citazione già ricevuti dal Backend nello schermo di provenienza.
        </p>
      </EmptyBanner>

      <BackToStudyLink />
    </section>
  );
}
