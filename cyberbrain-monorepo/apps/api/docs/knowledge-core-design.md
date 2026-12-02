# Knowledge Core — decisioni di progetto (Task 3, fase 1)

Autore: Senior IT Architect · Data: 2026-12-02 · Stato: **progetto approvabile, non implementato**
DDL normativo: [`knowledge-core-schema.sql`](./knowledge-core-schema.sql)

Questo documento vincola l'implementazione del Backend Engineer. Dove dice "invariante di servizio" significa: SQLite non lo può imporre, serve codice **più un test**.

## 0. Base di partenza osservata (non ipotesi)

Letto nel repository prima di decidere:

- `apps/api/` (Task 2): Hono + Zod, Drizzle su D1 (`drizzle(env.DB)`), binding `DB` / `DOCS` (R2) / `INGEST_Q` (Queue) in `wrangler.jsonc` per `dev`/`staging`/`prod`, migrazioni in `apps/api/migrations/`, solo tabella `healthchecks`.
- Pattern già stabilito in `src/routes/health.ts`: su dipendenza non raggiungibile **non si finge "ok"** → 503 con stato esplicito + log strutturato. Il Knowledge Core lo riusa (§7), non ne inventa un altro.
- `CyberBrain_Constitution.md` (14 principi) e `CyberBrain_Project_Discovery_Report.md` v1.1 (limiti Free verificati, rischio R2 non verificato, Vectorize fuori dal percorso critico in M1-M2).
- Limiti Free verificati al 2026-12-02 nelle skill di progetto: Workers CPU 10 ms/invocazione, D1 100.000 righe scritte/giorno e 5 M lette/giorno, 500 MB/DB, 50 query per invocazione, Queues 10.000 operazioni/giorno, Vectorize 5 M dimensioni memorizzate e 30 M interrogate/mese, Workers AI 10.000 neuroni/giorno.

## 1. Decisioni

