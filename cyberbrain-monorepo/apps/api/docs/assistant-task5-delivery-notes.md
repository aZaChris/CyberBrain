# Task 5 [AI Assistant] — Note di consegna del Backend Engineer

Stato: **implementato, non eseguito**. Shell non disponibile in questa
sessione (`filesystem read confinement is unavailable on this platform`,
confermato anche su `echo hello`, stesso blocco già documentato in
`search-task4-delivery-notes.md`). **Non ho potuto lanciare `pnpm run
typecheck` / `pnpm run test`**: il codice sotto è scritto e tipizzato a
vista, non verificato da me in questo giro. L'utente deve eseguire i comandi
in fondo e riportare l'output reale prima che questa task passi a revisione
QA/Architetto.

## File creati

- `src/ai/types.ts` — `AiProvider`, `ChatRequest`/`ChatResult`, `AiError` (classificazione errori).
- `src/ai/providers/workers-ai.ts` — adapter Workers AI, **disabilitato di default** (richiede `AI_ENABLE_WORKERS_AI="true"` *e* binding `AI`).
- `src/ai/providers/ollama.ts` — adapter Ollama locale, **disabilitato di default** (richiede `AI_ENABLE_OLLAMA="true"` *e* `OLLAMA_BASE_URL`).
- `src/ai/router.ts` — `routeChat`: candidati espliciti `["ollama", "workers-ai"]` per la route `rag.answer`, nessun fallback silenzioso (ogni tentativo, anche quello saltato, è riportato in `attempted`).
- `src/ai/prompt.ts` — `buildRagMessages` (delimitazione `<documento id="...">` del contenuto non attendibile + istruzioni di sistema anti-injection), `findUngroundedCitations` (verifica a valle delle citazioni citate dal modello).
- `src/search/retrieve.ts` — `retrieveCandidates`: estrae il pool di retrieval (passi 1-6 di `search-design.md` §3/§4) da `routes/search.ts`, condiviso ora tra `/api/search` e `/api/assistant`.
- `src/db/ops-events.ts` — `recordOpsEvent`, estratto da `routes/search.ts` (stessa garanzia S10), riusato da entrambe le rotte.
- `src/routes/assistant.ts` — `POST /api/assistant`: RAG con citazioni, degradazione esplicita senza provider.
- `test/ai-providers.test.ts`, `test/ai-router.test.ts`, `test/ai-prompt.test.ts`, `test/assistant.test.ts` — unitari puri, nessuna chiamata di rete reale (`fetch`/`env.AI.run` sempre mock).

## File modificati

- `src/types.ts` — aggiunti `AI?: Ai`, `AI_ENABLE_WORKERS_AI?`, `AI_ENABLE_OLLAMA?`, `OLLAMA_BASE_URL?`, `OLLAMA_MODEL?` all'`Env` (tutti opzionali, nessun default abilitante).
- `src/routes/search.ts` — **comportamento HTTP inalterato**: i passi 1-6 (sanificazione, liste ident/fts/vec, fusione RRF, deduplica) ora delegano a `retrieveCandidates`; `recordCitationIncomplete` ora chiama `recordOpsEvent` condiviso. `buildSearchResults`/`toCitation`/`withPrincipal`/`citationSchema` restano identici e nello stesso file (i test esistenti in `test/search-citations.test.ts` li importano da lì: spostarli avrebbe rotto quei test senza beneficio).
- `src/index.ts` — montata `app.route("/api/assistant", assistant)`.

## Decisioni prese (e assunzioni da confermare)

1. **Nessuna modifica a `wrangler.jsonc`.** Non ho dichiarato il binding `ai`
   (`{"binding":"AI"}`) perché la task vincola "nessuna connessione a
   Vectorize o servizi remoti" e non ho potuto verificare in questa sessione
   se la sola dichiarazione del binding (senza mai chiamarlo) sia neutra per
   `wrangler deploy --dry-run`. **Assunzione**: finché il binding non è
   dichiarato, `env.AI` è sempre `undefined` anche se un domani
   `AI_ENABLE_WORKERS_AI` venisse impostato a `"true"` per errore — quindi
   Workers AI resta comunque inattivo per costruzione, non solo per il flag.
   **Da confermare**: aggiungere il binding `ai` in `wrangler.jsonc` è
   un'azione separata, da fare solo con approvazione esplicita (vedi skill
   llm-agent-engineering, "Azioni che richiedono conferma esplicita").
2. **Modello Workers AI (`@cf/meta/llama-3.1-8b-instruct`) e modello Ollama
   (`qwen2.5:7b`) sono dichiarati ma NON verificati con uno smoke test
   reale.** Nessuna chiamata di rete è stata fatta in questa sessione (vincolo
   della task: zero connessioni remote). Il formato esatto di
   `env.AI.run()`/della risposta Ollama è quello descritto nella skill
   `llm-agent-engineering` (`references/code-templates.md`), non osservato
   da una chiamata vera. **Prima di abilitare un provider in un ambiente
   reale**: eseguire lo smoke test della skill e aggiornare
   `capability_evidence` come richiesto dalle sue regole non negoziabili.
