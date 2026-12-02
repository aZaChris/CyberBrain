# Task 5 [AI Assistant] — Revisione architetturale

Revisore: Senior IT Architect. Perimetro: sola lettura, nessuna modifica al codice,
nessun deploy, nessun push. Data: 2026-12-02.

**Verdetto: PASS CON RISERVE.** Nessun difetto bloccante per la chiusura della Task 5.
Le riserve R1 e R2 sono precondizioni per *abilitare* un provider (non per chiudere la
task); R3–R6 sono difetti di contratto/robustezza da chiudere prima dell'esposizione
end-to-end (Task 4b); R8/R9/R12 sono debito strutturale a costo basso.

## Metodo — cosa ho eseguito e cosa ho solo letto

**Eseguito (unica esecuzione di questo giro):** scansione del grafo delle dipendenze
interne di `apps/api/src` (estrazione di tutti gli `from "./..."`, inclusi gli import
multilinea). Risultato: grafo aciclico, 39 archi, nessun arco da `src/ai/*` o
`src/search/*` verso `src/routes/*`.

**Non eseguito:** `pnpm typecheck`, `pnpm test`, `pnpm check:wrangler`. Sono stati
eseguiti dal Senior QA Engineer poco prima di questa revisione (exit 0; 11 file / 80
test) e io non ho modificato alcun file, quindi non ho ri-eseguito gli stessi comandi:
l'evidenza di verde è quella del giro QA, non una mia misura.

**Solo letto:** `src/ai/types.ts`, `src/ai/router.ts`, `src/ai/prompt.ts`,
`src/ai/providers/workers-ai.ts`, `src/ai/providers/ollama.ts`,
`src/routes/assistant.ts`, `src/routes/search.ts`, `src/search/retrieve.ts`,
`src/types.ts`, `src/index.ts`, `worker-configuration.d.ts`, `wrangler.jsonc`,
`test/ai-router.test.ts`, `CyberBrain_Constitution.md`,
`docs/assistant-task5-delivery-notes.md`.

## Decisioni architetturali confermate

1. **Il core resta operativo senza AI (principio 3).** Verificato sul grafo eseguito:
   `src/ai/*` è importato solo da `src/routes/assistant.ts`; `src/routes/search.ts` e
   tutto `src/search/*` non hanno alcun arco verso `src/ai/*`. Il layer generativo è
   additivo, non sul percorso critico di ricerca/citazioni.
2. **Nessuna dipendenza inversa dal modulo AI.** `src/ai/*` dipende solo da `./types`
   locali e da `src/types.ts` (`Env`). Nessun ciclo nel grafo.
3. **Costo zero per costruzione, non solo per convenzione.** `isEnabled()` richiede
   un'abilitazione esplicita in entrambi gli adapter (`workers-ai.ts:34-36`,
   `ollama.ts:38-40`) e `wrangler.jsonc` non dichiara né il binding `ai` né alcun
   `AI_ENABLE_*` in dev/staging/prod: `env.AI` è `undefined` anche se il flag venisse
   impostato per errore. Doppio gate indipendente, coerente con il principio 1.
4. **Routing esplicito, nessun fallback silenzioso.** Ordine candidati
   `["ollama", "workers-ai"]` (`router.ts:27`): locale prima, cloud solo se abilitato a
   mano. Ogni candidato compare in `attempted`, incluso quello saltato
   (`router.ts:59-66`), e la rotta lo propaga al client (`assistant.ts:209`,
   `assistant.ts:234`).
5. **Nessuna duplicazione del retriever né dello schema di citazione.**
   `retrieveCandidates` (`search/retrieve.ts`) è l'unica implementazione dei passi 1-6 e
   serve entrambe le rotte; `citationSchema` è definito una sola volta
   (`routes/search.ts:56-70`) e riusato dalla risposta dell'assistente
   (`assistant.ts:63`). Il contratto di provenienza di Task 4 non è stato forkato.
6. **Separazione istruzioni/dati e degradazione dichiarata.** I chunk sono delimitati e
   dichiarati non attendibili nelle istruzioni di sistema (`prompt.ts:21-33`), e senza
   provedere `answer` è `null` con `status: "degraded_no_provider"`
   (`assistant.ts:201-202`): nessun testo sintetizzato al posto di un modello assente.
7. **Nessuna chiamata AI senza evidenza.** Con `sufficiency.verdict === "insufficient"`
   la rotta esce prima del router (`assistant.ts:149-161`): risparmia la chiamata e
   impedisce una risposta senza fonti.

## Riserve e rischi

### R1 — `AiProvider` non registra una classe di costo (principio 2)
`src/ai/types.ts:71-77`. Il principio 2 richiede che *ogni provider sia registrato con
una classe di costo* e che *una classe di costo non verificata sia trattata come non
utilizzabile*. L'interfaccia espone `id`, `capabilities`, `isEnabled()`, `chat()`: la
classe di costo non è parte del contratto, quindi il router non può rifiutare un
provider la cui idoneità economica non è verificata. Oggi il rischio è dormiente (nessun
provider abilitato, nessun binding), ma il modello Workers AI dichiarato
(`workers-ai.ts:21`) è esplicitamente non verificato (`workers-ai.ts:8-13`, delivery
notes punto 2: `capability_evidence` assente): impostare il flag basterebbe a renderlo
utilizzabile.