| # | Decisione | Vincolo che la impone | Alternativa scartata e perché |
|---|---|---|---|
| **D1** | D1 è la fonte di verità; FTS5, Vectorize e grafo sono **indici derivati rigenerabili** dai chunk | Principio 13 (sostituibilità del servizio), principio 3 (core senza AI) | Vectorize come archivio primario dei chunk: perderebbe la conoscenza se il servizio cambia e non è interrogabile senza AI |
| **D2** | Provenienza a **due assi indipendenti**: `origin` (da dove viene) × `review_status` (cosa ha deciso una persona), più `sources.trust_level` sulla fonte | Principi 4 e 5: i sette livelli richiesti non sono ordinabili su un solo campo (un riassunto AI può essere approvato, una nota utente può essere non verificata) | Un unico campo `confidence`/`level`: collasserebbe "chi l'ha prodotto" con "chi l'ha validato" e renderebbe impossibile la vista "approvato" trasversale |
| **D3** | `chunks` contiene **solo testo non generato**: `CHECK (origin IN ('source_original','user_note'))`. Riassunti, affermazioni AI ed estratti vivono in `derived_items` con `derived_evidence` | Principio 5 + regola "il contenuto AI non è evidenza" | Un'unica tabella con flag: una query dimenticata avrebbe presentato testo AI come fonte citabile; qui è il DB a rifiutarlo |
| **D4** | ID chunk **deterministico** `{source_version_id}:{ordinal}`; `seq` intero solo come `content_rowid` FTS5 e mai esposto | Idempotenza del passo `chunk` con retry della coda; citazioni stabili | UUID casuale per chunk: un retry avrebbe creato duplicati o avrebbe richiesto una cancellazione preventiva |
| **D5** | Storage **indiretto**: `original_store`/`normalized_store` ∈ `r2` \| `d1_inline`. Bersaglio = R2 per originali e testo normalizzato; MVP ammesso in `d1_inline` solo per testo UTF-8 ≤ 128 KB | Rischio 2 del Discovery (R2 e metodo di pagamento non verificati, bucket da approvare) + principio 1 | (a) Attendere l'approvazione R2: bloccherebbe l'intera Task 3. (b) Solo D1 con base64 dei binari: spreca il budget 500 MB e nega lo scopo di R2 |
| **D6** | Il **dominio sta nei dati**: `identifier_schemes`, `concept_types`, `relation_types` sono registri con seed Cyber Security; il DDL non nomina CVE, ATT&CK o altro | Principio 12 (architettura indipendente dal dominio) | `CHECK (scheme IN ('CVE',...))`: ogni nuovo schema di identificatori avrebbe richiesto una migrazione dello schema |
| **D7** | Vettoriale **opzionale e tracciato a parte**: `indexed_fts_at` (pronto) vs `indexed_vector_at` (arricchito); `embed` è un job che può restare `skipped` | Principio 3 + cap Vectorize (§5) | `status='embedding'` obbligatorio nel ciclo di vita: il documento resterebbe "non pronto" senza AI |
| **D8** | Allerta di quota **misurata** in D1 (`quota_usage_day`) ed eventi in `ops_events` append-only; soglie 60/85/95 % | Principio 2 (alert prima della degradazione, nessun fallback a pagamento) | Solo log su Workers Logs: non interrogabile dall'app, nessuna soglia, nessun alert *prima* dell'esaurimento |
| **D9** | Nessuna tabella `answer_log`/`eval_runs` in questa migrazione | Principio 10 (minimalismo): appartengono a Task 4 (Search/RAG) e senza consumatore sarebbero codice morto | Creare tutto subito: tabelle non usate che vincolano senza essere verificate |
| **D10** | Etichetta di provenienza calcolata da una **funzione pura** condivisa (`provenanceLabel`, `apps/api/src/db/provenance.ts`), non da una vista SQL. Mappatura **confermata** (biiezione `origin × reviewStatus`, `sourceTrust` resta un campo parallelo non piegato nell'etichetta): `source_original`+`unverified` → `contenuto_originale`; `source_original`+`approved` → `conoscenza_approvata`; `user_note`+`unverified` → `suggerimento_non_verificato`; `user_note`+`approved` → `nota_utente` | Quota D1 (righe *scansionate*): una vista UNION su `chunks`+`derived_items` moltiplica le righe lette per ogni elenco. La mappatura a 4 etichette è stata proposta dal Backend Engineer in Task 4 (`search-design.md` §6) perché D10 ne fissava solo il meccanismo, non il contenuto; qui viene confermata come decisione di progetto, coperta da `test/provenance.test.ts` | Vista SQL `provenance_levels`: più elegante, ma paga letture su ogni query di lista. Lasciare la mappatura non definita: un'interfaccia avrebbe dovuto inventarla senza una decisione scritta |

## 2. I sette livelli della Constitution → dove stanno nel dato

| Livello (principio 5) | Rappresentazione | Tabella |
|---|---|---|
| Contenuto originale | `origin='source_original'` | `chunks` |
| Estratto | `origin='source_extract'` + `quote_char_start/end` dentro `chunks.text` | `derived_items` + `derived_evidence` |
| Riassunto generato | `origin='ai_summary'`, `model` obbligatorio | `derived_items` |
| Affermazione del modello | `origin='ai_claim'` (anche su archi) | `derived_items`, `edges` |
| Nota dell'utente | nota autonoma = fonte `kind='note'` → chunk `origin='user_note'`; annotazione legata a evidenze = `derived_items.origin='user_note'` | `sources`/`chunks` oppure `derived_items` |
| Conoscenza approvata | `review_status='approved'` (qualunque origine) + `reviewed_by`/`reviewed_at` | tutte |
| Suggerimento non verificato | `review_status='unverified'` (default di tutto ciò che entra) | tutte |

`sources.trust_level` è un terzo asse e riguarda la **fonte**, non il contenuto: un documento importato nasce `untrusted` e nessun contenuto del documento può cambiarlo (principio 6). Solo una rotta autenticata guidata dall'utente scrive `trust_level` e `review_status`: nessun percorso che coinvolge un modello ha il permesso di scriverli (principio 7).

Funzione pura condivisa (implementazione Backend, con test tabellare):
`provenanceLabel({ origin, reviewStatus, sourceTrust }) → uno dei sette livelli`. Finché il consumatore è solo l'API vive in `apps/api/src/db/provenance.ts`; quando arriva il frontend (Task 6) si estrae in `packages/shared` — non prima (principio 10).

## 3. Chunking dichiarato

| Parametro | Valore iniziale | Motivazione |
|---|---|---|
| Unità base | sezione sotto un titolo Markdown (`#`…`######`), `heading_path` conservato | il titolo è il contesto minimo che rende il chunk autosufficiente e citabile |
| Dimensione obiettivo | ~1.200 caratteri | compromesso tra precisione della citazione e numero di chunk (§5: il cap Vectorize è un cap sul **numero di chunk**) |
| Dimensione massima | 1.800 caratteri (~450 token) | oltre questa soglia la citazione diventa un'intera pagina e la frase rilevante non è più individuabile |
| Dimensione minima | 300 caratteri: sezioni più corte vengono unite alla successiva | evita migliaia di chunk-titolo che consumano scritture D1 e dimensioni Vectorize senza contenuto |
| Sovrapposizione | ~120 caratteri (10 %) **solo** quando si spezza dentro un paragrafo; nessuna tra sezioni distinte | l'overlap serve a non tagliare una frase a metà, non a duplicare testo |
| Mai spezzare | blocchi di codice recintati, tabelle entro la dimensione massima, elenchi numerati di procedura | spezzarli produce chunk non eseguibili/non leggibili e citazioni fuorvianti; se enormi si spezza per righe ripetendo l'intestazione |
| Offset | `char_start`/`char_end` sul **testo normalizzato** (NFC, `\n`, sillabazione PDF rimossa), lunghezza registrata in `normalized_chars` | le citazioni sono verificabili solo rispetto a un testo stabile e archiviato |
| Ripresa | `ingestion_jobs.cursor` = offset raggiunto; un messaggio chunka al massimo ~200 KB di testo | limite CPU 10 ms per invocazione: un documento grande = più messaggi, mai un lavoro unico |

I numeri sono un **punto di partenza da tarare** sul golden set in Task 4 (soglia proposta nel Discovery: recall@5 ≥ 0,7). Nessuna modifica ai parametri senza misura prima/dopo.

`context_text` (contextual retrieval) resta **NULL nell'MVP**: costa una chiamata al modello per chunk (principio 1) e non è citabile. La colonna esiste perché attivarlo in seguito non deve richiedere una migrazione.

## 4. Contratto Ingestione ↔ Knowledge Core

### 4.1 Ingresso (rotta HTTP, validazione Zod al confine)

`POST /api/sources` — `multipart/form-data` (file) oppure JSON (`url`, `note`).

- Entra: `title`, `kind` ∈ `file|url|note`, `canonicalUri?`, contenuto (file ≤ 128 KB testo in MVP, vedi D5), `mimeType`.
- Rifiuto immediato (4xx, nessun messaggio accodato): mime non supportato, dimensione oltre limite, `owner_id` assente.
- Byte identici già presenti (`UNIQUE (source_id, content_hash)`): `200 { duplicate: true, sourceId, versionId }`, nessun lavoro.
- Stessa `canonical_uri` dello stesso owner: **nuova versione** (`version_no + 1`), non nuova fonte.
- Accettato: `201 { sourceId, versionId, status: "pending" }`, originale salvato (R2 o `inline_blobs`), un messaggio accodato.

### 4.2 Messaggio di coda (solo id, mai contenuto)

```ts
{ v: 1, sourceVersionId: string, step: "extract"|"scan"|"chunk"|"index"|"embed"|"graph", cursor?: number }
```

Validato con Zod nel consumer; messaggio non conforme o `step` sconosciuto → `ops_events(level='error', code='bad_message')` e job `failed`, nessuna eccezione non gestita. Dimensione attesa < 1 KB. Il contenuto del documento **non** entra mai nel messaggio (principio 6).

### 4.3 Passi e idempotenza

| Passo | Legge | Scrive | Fallimento |
|---|---|---|---|
| `extract` | originale (R2/inline) | testo normalizzato, `normalized_chars`, `status='scanning'` | `failed` + `failure_code` (`unsupported_mime`, `needs_ocr`, `extract_failed`) |
| `scan` | testo normalizzato | `injection_risk` | `high` → `status='quarantined'`, `ops_events(code='quarantined')`, pipeline interrotta |
| `chunk` | testo normalizzato + `cursor` | righe `chunks` (FTS via trigger), `cursor` avanzato | retry: `UNIQUE (source_version_id, ordinal)` + upsert su `chunks.id` deterministico ⇒ nessun duplicato |
| `index` | chunk | `chunk_identifiers`, `concept_mentions`, `indexed_fts_at`, `status='indexed'` ⇒ **documento pronto** | retry idempotente (chiavi primarie composte) |
| `embed` (opzionale) | chunk nuovi per `text_hash` | `embedding_model`, `vector_id`, `indexed_vector_at` | quota AI esaurita → `state='skipped'` + `ops_events(code='vector_degraded')`; lo stato del documento **non** regredisce |
| `graph` (opzionale) | chunk + menzioni | `concepts`/`edges` sempre `review_status='unverified'` | rinviabile senza conseguenze sul retrieval |

Riuso tra versioni: i chunk con `text_hash` invariato riusano l'embedding della versione precedente (risparmio quota). I chunk della versione precedente passano a `is_current=0` **solo dopo** che la nuova versione è `indexed`; la precedente diventa `superseded`.

### 4.4 Stati del documento (visibili all'utente)

| `status` | Significato per l'utente | Ricercabile |
|---|---|---|
| `pending` | importato, in attesa di elaborazione | no |
| `extracting` / `scanning` / `chunking` / `indexing` | in elaborazione | no |
| `indexed` | **pronto** (ricerca testuale e citazioni disponibili, con o senza vettoriale) | sì |
| `failed` | errore dichiarato con `failure_code` | no |
| `quarantined` | contenuto sospetto isolato, richiede revisione umana | no (principio 6) |
| `superseded` | sostituito da una versione più recente; resta citabile per le risposte già date | solo storicamente |

### 4.5 Uscita verso Search/RAG (Task 4)

Il Knowledge Core espone chunk e provenienza; **non** costruisce risposte. Una citazione è un record costruito da D1, mai dal modello, e contiene: `sourceId`, `sourceTitle`, `versionId`, `versionNo`, `chunkId`, `charStart`, `charEnd`, `headingPath`, `pageStart/End`, `textHash`, `acquiredAt`, `provenance` (`origin` + `reviewStatus` + `sourceTrust`). Se uno di questi campi manca, il contenuto non si mostra come conoscenza (principio 4).

## 5. Storage: conferma su R2 con una riserva

**Confermato**: R2 per il binario originale immutabile e per il testo normalizzato; D1 per metadati, chunk, provenienza e grafo. Motivo: gli originali sono immutabili, grandi e non interrogabili — tenerli in D1 consuma il budget di 500 MB/DB che serve ai chunk e agli indici, mentre gli offset dei chunk richiedono un testo normalizzato stabile e rileggibile.

**Riserva operativa (D5)**: il bucket R2 non è creato e il Discovery segna come non verificato se l'account richieda un metodo di pagamento. Finché l'utente non approva la creazione del bucket, l'MVP accetta solo testo/Markdown ≤ 128 KB con `original_store='d1_inline'`. I binari (PDF) restano rifiutati con `failure_code='unsupported_mime'`: coerente con M2 del Discovery, che rinvia il PDF a una fase successiva.

Vectorize: indice derivato, dietro feature flag, rigenerabile dai chunk (`embedding_model` registrato). Nessun indice creato in questa fase.

## 6. Impatto sulle quote (stima dichiarata, non misurata)

Documento di riferimento: 48 KB di testo normalizzato ⇒ ~40 chunk da 1.200 caratteri.

| Voce | Stima per documento | Base del calcolo |
|---|---|---|
| Righe scritte D1 | **~500-750** | 40 chunk × ~7 (riga + indici/unique) + trigger FTS (≥1 riga/chunk, **non misurato**) + ~20 identificatori + 6 job con aggiornamenti + upsert di quota |
| Operazioni Queues | ~18 | 6 messaggi × ~3 operazioni |
| Spazio D1 | ~150 KB | testo chunk (48 KB) + indici + FTS; con `d1_inline` si aggiunge l'originale (~48 KB) |
| Dimensioni Vectorize | 30.720 | 40 chunk × 768 dimensioni |

Conseguenze dirette:

- **D1 scritture**: 100.000/giorno ÷ ~600 ⇒ **~160 documenti/giorno** teorici; con l'alert all'85 % il limite operativo dichiarato per l'MVP è **100 documenti/giorno**. È il collo di bottiglia dell'ingestione, non Queues (~550 doc/giorno).
- **D1 spazio**: 500 MB ÷ ~150 KB ⇒ ~3.300 documenti (~2.000 se gli originali stanno in `d1_inline`).
- **Vectorize**: 5 M dimensioni ÷ 768 ⇒ ~6.500 chunk ⇒ **~160 documenti** indicizzabili semanticamente. Decisione conseguente: il vettoriale si applica **solo alle fonti approvate o prioritarie**, FTS5 copre tutto il corpus. Questo è un vincolo di prodotto, non un dettaglio: va detto all'utente nell'interfaccia.

La stima delle righe scritte va **sostituita con una misura** su un documento reale (`meta.rows_written`) prima di dichiarare la Task 3 completa.

## 7. Allerta prima della degradazione (principio 2)

| Soglia su `d1_rows_written` del giorno | Comportamento |
|---|---|
| ≥ 60 % | `ops_events(level='warning', code='quota_warning')` + log strutturato |
| ≥ 85 % | `ops_events(level='alert', code='quota_alert')`: alert visibile, l'utente può intervenire |
| ≥ 95 % | nuove ingestioni rifiutate con `503 { status: "ingestion_paused", reason: "d1_write_quota" }` e `ops_events(code='ingestion_stopped')`. **Ricerca, citazioni e lettura restano operative** (principio 3) |

Regole: nessuna commutazione automatica verso un servizio fatturabile, in nessun punto (principio 2). La quota AI esaurita degrada il solo arricchimento vettoriale (`vector_degraded`), mai la ricerca testuale. Ogni degradazione produce un evento interrogabile, non solo una riga di log. `ops_events.detail` contiene numeri e soglie, mai contenuto di documenti o prompt (principio 8).

## 8. Invarianti da coprire con test (criteri di accettazione implementativi)

| # | Invariante | Come si verifica |
|---|---|---|
| I1 | Nessun contenuto AI in `chunks` | `INSERT` con `origin='ai_summary'` deve fallire (CHECK) |
| I2 | Ogni chunk ha versione e offset | colonne NOT NULL + `CHECK (char_end > char_start)` |
| I3 | FTS5 coerente con `chunks` | insert → `MATCH` lo trova; delete → non lo trova più |
| I4 | Un `ai_claim` senza evidenza non è mai mostrato come fatto | invariante di servizio: query di lettura + test |
| I5 | `source_extract` verbatim | `body` == `substring(chunks.text, quote_char_start, quote_char_end)` verificato in scrittura; test con estratto alterato → rifiuto |
| I6 | `trust_level`/`review_status` scrivibili solo da azione utente autenticata | test: percorso di ingestione/AI che prova a scriverli → rifiuto |
| I7 | Isolamento per `owner_id` | test cross-owner su chunk, derived item e grafo → rifiuto |
| I8 | Reingest degli stessi byte non duplica | secondo `POST` → `duplicate: true`, nessun nuovo `source_version` |
| I9 | Nessun buco di servizio sulle versioni | `is_current=0` sui vecchi chunk solo dopo `status='indexed'` della nuova |
| I10 | Cancellazione per fonte | delete fonte → chunk, FTS, identificatori, menzioni ed evidenze spariscono; vettori cancellati per id |

Preflight invariato dalla Task 2 (`pnpm typecheck`, `pnpm test`, `pnpm check:secrets`, `pnpm check:wrangler`) **più**: `wrangler d1 migrations apply cyberbrain-dev --local` con exit 0 e le migrazioni 0002-0004 applicate.

## 9. Mappatura Drizzle

| Oggetto | Dove |
|---|---|
| `sources`, `source_versions`, `inline_blobs`, `chunks`, `chunk_identifiers`, `derived_items`, `derived_evidence`, `concepts`, `concept_aliases`, `concept_mentions`, `edges`, `edge_evidence`, `ingestion_jobs`, `quota_usage_day`, `ops_events`, registri | `src/db/schema.ts` (Drizzle, `sqliteTable`), migrazione generata con `db:generate` |
| `chunks_fts` + 3 trigger | **SQL manuale** in `migrations/0003_knowledge_core_fts.sql`: drizzle-kit non modella le tabelle virtuali FTS5 |
| Seed dei registri | `migrations/0004_seed_registries.sql` |
| Ricerca FTS | SQL grezzo parametrizzato (`prepare().bind()`), query utente sempre passata da una funzione di sanificazione prima di `MATCH` |
| Enum | tipi TS esportati da `schema.ts` (`text("origin", { enum: [...] })`), un solo punto di verità con i CHECK SQL |

Transazioni: usare `db.batch([...])` (non `db.transaction()`, non verificato su D1). Restare sotto 50 query per invocazione: l'inserimento dei chunk va in batch, non una query per chunk.

## 10. Punti aperti e non verificati

Dichiarati perché in questa sessione **la shell non è disponibile** (`filesystem read confinement is unavailable on this platform`): nessun comando è stato eseguito, nessuno schema è stato applicato. Tutto ciò che segue va chiuso con evidenza locale, non per assunzione.

| Punto | Perché conta | Come chiuderlo |
|---|---|---|
| FTS5 e trigger su D1 | se D1 non accetta la tabella virtuale o i trigger, cambia il piano di ricerca | applicare 0002-0004 in locale (`wrangler d1 migrations apply --local`) e inserire/cancellare un chunk di prova |
| Nome dei campi `meta.rows_written` / `rows_read` | la misura di quota di §6-7 si basa su quei campi | documentazione D1 + una query reale in locale |
| Write amplification dei trigger FTS | la stima "~600 righe/documento" può essere sbagliata di un fattore 2-3 | misurare `rows_written` su un documento reale e aggiornare §6 |
| `PRAGMA foreign_keys` su D1 | se le FK non sono imposte, la cancellazione a cascata (I10) va fatta in codice | test di cancellazione a cascata in locale |
| R2: metodo di pagamento e comportamento oltre soglia | decide se l'MVP può usare `r2` o resta su `d1_inline` | verifica nel dashboard dell'utente + conferma esplicita (azione che richiede approvazione) |
| Vectorize nel Free in pratica | l'indice derivato è pianificato ma non provato | `wrangler vectorize create` su un indice di prova, **dopo approvazione** |
| Modello di embedding (lingua, dimensioni) | fissa il cap di §6 e `embedding_model` | tabella delle capability nella Task AI layer, con test di fumo; nessuna scelta presa qui |
| Estrazione PDF (`env.AI.toMarkdown`) | è Workers AI, quindi quota e principio 1 | fuori dall'MVP: PDF rifiutato finché non è approvato e misurato |
| Politica sui contenuti sensibili (campioni di malware, dati riservati) | rischio 8 del Discovery, non risolto da questo schema | decisione di prodotto prima di abilitare import non controllati |

## 11. Cosa deve fare il Backend Engineer (passo successivo)

1. `src/db/schema.ts` dalle sezioni 1-3 e 5-9 del DDL; `pnpm db:generate` → `0002_knowledge_core.sql`; confronto con il DDL.
2. `0003_knowledge_core_fts.sql` (FTS5 + trigger) e `0004_seed_registries.sql` scritti a mano; ordine di creazione dei registri rispettato.
3. `POST /api/sources` + consumer di coda con i passi `extract`/`scan`/`chunk`/`index` (embed e graph rinviabili), funzione `provenanceLabel`, contatori di quota e `ops_events`.
4. Test degli invarianti I1-I10 e misura reale delle righe scritte su un documento campione, riportata in §6.
