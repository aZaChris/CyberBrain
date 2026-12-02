# Task 4 [Search] — Note di consegna del Backend Engineer

Stato: **implementato, non eseguito**. Shell non disponibile in questa sessione
(`filesystem read confinement is unavailable on this platform`, verificato
provando `node -v`/`pnpm -v` — stesso blocco dei dispatch precedenti).
L'utente deve eseguire i comandi di verifica indicati in fondo.

## File creati

- `src/search/fts-query.ts` — `toFtsQuery`, `extractIdentifiers`, `computeTermCoverage`, `coverageTerms` (funzioni pure, R4).
- `src/search/rrf.ts` — `fuseRrf`, `dedupeByKey` (R10).
- `src/search/thresholds.ts` — `evaluateSufficiency` (R8).
- `src/search/fts.ts` — SQL parametrizzato per le liste `ident`/`fts` (§4.1/§4.3), `parseHighlightedSnippet` (R7), `loadIdentifierSchemes`.
- `src/search/vector.ts` — `VectorRetriever`, `DisabledVectorRetriever` (nessuna chiamata a Vectorize).
- `src/db/provenance.ts` — `provenanceLabel` (vedi "Punto aperto" sotto).
- `src/routes/search.ts` — `POST /api/search`, Zod di §5, `withPrincipal`.
- `test/fts-query.test.ts`, `test/rrf.test.ts`, `test/thresholds.test.ts`, `test/provenance.test.ts`, `test/search.test.ts` — unitari puri + percorsi Hono senza D1 reale (401/400/503).

## File modificati

- `src/index.ts` — montata la rotta `app.route("/api/search", search)`.
- `src/types.ts` — aggiunto `DEV_OWNER_ID?: string` all'`Env`.
- `wrangler.jsonc` — aggiunto `"vars": { "DEV_OWNER_ID": "dev-owner-local" }` **solo** sotto `env.dev` (staging/prod restano senza, quindi 401 per costruzione).

## Scostamenti dal design (da confermare)

1. **`provenanceLabel` (D10) non esisteva.** `search-design.md` §6 la cita come
   "funzione pura condivisa (D10 del Knowledge Core)", ma né
   `knowledge-core-design.md` né altro file del repo la definiscono (verificato
   con grep, nessun risultato). L'ho implementata come biiezione
   `origin × reviewStatus` (vedi commento in `src/db/provenance.ts`): è la mia
   interpretazione, non una decisione già presa. **Va confermata
   dall'Architetto/dall'utente prima che un'interfaccia la mostri a un utente
   reale**, perché il testo delle 4 etichette è un prodotto di dominio.
2. **Copertura dei termini calcolata sul testo integrale del chunk**
   (`c.text`, aggiunto alla SELECT), non solo sullo snippet troncato a 24
   token. Il design dice "testo del primo risultato" senza specificare se
   intende lo snippet o il chunk; ho scelto il chunk perché lo snippet tronca
   a 24 token e darebbe una copertura falsamente bassa su chunk lunghi.
3. **Telemetria di quota (S9/S10) non implementata come upsert su
   `quota_usage_day`.** Il nome del campo `meta.rows_read` di D1 è dichiarato
   non verificato dal design stesso (A8). Ho implementato solo un log
   strutturato (`console.info({msg:"search_rows_read", ...})`) con i numeri
   letti da `result.meta`, utile per `wrangler tail`, ma **non** l'upsert con
   il gate al 95% di `d1_rows_written` descritto in S10. Chiudere A8 prima di
   implementare S10 per intero.
4. **`matchedBy: "fts_heading"`** è derivato con un controllo testuale
   (`headingPath` normalizzato contiene uno dei termini sanificati), non da
   una seconda chiamata a `snippet()` sulla colonna 1: il design non specifica
   il meccanismo esatto. È un'approssimazione ragionevole ma non identica a
   "quale colonna ha contribuito al punteggio bm25 pesato".

## Cosa NON è stato toccato (come richiesto)

- Nessuna migrazione nuova: lo schema esistente (0001→0004) basta per questa
  rotta.
- Nessuna risorsa remota creata (Vectorize resta non istanziato, S1).
- `derived_items`/`derived_evidence` non sono mai letti da `src/routes/search.ts`.

## Comandi da eseguire tu, in ordine, in `apps/api`

Preflight dichiarato dal design (§11): typecheck, test, wrangler dry-run.
**Non lanciare `db:generate`** (regola fissata in
`docs/migrations-known-limitation.md`): questa task non tocca lo schema.

```
pnpm --filter @cyberbrain/api run typecheck
pnpm --filter @cyberbrain/api run test
pnpm --filter @cyberbrain/api run check:wrangler
```

Se `typecheck` segnala un conflitto sui tipi di `D1Database`/`D1Result.meta`
(dipende dalla versione di `@cloudflare/workers-types` installata — non
verificabile da questa sessione), è il punto A8: il codice in `fts.ts` legge
`meta.rows_read` con un cast defensivo (`extractRowsRead`), non assume la
proprietà tipizzata.

### Verifica end-to-end con `wrangler dev --local` (non sostituita dai test unitari)

I test in `test/search.test.ts` usano un binding D1 finto (stesso pattern di
`test/health.test.ts`): coprono solo 401/400/503, **non** le invarianti
R1-R11 del design, che richiedono righe reali. Per verificarle davvero:

