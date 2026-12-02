# Search & citazioni — decisioni di progetto (Task 4)

Autore: Senior IT Architect · Data: 2026-12-02 · Stato: **design, non implementato**
Vincola: [`knowledge-core-design.md`](./knowledge-core-design.md) (approvato), `src/db/schema.ts` e `migrations/0001`→`0004` (applicate in locale, exit 0).

In questa sessione **la shell non è disponibile** (`filesystem read confinement is unavailable on this platform`): nessun comando eseguito, nessuna risorsa creata, nessuna migrazione. Tutto ciò che è marcato *non verificato* va chiuso con evidenza locale.

## 0. Base osservata (non ipotesi)

Letto nel repository prima di decidere:

- `chunks` ha `seq` (autoincrement, `content_rowid` FTS), `id` testuale deterministico, `source_version_id`, `source_id`, `owner_id`, `ordinal`, `heading_path`, `page_start/end`, `char_start/end`, `text`, `context_text` (NULL nell'MVP), `text_hash`, `origin` ∈ `source_original|user_note`, `review_status` ∈ `unverified|approved|rejected`, `embedding_model`, `vector_id`, `is_current`.
- `chunks_fts` (`migrations/0003`): colonne **nell'ordine** `text`, `heading_path`, `context_text`; `content='chunks'`, `content_rowid='seq'`, `tokenize='unicode61 remove_diacritics 2'`; 3 trigger (insert/delete/update). Invariante I3 **verificata in locale** (insert → `MATCH` trova, delete → `MATCH` vuoto) e `PRAGMA foreign_keys` = 1.
- `chunk_identifiers(chunk_id, scheme, value)` con PK composta e `idx_ident_lookup (scheme, value)`; registro `identifier_schemes` con `pattern` (seed `0004`: CVE, CWE, CAPEC, ATTACK, CPE, RFC) → **il dominio sta nei dati** (decisione D6 del Knowledge Core).
- `source_versions.status` ∈ `pending…indexed|failed|quarantined|superseded`; `indexed_fts_at` vs `indexed_vector_at` separati (D7).
- Pattern API esistente (`src/routes/health.ts`): Zod al confine, 400 su input non valido, **503 esplicito** su dipendenza non raggiungibile (`{status:"degraded", db:"unreachable"}`) + log strutturato. Nessuna autenticazione esiste ancora (§5.1).
- Nessuna tabella `answer_log`/`retrieval_run` (D9, volutamente).
- Limiti Free rilevanti: Workers CPU 10 ms/invocazione, D1 50 query per invocazione, 5 M righe lette/giorno, 100.000 scritte/giorno, Vectorize 5 M dimensioni memorizzate e 30 M interrogate/mese, Workers AI 10.000 neuroni/giorno.

## 1. Decisioni

| # | Decisione | Vincolo che la impone | Alternativa scartata e perché |
|---|---|---|---|
| **S1** | L'MVP di Task 4 parte **solo con FTS5 + percorso identificatori**. Vectorize resta dietro feature flag, non implementato oltre l'interfaccia del provider | §2: il cap Free copre ~160 documenti su una capacità D1 di ~3.300 ⇒ la gamba vettoriale coprirebbe < 5 % del corpus; modello di embedding non ancora scelto con capability verificate; Vectorize nel Free non ancora provato (richiede approvazione utente per creare l'indice) | Hybrid completo subito: la ricerca diventerebbe dipendente da quota AI (viola principio 3) e darebbe recall non uniforme — una risposta diversa a seconda che il documento sia stato "scelto" per l'embedding, senza che l'utente lo sappia |
| **S2** | La **fusione RRF esiste dal primo giorno**, già con due liste (`ident`, `fts`). Il vettoriale sarà una terza lista, non un nuovo motore | Il contratto di risposta e l'ordinamento non devono cambiare quando arriva il vettoriale (principio 13, sostituibilità) | Ordinamento diretto per `bm25` nell'MVP: all'arrivo del vettoriale cambierebbero query, ordinamento e formato di risposta ⇒ due rilasci incompatibili |
| **S3** | Gli identificatori esatti sono una **lista con peso** in RRF (`w_ident` default 2.0), non un blocco "pinnato" in testa | Un solo meccanismo di ordinamento è verificabile e tarabile sul golden set | Pinning dei risultati esatti sopra RRF: due meccanismi che possono contraddirsi, impossibile attribuire una regressione a uno dei due |
| **S4** | `POST /api/search` con corpo JSON; **nessun** `GET /api/search?q=` | Il testo della query è contenuto utente: in query string finisce in log, referrer e cronologia (principio 8: nessun testo nei log) | `GET` cacheabile e linkabile: comodo per la demo, ma espone la query nei log della piattaforma e non è ciò che serve per il primo traguardo visibile |
| **S5** | La ricerca interroga **solo `chunks`**. `derived_items`/`derived_evidence` non sono una lista di retrieval né compaiono tra i risultati | "Il contenuto AI non è evidenza" (D3, principio 5): una fonte primaria non può essere un riassunto AI | Indicizzare anche i `derived_items` in un secondo FTS: avrebbe reso un `ai_summary` citabile come risultato di ricerca, cioè esattamente ciò che lo schema vieta a livello di DB |
| **S6** | Filtro di visibilità a **tre condizioni obbligatorie** in ogni query: `owner_id` = principale autenticato, `is_current = 1`, `source_versions.status = 'indexed'`; e `review_status <> 'rejected'` | Isolamento (I7) + principio 6: una versione `quarantined` o `failed` non deve essere recuperabile, e `is_current` da solo non lo garantisce (una ri-scansione può mettere in quarantena una versione già indicizzata) | Filtrare solo per `is_current`: contenuto messo in quarantena dopo l'indicizzazione resterebbe ricercabile |
| **S7** | Gli evidenziatori sono **sentinelle di controllo** (U+0002/U+0003) convertite dall'API in `highlights:[{start,end}]`; sul filo non passa alcun markup | Il testo del chunk è input non attendibile: restituire `<b>…</b>` o marcatori `<<…>>` scelti dal documento apre a injection nel client | `highlight()`/`snippet()` con marcatori testuali: un documento che contiene quei marcatori falsifica l'evidenziazione e, se il client interpreta markup, diventa un vettore XSS |
| **S8** | La **sufficienza è un verdetto a tre valori** (`sufficient` / `weak` / `insufficient`) calcolato qui ed esposto nella risposta; non è il livello di risposta RAG | Task 5 (answer) non deve ricalcolare la soglia con criteri diversi dai suoi candidati; la soglia dipende dal retrieval, non dal modello | Decidere `insufficient_sources` solo nel layer di risposta: la stessa query darebbe verdetti diversi tra `/api/search` e il RAG |
| **S9** | Nessuna nuova tabella in Task 4. Il run di retrieval non viene persistito: `ops_events` registra **solo numeri e codici**; le query di valutazione vivono in un golden set locale | Principio 8 (nessun testo/prompt nei log) + principio 10 (minimalismo): senza consumatore una tabella `retrieval_run` è codice morto | `retrieval_run` in D1 con testo della query: scritture a ogni ricerca e testo utente persistito in un log, per un'analisi che il golden set offline copre già |
| **S10** | La telemetria di quota della ricerca è **best effort**: l'upsert su `quota_usage_day` viene saltato quando `d1_rows_written` del giorno è ≥ 95 % | Principio 3: ricerca e citazioni restano operative anche con l'ingestione sospesa; una ricerca non deve fallire per la propria contabilità | Contabilizzare sempre: l'ultima quota di scritture verrebbe consumata dalla telemetria delle letture, esattamente quando serve leggere |

## 2. Vectorize nel Free: i numeri, poi la decisione

Dati dichiarati nei riferimenti di progetto (verificati al 2026-12-02): **5 M dimensioni memorizzate**, **30 M dimensioni interrogate/mese**, massimo 1536 dim, massimo 10 metadata index per indice.

| Grandezza | Valore | Derivazione |
|---|---|---|
| Chunk indicizzabili a 768 dim | ~6.500 | 5.000.000 ÷ 768 |
| Documenti equivalenti | **~160** | ~40 chunk/documento (§3 Knowledge Core) |
| Documenti ospitabili in D1 | ~3.300 (~2.000 con originali `d1_inline`) | §6 Knowledge Core |
| Copertura vettoriale del corpus a regime | **~5 %** | 160 ÷ 3.300 |
| Query/mese se "dimensioni interrogate" = dim del vettore di query | ~39.000 | 30.000.000 ÷ 768 |
| Query/mese se = `topK` × dim | **~1.950** (topK 20) | 30.000.000 ÷ (768 × 20) |

Le ultime due righe differiscono di un fattore 20: la semantica di "dimensioni interrogate" **non è verificata**. Nel caso peggiore sono ~65 ricerche/giorno, cioè una quota che si esaurisce con l'uso normale di un second brain, e il suo esaurimento colpirebbe la funzione principale del prodotto.

Conseguenze che decidono S1:

1. **Copertura non uniforme = risultato non spiegabile.** Con il 5 % del corpus vettorizzato, due documenti equivalenti danno recall diverso a seconda che siano stati selezionati per l'embedding. In un sistema il cui scopo è la verificabilità, questo è un difetto di prodotto, non una limitazione di quota.
2. **La gamba vettoriale è su un percorso AI.** Serve un embedding della query a ogni ricerca: una subrequest, latenza e consumo di neuroni dentro il limite di 10 ms CPU. Finché l'AI layer (Task 5) non esiste con capability misurate, metterla nel percorso critico della ricerca contraddice il principio 3 (core senza AI).
3. **Il modello non è scelto.** Scegliere oggi `bge-m3` (1024 dim, multilingue) o `bge-base-en-v1.5` (768, solo inglese) sarebbe una presunzione: il corpus cyber è italiano+inglese misto e la tabella di capability con test di fumo non è stata fatta. A 1024 dim il cap scende a ~4.800 chunk (~120 documenti).
4. **Creare l'indice è un'azione remota** che richiede approvazione esplicita dell'utente, e la disponibilità effettiva nel Free resta da provare con `wrangler vectorize create`.

**Decisione**: MVP FTS5-only; la gamba vettoriale è progettata (§10) e abilitabile con un flag, dietro cinque cancelli verificabili elencati in §10.4. Nessun indice viene creato in questa fase.

**Costo dichiarato della scelta**: il tokenizer `unicode61` non fa stemming, quindi "vulnerabilità" non trova "vulnerabilities" e i sinonimi non sono coperti. Mitigazione nell'MVP: espansione a prefisso sui termini ≥ 4 caratteri (§4.2) e peso maggiore su `heading_path`. È una mitigazione parziale e misurabile: è la ragione principale per cui il vettoriale tornerà, con un numero a supporto invece di un'intenzione.

## 3. Pipeline di retrieval

```
query utente
 ├─ estrazione identificatori (pattern dal registro identifier_schemes)
 ├─ sanificazione termini → espressione MATCH (toFtsQuery)
 ├─ lista A  ident : chunk_identifiers (uguaglianza esatta)        LIMIT 20
 ├─ lista B  fts   : chunks_fts MATCH + bm25 pesato                LIMIT 50
 ├─ [lista C vec   : Vectorize — fase 2, dietro flag]              topK 20
 ├─ fusione RRF (k=60, pesi per lista) su insiemi di chunk_id
 ├─ deduplica per text_hash (si tiene il rank migliore)
 ├─ verdetto di sufficienza (§8)
 └─ costruzione citazioni da D1 (§6) → taglio a limit/offset
```

Filtri applicati **dentro** ogni query SQL (mai dopo il `LIMIT`): i tre obbligatori di S6 più i filtri opzionali della richiesta. Le liste restituiscono `chunk_id` e punteggi; la lista `fts` restituisce già tutti i campi necessari alla citazione (nessuna idratazione), la lista `vec` richiede un'idratazione con ri-verifica ACL in D1 (un id non confermato da D1 si scarta).

**RRF**: `score(d) = Σ_i w_i / (60 + rank_i(d))`, `rank` a base 1. Pesi iniziali `w_ident = 2.0`, `w_fts = 1.0`, `w_vec = 1.0` (fase 2). Parità risolta in modo deterministico: punteggio FTS normalizzato più alto, poi `source_version_id`, poi `ordinal` — serve a rendere la paginazione stabile, non a migliorare la rilevanza.

**Paginazione**: la fusione si calcola sull'intero pool di candidati (≤ 100 chunk). `offset + limit > 100` ⇒ `400 pagination_beyond_pool`. Non si pagina oltre il pool: continuare "a pagine" su una fusione ricalcolata produrrebbe risultati duplicati o mancanti senza che il client possa accorgersene.

**Costo per ricerca** (dichiarato, non misurato): ≤ 3 query identificatori + 1 query FTS + 0–1 idratazione = **≤ 5 query D1** per invocazione (limite 50), ~50–120 righe lette, 1 upsert di quota (S10). Con 5 M letture/giorno il collo di bottiglia non è la ricerca.

## 4. FTS5: query e sanificazione

### 4.1 SQL della lista `fts`

Raw SQL parametrizzato (Drizzle non modella le tabelle virtuali); l'ordine dei pesi `bm25` segue l'ordine delle colonne dichiarate in `0003`: `text`, `heading_path`, `context_text`.

```sql
SELECT
  c.id, c.source_id, c.source_version_id, c.ordinal,
  c.heading_path, c.page_start, c.page_end, c.char_start, c.char_end,
  c.text_hash, c.origin, c.review_status,
  s.title AS source_title, s.trust_level, sv.version_no, sv.created_at AS acquired_at,
  -bm25(chunks_fts, 1.0, 2.0, 0.5) AS fts_score,
  snippet(chunks_fts, 0, char(2), char(3), '…', 24) AS snippet
FROM chunks_fts
JOIN chunks c           ON c.seq = chunks_fts.rowid
JOIN source_versions sv ON sv.id = c.source_version_id
JOIN sources s          ON s.id = c.source_id
WHERE chunks_fts MATCH ?1
  AND c.owner_id = ?2
  AND c.is_current = 1
  AND c.review_status <> 'rejected'
  AND sv.status = 'indexed'
ORDER BY bm25(chunks_fts, 1.0, 2.0, 0.5)
LIMIT ?3;
```

Note vincolanti:

- `bm25()` in SQLite è **negativo** e più negativo = più rilevante: `ORDER BY bm25(...)` ascendente è corretto; il punteggio esposto nell'API è `ftsScore = -bm25(...)` (più alto = meglio), per non pubblicare una convenzione invertita.
- `-bm25(...)` nella SELECT e `bm25(...)` nell'ORDER BY devono usare **gli stessi pesi**: un peso diverso tra ordinamento e punteggio esposto renderebbe il ranking non spiegabile.
- `char(2)`/`char(3)` sono le sentinelle di S7. Prerequisito sul passo `extract` del Knowledge Core: il testo normalizzato **non deve contenere caratteri di controllo C0** diversi da `\n`. Oggi la normalizzazione dichiarata (NFC, `\n`, sillabazione PDF) non lo dice esplicitamente: va aggiunto quando si implementa `extract` (§13, punto aperto A1).
- `context_text` è NULL nell'MVP: il peso 0.5 è dichiarato ora per non cambiare l'ordinamento quando la colonna verrà popolata.
- Il filtro ACL è nella `WHERE`, quindi prima del `LIMIT`. Su corpus multi-utente grandi l'FTS può scorrere molte righe non possedute prima di trovarne 50 possedute: accettabile con un solo proprietario, da rimisurare prima del multi-tenant (§13, A6).

### 4.2 `toFtsQuery` (sanificazione, obbligatoria)

Il testo utente non arriva **mai** a `MATCH` (regola della skill, principio 6). Funzione pura in `src/search/fts-query.ts`, con test tabellare:

1. Normalizza NFC, minuscolo, collassa gli spazi.
2. Rimuove i caratteri che FTS5 interpreta: `" * : ^ ( ) - + , .` e le parole chiave `AND OR NOT NEAR` (come operatori; come termini restano, perché vengono quotate).
3. Tokenizza su non-alfanumerici; scarta i termini di 1 carattere; tiene al massimo **12 termini** (oltre, si tronca e si segnala `warnings:["query_truncated"]`).
4. Ogni termine divento un termine quotato; i termini ≥ 4 caratteri ottengono l'espansione a prefisso: `"term"*`.
5. Unione implicita AND di FTS5 (nessun operatore scritto a mano).
6. Se non resta nessun termine **e** non è stato trovato nessun identificatore ⇒ `400 query_unusable` (non una ricerca vuota che restituisce il corpus).

Esempio: `CVE-2024-3094 backdoor in xz?` → identificatore `CVE` = `CVE-2024-3094`; espressione MATCH `"cve"* "2024" "3094" "backdoor"* "in" "xz"`.

### 4.3 Lista `ident`

Gli identificatori si estraggono con i `pattern` letti da `identifier_schemes WHERE enabled = 1` (il dominio resta nei dati: nessun nome di schema nel codice di ricerca). Valore normalizzato in maiuscolo, come in scrittura. Massimo 3 identificatori per query (uno per query SQL, cap sul numero di query D1):

```sql
SELECT c.id, …                            -- stesse colonne della lista fts
FROM chunk_identifiers ci
JOIN chunks c           ON c.id = ci.chunk_id
JOIN source_versions sv ON sv.id = c.source_version_id
JOIN sources s          ON s.id = c.source_id
WHERE ci.scheme = ?1 AND ci.value = ?2
  AND c.owner_id = ?3 AND c.is_current = 1
  AND c.review_status <> 'rejected' AND sv.status = 'indexed'
ORDER BY sv.created_at DESC, c.ordinal
LIMIT 20;
```

Il rank in questa lista è l'ordine di uscita (recenti prima): è una corrispondenza esatta, non una rilevanza. Il peso `w_ident` in RRF esprime quanto conta, e si tara sul golden set.

## 5. Contratto dell'endpoint

### 5.1 Principale autenticato (prerequisito, non opzionale)

`/api/search` è la **prima rotta di lettura soggetta ad ACL** del progetto e l'autenticazione non esiste ancora. Decisione fail-closed: middleware `withPrincipal` che risolve `ownerId` e risponde `401 unauthenticated` se non lo risolve.

- `ownerId` **non** si accetta dal corpo né da un header in `staging`/`prod`: sarebbe un bypass dell'isolamento (I7).
- Per la demo locale: variabile `DEV_OWNER_ID` dichiarata **solo** nell'ambiente `dev` di `wrangler.jsonc`. Assente in staging/prod ⇒ 401. L'autenticazione vera resta compito della task di sicurezza (Task 9) e nessuna rotta ACL va in staging prima.

### 5.2 Richiesta (Zod, al confine)

```ts
export const searchRequestSchema = z
  .object({
    q: z.string().trim().min(2).max(512),
    limit: z.number().int().min(1).max(25).default(10),
    offset: z.number().int().min(0).max(90).default(0),
    mode: z.enum(["auto", "fts_only"]).default("auto"),
    filters: z
      .object({
        sourceIds: z.array(z.string().min(1)).max(20).optional(),
        // 'rejected' non è ammesso: non è un filtro, è un'esclusione di servizio
        reviewStatus: z.array(z.enum(["unverified", "approved"])).min(1).optional(),
        minTrustLevel: z.enum(["untrusted", "reviewed", "trusted"]).optional(),
      })
      .strict()
      .default({}),
  })
  .strict();
```

`mode: "fts_only"` serve alle ablazioni del golden set (confronto `fts` vs `hybrid` quando la fase 2 esisterà), non è una preferenza utente da esporre nell'interfaccia.

### 5.3 Risposta (Zod, usato anche come validatore in test)

```ts
export const provenanceSchema = z.object({
  origin: z.enum(["source_original", "user_note"]),
  reviewStatus: z.enum(["unverified", "approved"]),
  sourceTrust: z.enum(["untrusted", "reviewed", "trusted"]),
  label: z.enum(["contenuto_originale", "nota_utente", "conoscenza_approvata", "suggerimento_non_verificato"]),
});

export const citationSchema = z.object({
  chunkId: z.string(),
  sourceId: z.string(),
  sourceTitle: z.string(),
  versionId: z.string(),
  versionNo: z.number().int(),
  charStart: z.number().int(),
  charEnd: z.number().int(),
  headingPath: z.string().nullable(),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
  textHash: z.string(),
  acquiredAt: z.string(),
  provenance: provenanceSchema,
});

export const searchResultSchema = z.object({
  rank: z.number().int().min(1),
  chunkId: z.string(),
  snippet: z.object({
    text: z.string(),                                  // testo del chunk, nessun markup
    highlights: z.array(z.object({ start: z.number().int(), end: z.number().int() })),
  }),
  matchedBy: z.array(z.enum(["identifier", "fts_text", "fts_heading", "vector"])).min(1),
  scores: z.object({
    rrf: z.number(),
    identifier: z.object({ rank: z.number().int(), scheme: z.string(), value: z.string() }).nullable(),
    fts: z.object({ rank: z.number().int(), score: z.number(), termCoverage: z.number() }).nullable(),
    vector: z.object({ rank: z.number().int(), similarity: z.number(), model: z.string() }).nullable(),
  }),
  citation: citationSchema,
});

export const searchResponseSchema = z.object({
  queryId: z.string(),                                  // uuid, correlazione con ops_events
  status: z.enum(["ok", "insufficient_sources"]),
  query: z.object({
    terms: z.array(z.string()),                         // termini sanificati, per dire "cosa è stato cercato"
    identifiers: z.array(z.object({ scheme: z.string(), value: z.string() })),
  }),
  retrieval: z.object({
    mode: z.enum(["fts", "hybrid", "hybrid_degraded"]),
    lists: z.array(z.object({
      name: z.enum(["ident", "fts", "vec"]),
      candidates: z.number().int(),
      truncated: z.boolean(),
      weight: z.number(),
    })),
    degraded: z.array(z.object({
      component: z.enum(["vector", "embedding"]),
      reason: z.enum(["disabled", "quota_exhausted", "unavailable", "model_mismatch"]),
    })),
    fused: z.number().int(),
  }),
  sufficiency: z.object({
    verdict: z.enum(["sufficient", "weak", "insufficient"]),
    reasons: z.array(z.enum(["no_candidates", "low_score", "low_term_coverage", "only_unverified"])),
    thresholds: z.object({ minScore: z.number(), minTermCoverage: z.number() }),
  }),
  results: z.array(searchResultSchema),
  warnings: z.array(z.string()),
});
```

### 5.4 Codici di stato

| Caso | Risposta |
|---|---|
| Ricerca eseguita (anche con 0 risultati) | `200` con `status` + `sufficiency` |
| Corpo non valido | `400 { error: "invalid_query", details }` (pattern di `health.ts`) |
| Nessun termine utile dopo sanificazione | `400 { error: "query_unusable" }` |
| `offset + limit > 100` | `400 { error: "pagination_beyond_pool" }` |
| Principale non risolto | `401 { error: "unauthenticated" }` |
| D1 non raggiungibile | `503 { status: "degraded", db: "unreachable" }` + log strutturato |

Nessun 500 con dettagli: `onError` esistente già risponde `internal_error` senza stack.

## 6. Citazioni: costruite da D1, mai dal modello

Una citazione è il record di §4.5 del Knowledge Core, prodotto dalle colonne di `chunks`/`source_versions`/`sources` restituite dalla stessa query di retrieval.

Regole vincolanti:

1. **Completezza o niente.** Se manca uno dei campi di `citationSchema`, il risultato **non** viene restituito: si scarta, si incrementa `warnings:["citation_incomplete"]` e si scrive `ops_events(level='error', code='citation_incomplete')` con `chunk_id` (un id, non testo). Mostrare un passaggio senza provenienza completa viola il principio 4.
2. **`provenance.label`** viene dalla funzione pura condivisa `provenanceLabel({origin, reviewStatus, sourceTrust})` (D10 del Knowledge Core), non da un calcolo locale della rotta e non da una vista SQL.
3. **Fonte primaria solo da `chunks`.** Nessun `derived_items` tra i risultati (S5). Quando Task 5 collegherà riassunti AI a un chunk, lo farà in un campo separato e marcato, non dentro `citation`.
4. **Offset verificabili.** `charStart`/`charEnd` sono offset sul testo normalizzato archiviato: una citazione è verificabile rileggendo quel testo. Se `normalized_store`/`normalized_ref` sono NULL per quella versione, il passaggio è comunque citabile per `chunkId` ma la risposta riporta `warnings:["normalized_text_unavailable"]` — chi verifica deve sapere che il testo di riferimento non è rileggibile.
5. **`textHash`** viene restituito perché permette al client di accorgersi che una citazione salvata si riferisce a un testo cambiato.

## 7. Provenienza del match (non del contenuto)

Due assi distinti, entrambi nella risposta:

- **Provenienza del contenuto**: `citation.provenance` (origine × stato di revisione × fiducia della fonte).
- **Provenienza del match**: `matchedBy` + `scores`. È derivata da **quale lista** ha prodotto l'id, mai inferita dal contenuto:
  - `identifier` → uguaglianza esatta su `chunk_identifiers`; `scores.identifier` dice quale schema e quale valore.
  - `fts_text` / `fts_heading` → corrispondenza lessicale; `highlights` non è vuoto; distinzione fatta su quale colonna ha contribuito allo `snippet`/al match.
  - `vector` (fase 2) → somiglianza semantica: `highlights` è **vuoto per costruzione** e `scores.vector.model` dichiara con quale modello è stata calcolata.

Conseguenza d'interfaccia, vincolante: un risultato con `matchedBy: ["vector"]` non può essere presentato come "contiene i termini cercati". L'etichetta nell'interfaccia è "corrispondenza semantica" e il testo mostrato è il chunk, senza evidenziazioni inventate. Un risultato con più valori in `matchedBy` è il caso forte e va mostrato come tale.

Quando FTS e vettoriale sono in disaccordo (poca sovrapposizione tra le liste) è un segnale da analizzare sul golden set, non un errore: resta visibile in `retrieval.lists` e `retrieval.fused` senza persistere nulla (S9).

## 8. Soglia "fonti insufficienti"

Due segnali, entrambi calcolati senza chiamate aggiuntive:

| Segnale | Definizione | Default (provvisorio) |
|---|---|---|
| `minScore` | `ftsScore` del primo risultato, con `ftsScore = -bm25(…)` | **1.0** |
| `minTermCoverage` | frazione dei termini sanificati (≥ 3 caratteri) presenti nel testo del primo risultato, confronto insensibile a maiuscole e diacritici, coerente con il tokenizer | **0.5** |

Verdetto:

- **`insufficient`** — nessun candidato dopo i filtri (`no_candidates`), **oppure** `score < minScore` **e** `termCoverage < minTermCoverage` e nessun match da identificatore. `status = "insufficient_sources"` e `results` resta **vuoto**: mostrare candidati sotto soglia come se fossero risposte è il difetto che questo verdetto esiste per evitare. `query.terms`/`query.identifiers` dicono **cosa è stato cercato**, come richiede il contratto RAG.
- **`weak`** — una sola delle due condizioni sopra, oppure tutti i risultati `unverified` (`only_unverified`). `status = "ok"`, i risultati si mostrano, Task 5 deve dichiarare la limitazione nella risposta.
- **`sufficient`** — altrimenti.

Un match esatto da identificatore porta il verdetto almeno a `weak` indipendentemente dal punteggio bm25: "CVE-2024-3094" in un chunk è una corrispondenza certa, anche con punteggio lessicale basso.

**I default non sono tarati**: la scala di `bm25` dipende dal corpus. Le soglie vivono in una costante unica (`src/search/thresholds.ts`), vanno tarate con le query `expect_insufficient` del golden set e nessuna modifica va fatta senza misura prima/dopo (principio 11). Finché il golden set non esiste, la risposta espone `sufficiency.thresholds`: chi legge sa con quali numeri è stato deciso.

## 9. Degradazione e quota

| Condizione | Comportamento |
|---|---|
| Flag vettoriale spento (MVP) | `retrieval.mode = "fts"`, `degraded: [{component:"vector", reason:"disabled"}]`. Stato dichiarato, non silenzioso |
| Quota AI esaurita (429 / codice 3036) con flag acceso | `mode = "hybrid_degraded"`, `reason: "quota_exhausted"`, `ops_events(level='alert', code='search_vector_degraded')`, risultati FTS restituiti. **Nessun fallback a un servizio a pagamento, in nessun punto** |
| Vectorize non risponde o `embedding_model` del chunk diverso da quello dell'indice | `reason: "unavailable"` / `"model_mismatch"`, stessa degradazione dichiarata |
| `d1_rows_written` del giorno ≥ 60 / 85 % | avviso già previsto dal Knowledge Core (§7): **alert prima** della degradazione, non dopo |
| Ingestione sospesa al 95 % | ricerca, citazioni e lettura **restano operative** (principio 3); la telemetria della ricerca si sospende (S10) |
| D1 non raggiungibile | 503 esplicito come `health.ts`: nessun risultato finto, nessuna cache spacciata per dato attuale |

## 10. Fase 2 — gamba vettoriale (progetto, non abilitazione)

### 10.1 Interfaccia

```ts
export interface RetrievalList { name: "ident" | "fts" | "vec"; ids: string[]; scores: Map<string, number>; truncated: boolean }
export interface VectorRetriever {
  readonly model: string;           // "<modello>@<dimensioni>"
  search(q: string, opts: { ownerId: string; topK: number; filters: SearchFilters }): Promise<RetrievalList>;
}
```

Nell'MVP esiste una sola implementazione `DisabledVectorRetriever` che restituisce una lista vuota con `degraded.reason = "disabled"`. Così la fusione, il contratto e i test non cambiano all'accensione.

### 10.2 Dove si generano gli embedding

- **Non** nel percorso della ricerca per i documenti: solo nel passo `embed` della coda (già previsto, D7), a lotti, mai una chiamata per chunk.
- Nella ricerca si genera **solo l'embedding della query** (1 chiamata). Se fallisce o la quota è esaurita: degradazione dichiarata, non errore.
- Testo incorporato: `text` (oppure `context_text + text` se e quando il contextual retrieval verrà attivato — cambia il contenuto dei vettori, quindi è una rigenerazione, vedi 10.3).
- `vector_id = chunks.id` (deterministico ⇒ upsert idempotente). Metadati su Vectorize: **solo** `owner_id`, `is_current`, `source_id` (metadata index da creare prima di inserire i vettori); mai testo, mai dati sensibili.
- ACL: filtro per `owner_id` su Vectorize **più** ri-verifica in D1 (Vectorize è una seconda barriera, non l'autorità).
- **Il modello non è scelto in questo documento.** Lo sceglie l'AI layer (Task 5) con una tabella di capability verificata (lingue, dimensioni, prefissi query/documento, lunghezza massima, neuroni misurati) e test di fumo. Scegliere qui sarebbe la presunzione che la skill vieta esplicitamente.

### 10.3 Rigenerazione al cambio modello

1. Il cambio modello di embedding **richiede approvazione esplicita dell'utente** (invalida tutti i vettori).
2. Un indice (o namespace) per coppia `(modello, dimensioni)`: mai due modelli nello stesso indice.
3. `chunks.embedding_model` contiene `modello@dim`: la rigenerazione seleziona i chunk con `embedding_model IS NULL OR embedding_model <> <atteso>` e li ri-accoda a lotti, rispettando il rate dell'ingestione.
4. Riuso tra versioni per `text_hash` invariato (già previsto dal Knowledge Core): non si paga due volte lo stesso testo.
5. Il flag di ricerca punta all'indice nuovo **solo quando** la copertura rigenerata supera una soglia dichiarata; sotto quella soglia la risposta resta `hybrid_degraded`, perché una gamba vettoriale mezza vuota peggiora il ranking senza dirlo.
6. L'indice vecchio si elimina **solo** con approvazione esplicita (azione remota distruttiva).

### 10.4 Cancelli per accendere il flag (tutti, non alcuni)

1. L'utente approva la creazione dell'indice Vectorize.
2. `wrangler vectorize create` riesce nel Free e la semantica di "dimensioni interrogate" è misurata (§2).
3. Modello di embedding scelto con capability verificate e consumo di neuroni misurato.
4. Golden set esistente (≥ 30 query, incluse `expect_insufficient`) con baseline FTS misurata.
5. Ablazione `fts` vs `hybrid` che mostra un miglioramento di recall@5 proporzionato al costo di quota.

## 11. Invarianti da coprire con test

| # | Invariante | Come si verifica |
|---|---|---|
| R1 | Nessun risultato di un altro proprietario | due owner con lo stesso testo: ricerca di A non restituisce chunk di B |
| R2 | Versione `quarantined`/`failed`/`superseded` non ricercabile | cambio di `source_versions.status` dopo l'indicizzazione → il chunk esce dai risultati |
| R3 | `review_status='rejected'` mai restituito, nemmeno con filtro | test con filtro esplicito: lo schema Zod lo rifiuta e la SQL lo esclude comunque |
| R4 | Testo utente non arriva a `MATCH` | tabella di casi su `toFtsQuery` (`NOT`, `*`, `"`, `:`, `^`, stringa di soli operatori → `query_unusable`) |
| R5 | Citazione completa o risultato scartato | chunk con `source_versions` orfano/campo mancante → non compare, `ops_events` scritto |
| R6 | `matchedBy` corrisponde alle liste reali | risultato solo-identificatore non dichiara `fts_text`; risultato vettoriale ha `highlights` vuoto |
| R7 | Nessun markup nello snippet | chunk che contiene `<b>`, `<<`, `&` → `snippet.text` identico al testo, `highlights` su offset |
| R8 | Verdetto di sufficienza deterministico | query senza corrispondenze → `insufficient` + `results: []`; match esatto di identificatore → almeno `weak` |
| R9 | Degradazione dichiarata | retriever vettoriale che lancia → 200 con `mode:"hybrid_degraded"`, mai 500 |
| R10 | Paginazione stabile | due richieste consecutive con lo stesso `q` e offset diversi → nessun duplicato, nessun salto |
| R11 | Ordinamento e punteggio coerenti | i pesi `bm25` dell'`ORDER BY` e del punteggio esposto sono la stessa costante |

Preflight invariato (`pnpm typecheck`, `pnpm test`, `pnpm check:secrets`, `pnpm check:wrangler`). **Non eseguire `db:generate`** (regola fissata in `docs/migrations-known-limitation.md`): Task 4 non tocca lo schema, quindi non serve alcuna migrazione.

## 12. Punti aperti e non verificati

| # | Punto | Perché conta | Come chiuderlo |
|---|---|---|---|
| A1 | Il testo normalizzato può contenere U+0002/U+0003 | se li contiene, le sentinelle di evidenziazione (S7) sono falsificabili | aggiungere lo strip dei controlli C0 (tranne `\n`) al passo `extract` + test |
| A2 | `snippet()`/`bm25()` con pesi su D1 | la funzione esiste in FTS5 ma non è stata eseguita su D1 | query reale in locale su un chunk di prova |
| A3 | Semantica di "dimensioni interrogate" di Vectorize | fattore 20 sul numero di ricerche/mese sostenibili (§2) | documentazione Vectorize + misura dopo l'approvazione dell'indice |
| A4 | Soglie `minScore` / `minTermCoverage` | la scala bm25 dipende dal corpus: i default sono provvisori | golden set con query `expect_insufficient`, taratura misurata |
| A5 | Assenza di stemming (`unicode61`) | singolare/plurale e italiano/inglese non si incontrano | misurare recall@5 sul golden set; valutare FTS separata `porter` solo se il numero lo giustifica |
| A6 | Costo del filtro ACL dopo `MATCH` su corpus grande | può far scorrere molte righe non possedute | misurare `rows_read` con più proprietari prima del multi-tenant |
| A7 | Autenticazione assente | `/api/search` è la prima rotta ACL: oggi regge su `DEV_OWNER_ID` solo in `dev` | task di sicurezza (Task 9) prima di qualunque staging |
| A8 | Nomi dei campi `meta.rows_read`/`rows_written` | la telemetria di quota della ricerca si basa su quelli | documentazione D1 + query reale (già aperto dal Knowledge Core) |
| A9 | Ricerca per sottostringa (hash, percorsi, pezzi di CPE) | `chunk_identifiers` copre solo gli schemi noti del registro | se serve, FTS `trigram` separata — solo con una misura che la giustifichi |

## 13. Cosa deve fare il Backend Engineer (passo successivo)

1. `src/search/fts-query.ts` — `toFtsQuery` + `extractIdentifiers` (pattern dal registro), funzioni pure con test tabellare (R4).
2. `src/search/rrf.ts` — fusione pesata con parità deterministica, dedup per `text_hash`, test (R10).
3. `src/search/thresholds.ts` — soglie e verdetto di sufficienza in un unico punto (R8).
4. `src/search/fts.ts` — la SQL di §4.1 parametrizzata, conversione sentinelle → `highlights` (R7).
5. `src/search/vector.ts` — `VectorRetriever` + `DisabledVectorRetriever` (nessuna chiamata a Vectorize).
6. `src/routes/search.ts` — `POST /api/search`, Zod di §5, `withPrincipal`, degradazione dichiarata, 503 come `health.ts`.
7. `src/db/provenance.ts` — `provenanceLabel` se non esiste già (dipendenza dal Knowledge Core).
8. Test R1-R11 su D1 locale con un piccolo corpus di prova (2 proprietari, 1 versione in quarantena, 1 chunk `rejected`), e misura reale di `rows_read` per ricerca da riportare in §3.

La rotta di ingestione (`POST /api/sources`) e il consumer di coda restano fuori da questo documento: senza di essi il corpus di prova si popola con `wrangler d1 execute`, come già fatto per la verifica di I3.