3. **Route unica `rag.answer`** con candidati `["ollama", "workers-ai"]` (locale
   prima, nessuna quota; Workers AI come fallback esplicito solo se
   l'utente lo abilita). Non ho creato un registro JSON esterno
   (`registry.json`) come negli esempi della skill: per una sola route e due
   provider ho preferito una configurazione inline in `router.ts`, commentata;
   se il numero di route/provider cresce, vale la pena introdurre il
   registro validato da `check_registry.py`.
4. **Nessuna chiamata AI se `sufficiency.verdict === "insufficient"`**
   (nessuna fonte): la risposta è `insufficient_sources` con `ai.attempted:
   []`. Risparmia la chiamata (costo zero) ed evita di far generare un
   modello senza alcuna evidenza. Con verdetto `weak` (es. solo un match
   identificatore, nessun hit FTS) la chiamata AI avviene comunque: le
   citazioni mostrate sono reali anche se il punteggio è debole.
5. **`findUngroundedCitations`** è un controllo *a valle*, non un blocco:
   se il modello cita un id non presente nel contesto fornito, la risposta
   viene comunque restituita con `warnings: ["ungrounded_citation"]`. Non
   riscrive né filtra il testo del modello (nessuna garanzia di correggere
   un output non valido, solo di segnalarlo — vedi skill, "non fidarsi di
   output non validato").
6. **Testo inviato al modello = `fullText` del chunk** (lo stesso campo già
   usato da `search-design.md` §8 per la copertura termini), non lo snippet
   troncato a 24 token: coerente con la scelta già fatta per Task 4 (vedi
   punto 2 di `search-task4-delivery-notes.md`).
7. **Tetto di output fisso** (`MAX_OUTPUT_TOKENS = 500`): non configurabile
   da richiesta, per avere un limite di costo prevedibile per chiamata
   (regola 9 della skill). Nessun contatore di budget giornaliero in D1 in
   questo giro (stesso stato di A8/S9-S10 per la ricerca: solo log
   strutturato `assistant_ai_attempt`, mai testo del prompt/risposta).

## Criteri di accettazione — stato

1. **Interfaccia `AiProvider` + registro + routing esplicito**: fatto (`src/ai/types.ts`, `src/ai/router.ts`).
2. **Adapter Ollama/Workers AI disabilitati di default, test con mock, nessuna rete reale**: fatto (`test/ai-providers.test.ts`, `test/ai-router.test.ts` — verificato che `fetch`/`env.AI.run` non vengono chiamati quando disabilitati).
3. **Endpoint RAG che riusa il retriever esistente, citazioni per chunk/versione, degradazione esplicita senza provider**: fatto (`src/routes/assistant.ts`, riusa `retrieveCandidates`/`buildSearchResults`/`toCitation` di Task 4 senza duplicarli).
4. **Documenti come input non attendibile nel prompt**: fatto (`src/ai/prompt.ts`, delimitatori `<documento>` + istruzioni di sistema esplicite anti-injection).
5. **`pnpm run typecheck`/`pnpm run test` verdi**: **NON VERIFICATO IN QUESTA SESSIONE** (shell non disponibile, vedi sopra). Non dichiaro questo criterio soddisfatto: serve l'esecuzione reale dell'utente.

## Cosa NON è stato toccato

- Nessuna migrazione D1 nuova: l'endpoint legge solo tramite `retrieveCandidates` (stesse tabelle di Task 4).
- Nessun collegamento a Vectorize/servizi remoti, nessun deploy, nessuna modifica fuori da `apps/api`.
- `wrangler.jsonc` non modificato (vedi decisione 1 sopra).
- Nessun segreto nel codice o nei log: nessuna chiave API è richiesta da questi due provider (Ollama locale senza auth integrata qui — esporlo in rete richiede conferma esplicita separata, vedi skill; Workers AI usa il binding del Worker, non una chiave in chiaro).

## Limiti residui

- **End-to-end non verificato**: come per Task 4, questi test unitari (Hono + D1/provider finti) non sostituiscono `wrangler dev --local` con un corpus reale e, se abilitato, un'istanza Ollama reale raggiungibile. Rientra nello scope della Task 4b già pianificata (verifica end-to-end finale) — da estendere per includere anche l'Assistente AI.
- **Nessuno smoke test reale** dei due adapter (punto 2 sopra): `capability_evidence` resta assente, i modelli dichiarati sono un'ipotesi dalla documentazione, non un fatto osservato.
- **Telemetria di costo/quota solo log-only** (punto 7 sopra): nessun contatore `ai_calls` in `quota_usage_day` aggiornato da questo endpoint, anche se la colonna esiste già nello schema (Task 3).

## Comandi da eseguire tu, in ordine, in `apps/api`

```
pnpm install
pnpm run typecheck
pnpm run test
pnpm run check:wrangler
```

Attesa (non verificata): `typecheck` senza errori; `test` con **11 file**
(i 7 di Task 4 + `test/ai-providers.test.ts`, `test/ai-router.test.ts`,
`test/ai-prompt.test.ts`, `test/assistant.test.ts`) e più test totali di
prima. Mandami l'output reale, incluso qualunque errore: senza quello
questo giro resta "scritto, non verificato".

### Per abilitare davvero un provider (azione successiva, separata)

1. Eseguire lo smoke test reale della skill `llm-agent-engineering` per la
   capability `chat` sul modello scelto.
2. Solo dopo, impostare `AI_ENABLE_OLLAMA="true"` + `OLLAMA_BASE_URL` (per
   Ollama locale) **oppure** aggiungere il binding `ai` in `wrangler.jsonc` e
   impostare `AI_ENABLE_WORKERS_AI="true"` (per Workers AI) — mai entrambi
   "per sicurezza": un solo provider abilitato alla volta finché non c'è
   evidenza di fallback testato.