Fix minimo (~15 righe, nessuna migrazione): aggiungere
`readonly costClass: "free_local" | "free_quota_verified" | "unverified"` e
`readonly capabilityEvidence: string | null` all'interfaccia, e far saltare il router i
provider con `costClass === "unverified"` con esito `skipped_unverified_cost`. Così il
vincolo costituzionale diventa eseguibile invece che documentale.

### R2 — nessun alert prima della degradazione, nessun contatore di quota
`router.ts:56-79`, `assistant.ts:173-188`. Il principio 2 chiede un alert visibile
*prima* di degradare; esiste solo la dichiarazione *dopo* (campo `degraded` + log
strutturato `assistant_ai_attempt`). La colonna `quota_usage_day.ai_calls` esiste dalla
Task 3 e nessuno la aggiorna (confermato nelle delivery notes, "Limiti residui"). Non
blocca la chiusura perché con zero provider abilitati non esiste quota da consumare, ma
va trattata come precondizione esplicita all'abilitazione di Workers AI, insieme a R1.

### R3 — `fallbackFrom` espone un fallback che non è avvenuto
`router.ts:77` imposta `fallbackFrom` anche sull'ultimo candidato del ciclo. Quando
tutti i candidati falliscono, la risposta degradata contiene `provider: null` e
`fallbackFrom: "workers-ai"` (`assistant.ts:206-212`): semanticamente il campo significa
"ultimo candidato fallito", non "origine del fallback" come documentato
(`router.ts:39-40`). Il comportamento è congelato da `test/ai-router.test.ts:82`, quindi
il fix tocca anche quell'asserzione. Fix: non impostare `fallbackFrom` se nessun
candidato successivo viene tentato, oppure rinominare il campo in `lastFailed`.

### R4 — la ragione pubblica della degradazione è quella dell'ultimo tentativo
`assistant.ts:191-197`. Con `ollama → quota_exhausted` seguito da
`workers-ai → skipped_disabled`, il client riceve `degraded.reason: "disabled"`: la causa
materiale (quota esaurita) scompare dal campo che la dichiara. L'informazione resta in
`attempted` e nel log, quindi è un difetto di contratto, non una perdita di dato. Fix:
usare la ragione del primo tentativo in stato `error`, oppure
`reason: "all_candidates_failed"` lasciando il dettaglio ad `attempted`.

### R5 — nessun timeout sulle chiamate provider, e un errore dichiarato ma irraggiungibile
`ollama.ts:55-68` chiama `fetch` senza `AbortSignal`; `workers-ai.ts:48` chiama
`env.AI.run` senza deadline; `router.ts:56-79` non ha un budget complessivo sui due
tentativi in serie. Conseguenza doppia: (a) `AiErrorKind "timeout"`
(`ai/types.ts:57`) è un ramo che nessun percorso può produrre — il contratto d'errore
dichiara una categoria che non esiste a runtime; (b) un endpoint Ollama raggiungibile ma
che non risponde tiene occupata la richiesta Worker fino al limite di piattaforma, con il
secondo candidato ancora da provare. Fix: `AbortSignal.timeout(ms)` negli adapter con
mappatura su `AiError("timeout", ...)`, e un budget residuo passato dal router.

### R6 — tetto di costo solo sull'output, nessun budget di input
`assistant.ts:163-170` manda al modello il `fullText` integrale di fino a 10 chunk
(`assistant.ts:43`), mentre l'adapter Ollama fissa `num_ctx: 4096` (`ollama.ts:24`,
`ollama.ts:63`). Oltre quella soglia Ollama tronca il contesto in silenzio: la risposta
verrebbe presentata con citazioni a chunk che il modello non ha letto per intero —
rilevante per i principi 4 e 5, non solo per il costo. Il tetto esiste solo sull'output
(`MAX_OUTPUT_TOKENS`, `assistant.ts:98`). Fix minimo: budget in caratteri sul contesto
con troncamento dichiarato (`warnings: ["context_truncated"]`) e citazioni limitate ai
chunk effettivamente inviati interi.

### R7 — `Env` dichiarato due volte, e la migrazione prescritta romperebbe il modulo AI
`src/types.ts:11-38` (manuale: include `AI?`, `AI_ENABLE_*`, `OLLAMA_*`, `DEV_OWNER_ID`)
e `worker-configuration.d.ts:3-7` (generato da `wrangler types`: solo `DOCS`, `DB`,
`INGEST_Q`, ambient globale, già stale perché manca `DEV_OWNER_ID` che `withPrincipal`
usa). Due problemi concreti: (a) il commento `src/types.ts:1-10` prescrive di rigenerare
i tipi e rimuovere il file manuale — eseguita alla lettera, quella migrazione
cancellerebbe le var AI e romperebbe `src/ai/*`; (b) un file che dimenticasse l'import
esplicito di `Env` prenderebbe quello globale stale e compilerebbe comunque. Fix:
dichiarare le var opzionali in `wrangler.jsonc` (così la generazione le produce) oppure
tenere un `AppEnv` che estende l'`Env` generato, e correggere la nota di migrazione.