1. Avvia `pnpm --filter @cyberbrain/api run dev` (o `wrangler dev --local`) in un terminale.
2. Popola un corpus minimo con `wrangler d1 execute cyberbrain-dev --local --command "..."` (stesso pattern già usato per I3): almeno 1 riga in `sources`/`source_versions` (`status='indexed'`) e 2-3 chunk con testo contenente una parola chiave univoca, uno con `review_status='rejected'`.
3. Chiama la rotta, es.:
   ```
   curl -X POST http://127.0.0.1:8787/api/search -H "content-type: application/json" -d "{\"q\":\"PAROLA_UNIVOCA\"}"
   ```
4. Verifica a mano: il chunk `rejected` non compare (R3); un secondo `owner_id` diverso da `DEV_OWNER_ID` non vede nulla (R1, richiede un secondo set di righe); lo snippet non contiene markup anche se il testo del chunk include `<b>`/`&` letterali (R7).
5. Riporta a me/all'Architetto gli output reali: senza quelli la Task 4 resta "implementata, non verificata", stesso stato con cui ho dovuto consegnare la Task 3 prima della tua verifica reale.

Mandami gli output di 1-4 (incluso eventuali errori di `typecheck`/`test`):
chiudo i punti aperti sopra solo con quell'evidenza.

## Aggiornamento 2026-12-02 — chiusura criteri di accettazione residui

Decisione utente ricevuta: **la ricerca vettoriale resta disabilitata per
ora** (`DisabledVectorRetriever`). Nessuna implementazione Vectorize in
questo giro, come già previsto da S1. Shell **non disponibile** anche in
questa sessione (stesso errore `filesystem read confinement is unavailable
on this platform`, verificato riprovando `node -v`): il codice sotto è
scritto e tipizzato a vista, **non eseguito** da me. L'utente deve lanciare
i comandi in fondo e riportare l'output reale.

### File modificati

- `src/routes/search.ts` — estratta la costruzione dei risultati (passo 7)
  in `buildSearchResults` (funzione pura a parte l'hook
  `onCitationIncomplete`), esportata insieme a `toCitation`/`matchesHeading`
  per essere testabile senza D1/Hono. Comportamento HTTP **inalterato**: la
  rotta chiama la stessa funzione con gli stessi dati di prima.
- `src/db/provenance.ts` — commento di intestazione aggiornato: D10 non è
  più un punto aperto (vedi sotto), la mappatura resta quella già
  implementata e testata.
- `docs/knowledge-core-design.md` §1 — **D10 estesa**: la riga ora include
  la mappatura a 4 etichette (prima assente: D10 fissava solo "funzione
  pura, non vista SQL"), promossa da interpretazione del Backend a
  decisione di progetto confermata. Nessuna riga nuova, nessuna rinumerazione.
- `docs/search-task4-delivery-notes.md` — questa sezione.

### File creati

- `test/search-citations.test.ts` — test dedicati ai 3 criteri richiesti:
  1. **Citazione per chunk**: `chunk_id` + posizione nel documento
     (`charStart`/`charEnd`/`headingPath`/`pageStart`/`pageEnd`).
  2. **Versione della fonte in ogni citazione**: `sourceId` (document_id),
     `versionId`/`versionNo` (version/revision), `textHash` (hash) — nessuna
     migrazione D1 necessaria: questi campi esistono già in `chunks`/
     `source_versions` (schema 0001→0004) e la query di `fts.ts`/`BASE_SELECT`
     li seleziona già.
  3. **`provenanceLabel`/D10**: verificata via `toCitation` con più
     combinazioni origin×reviewStatus (oltre ai test unitari già esistenti
     in `test/provenance.test.ts`), coerenti con la mappatura ora confermata
     in D10.
  4. **Casi "versione assente"** (`versionNo`/`acquiredAt` mancante →
     citazione scartata, `warnings:["citation_incomplete"]`, hook invocato
     col solo `chunk_id`) e **"chunk non trovato"** (id della fusione senza
     riga idratata → scarto silenzioso, nessun warning, hook non invocato —
     caso oggi irraggiungibile a runtime perché `vec` è sempre vuota, ma
     garantito dal test perché diventa raggiungibile non appena la gamba
     vettoriale verrà accesa, senza bisogno di aggiornare questo test).
- `test/search.test.ts` — aggiunto un test end-to-end (Hono + D1 finto) che
  verifica che la risposta dichiari `retrieval.mode:"fts"` e
  `retrieval.degraded:[{component:"vector",reason:"disabled"}]`: la
  decisione utente di tenere il vettoriale disabilitato è visibile nel
  contratto HTTP, non solo nel codice.

### Cosa NON è stato toccato

- Nessuna migrazione D1: i campi richiesti per citazione/versione esistono
  già (verificato leggendo `src/db/schema.ts` e `src/search/fts.ts`); non
  propongo una migrazione perché non ne ho trovato la necessità, non perché
  l'ho saltata.
- Telemetria di quota (S9/S10, A8) — resta log-only, come nel giro precedente.
- Nessun collegamento Vectorize/Workers AI, nessun deploy, nessuna
  migrazione `--remote`.

### Comandi da eseguire tu, in ordine, in `apps/api`

```
pnpm install
pnpm run typecheck
pnpm run test
pnpm run check:wrangler
```

Se PowerShell blocca `pnpm` per execution policy, usa `pnpm.cmd` al posto di
`pnpm`. Attesa (non verificata): `typecheck` senza errori, `test` con **7
file** (i 6 di prima + `test/search-citations.test.ts`) e più di 40 test
totali (quelli di prima + i nuovi su citazioni/degradazione). Mandami
l'output reale, incluso qualunque errore: senza quello i punti di questo
giro restano "scritti, non verificati", come i precedenti.