### R8 — unica dipendenza route→route: il contratto condiviso vive in una rotta
`assistant.ts:7-13` importa `citationSchema`, `withPrincipal`, `buildSearchResults`,
`recordCitationIncomplete` e `BuiltSearchResult` da `routes/search.ts`. È il solo arco
route→route del grafo; non è un ciclo, ma il contratto pubblico di provenienza e il
middleware fail-closed di autenticazione sono raggiungibili solo attraverso il modulo
della rotta di ricerca: ogni rotta futura che cita fonti erediterà la stessa dipendenza.
La motivazione dichiarata (`search/retrieve.ts:9-13`: non rompere gli import dei test
esistenti) è un vincolo di test, non architetturale. Fix a rischio nullo quando si tocca
di nuovo l'area: estrarre `src/contracts/citation.ts` e `src/http/principal.ts`,
mantenendo i re-export da `routes/search.ts` per non toccare `search-citations.test.ts`.

### R9 — due contratti duplicati dentro il perimetro AI
`AiMessage` è ridefinito in `prompt.ts:11-14` invece di essere importato da
`ai/types.ts:18-21`: compila per tipizzazione strutturale, ma divergerebbe in silenzio se
cambiasse il set di `role` (principio 10). `aiDegradationReasonSchema`
(`assistant.ts:49-57`) riproduce `AiErrorKind` (`ai/types.ts:51-57`) più
`no_candidates`: qui la duplicazione è mitigata dal fallback a `"unavailable"`
(`assistant.ts:197`), che evita di far fallire la risposta su una categoria nuova, ma
resta una seconda fonte di verità da tenere allineata a mano.

### R10 — doppio `as never` sul confine esterno meno verificato
`workers-ai.ts:48-52`. Il controllo di tipo è annullato esattamente dove il contratto
esterno è un'ipotesi non osservata. Mitigato dal controllo runtime su `response`
(`workers-ai.ts:60-62`) e dalla cattura di ogni eccezione, ma la forma corretta è un tipo
locale della richiesta con un solo cast motivato.

### R11 — semantica di `citations` da fissare prima della UI
`assistant.ts:171` popola `citations` con tutti i chunk *inviati* al modello, non con
quelli effettivamente usati; `findUngroundedCitations` (`prompt.ts:57-67`) rileva id
citati in eccesso ma non chunk inclusi e mai usati. Per i principi 4 e 5 la differenza è
materiale a livello di interfaccia: una citazione elencata non è prova che
l'affermazione provenga da lì. Non è un difetto del codice, è un contratto da rendere
esplicito (es. `contextCitations` + `citedChunkIds` estratti dalla risposta) prima che il
frontend lo interpreti.

### R12 — `retrieval.mode` calcolato in due punti
`routes/search.ts:397` riassegna `"fts"` a mano mentre `search/retrieve.ts:188` lo
restituisce già (e `assistant.ts:155` usa quello). Quando la gamba vettoriale verrà
abilitata, `/api/search` continuerà a dichiarare `"fts"`. Fix: usare
`retrieved.retrievalMode` anche lì.

### R13 — `answer` è contenuto non attendibile e il contratto non lo dice
`assistant.ts:227` restituisce il testo del modello così com'è. Corretto a questo livello
(il server non deve interpretarlo), ma il contratto verso il frontend deve dichiarare che
`answer` va reso come testo, mai come HTML o Markdown eseguibile — altrimenti il
principio 6 verrebbe aggirato a valle, nel client.

### R14 — privilegio minimo: gli adapter ricevono tutto l'`Env`
`router.ts:43-45`, `ollama.ts:36`, `workers-ai.ts:32`. Ogni adapter riceve l'intero `Env`,
quindi anche `DB`, `DOCS` e `INGEST_Q`, di cui non ha bisogno (principio 7). Fix a costo
quasi nullo: passare una fetta tipizzata (`Pick<Env, "AI" | "AI_ENABLE_WORKERS_AI">`,
`Pick<Env, "AI_ENABLE_OLLAMA" | "OLLAMA_BASE_URL" | "OLLAMA_MODEL">`).

## Conseguenze operative

- **Per chiudere la Task 5:** niente di bloccante. R1–R14 vanno registrati come debito
  tecnico tracciato (principio 14), non risolti in questo giro.
- **Prima di abilitare un qualunque provider:** R1 e R2 (classe di costo nel contratto +
  contatore/alert di quota), oltre allo smoke test già previsto dalle delivery notes.
- **Prima della verifica end-to-end (Task 4b):** R5 e R6 (timeout e budget di input),
  perché entrambi si manifestano solo con un provider realmente raggiungibile.
- **Prima che il frontend consumi l'endpoint:** R11 e R13, che sono decisioni di
  contratto, non refactoring.
- **Quando si tocca di nuovo l'area:** R3, R4, R7, R8, R9, R12.
