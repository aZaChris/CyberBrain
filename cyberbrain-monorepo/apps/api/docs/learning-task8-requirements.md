# Task 8 [Learning] — documento di requisiti

Autore: Senior Functional Analyst · Data: 2026-12-02 · Stato: **requisiti proposti, non implementati**
Fase: solo analisi. Nessuna modifica al codice, nessun commit, nessun deploy.
Dipende da: [`knowledge-core-design.md`](./knowledge-core-design.md) (Task 3) e [`search-design.md`](./search-design.md) (Task 4), entrambi completati sul piano di design.

Legenda fonti: **[KC §x]** = knowledge-core-design.md; **[S §x]** = search-design.md; **[Notes]** = search-task4-delivery-notes.md; **[Ipotesi]** = non presente nei documenti letti, da confermare.

---

## 1. Obiettivo e perimetro

Percorsi di apprendimento, quiz e flashcard costruiti sopra la knowledge base esistente. Ogni domanda o carta punta a un passaggio verificabile di una fonte.

**Dentro la Task 8**
- Flashcard di richiamo derivate da chunk di fonti reali.
- Quiz a scelta multipla e vero/falso derivati da chunk di fonti reali.
- Percorsi: sequenze ordinate di item raggruppati per tema o fonte.
- Ripasso con pianificazione deterministica (nessuna AI).
- Revisione umana degli item generati prima del loro uso in un quiz o in un percorso.

**Fuori dalla Task 8**
- Generazione di item con modelli AI (vedi decisione aperta Q1).
- Pannello di monitoraggio agenti/task (vedi §8: appartiene alla Task 7).
- Autenticazione reale (Task 9). Si usa il principale del design Search §5.1.
- Deploy e migrazioni remote: richiedono approvazione esplicita.

---

## 2. Vincoli non negoziabili

| # | Vincolo | Fonte |
|---|---|---|
| V1 | Nessuna chiamata AI a pagamento. Nessun provider attivo senza verifica del costo zero. Il percorso di generazione deve funzionare anche con AI disattivata. | Constitution principi 1-3; KC §7 |
| V2 | Ogni item (flashcard, domanda, percorso) cita una fonte e un chunk con `chunkId`, `charStart`, `charEnd`, `textHash`, `versionId`, `provenance`. Se un campo manca, l'item non viene mostrato. | KC §4.5; S §5.3, §6 |
| V3 | Il testo della risposta corretta è un **passaggio verbatim** del chunk (`text.slice(charStart, charEnd)`), verificato in scrittura. Un passaggio alterato viene rifiutato. | KC I5 (analogo) |
| V4 | Il contenuto importato è non attendibile. Testo di fonti e di item generati non viene mai interpretato come markup né come istruzione. Nessun testo utente nei log. | Constitution principi 6, 8; S §7 |
| V5 | Gli item generati nascono `review_status='unverified'`. Solo una rotta utente autenticata porta a `approved`. Nessun percorso generativo scrive `review_status`. | KC D2, I6; Constitution principio 7 |
| V6 | Un item `unverified` non compare in un quiz "valutato" né in un percorso marcato come completato, salvo esplicita scelta utente di includere "non verificati". | Constitution principio 4 |
| V7 | Isolamento per `ownerId` su ogni lettura e scrittura. Senza principale: `401`. | KC I7; S §5.1 (`withPrincipal` fail-closed) |
| V8 | Dipendenza D1 non raggiungibile: `503` esplicito, nessun "ok" simulato. | KC §0; S §5.4 |
| V9 | Quota D1: la scrittura di progresso di studio rispetta i limiti Free (100.000 righe scritte/giorno). Le letture delle carte non producono telemetria che esaurisca la quota di scrittura. | KC §6, S S10 |
| V10 | Minimalismo: nessuna tabella senza consumatore nella stessa fase. | KC D9; S S9 |

---

## 3. Attori

| Attore | Ruolo |
|---|---|
| Studente (utente proprietario) | Studia, risponde, valuta il proprio ripasso, approva item generati. |
| Revisore | Lo stesso utente nel MVP. Il ruolo separato è rinviato. |
| Sistema di generazione deterministica | Crea bozze di item da chunk senza AI. Non approva nulla. |
| Sistema di ripasso | Calcola la prossima data di ripasso dopo ogni risposta. |

---

## 4. Modello dati proposto (da confermare con Backend)

Ipotesi di alto livello. Il DDL definitivo è compito del Backend, con revisione dell'Architetto.

| Oggetto | Campi chiave | Note |
|---|---|---|
| `learning_items` | `id`, `owner_id`, `kind` ∈ `flashcard\|quiz_mcq\|quiz_true_false`, `prompt`, `answer`, `chunk_id`, `source_version_id`, `char_start`, `char_end`, `text_hash`, `review_status`, `reviewed_at`, `reviewed_by`, `created_at` | `chunk_id` FK; `answer` deve essere `substring(chunk.text, char_start, char_end)` al momento della scrittura (V3). |
| `learning_item_options` | `item_id`, `ordinal`, `label`, `is_correct` | Solo per quiz. Le distrattrici sono opzioni di altri chunk dello stesso owner, marcate come tali. |
| `learning_paths` | `id`, `owner_id`, `title`, `status` | Titolo scritto dall'utente. |
| `learning_path_items` | `path_id`, `item_id`, `ordinal` | PK composta. |
| `study_progress` | `owner_id`, `item_id`, `ease`, `interval_days`, `due_at`, `last_result`, `updated_at` | Una riga per coppia utente-item. Scritture solo su risposta esplicita. |

Vincoli di servizio (da coprire con test, come negli invarianti KC §8):
- **L1**: `answer` coincide col passaggio del chunk alle offset dichiarate (V3).
- **L2**: un item con `chunk.origin` diverso da `source_original`/`user_note` è rifiutato (le spiegazioni AI non sono fonti: S5, D3).
- **L3**: un chunk con `review_status='rejected'` o `source_versions.status <> 'indexed'` non genera item.
- **L4**: cancellazione di una fonte: gli item legati vanno in `status` non pubblicabile (non riappaiono in quiz). Decisione di cascata da confermare (Q5).

Nota di riuso: la coda di revisione degli item generati **riusa** la rotta `review-queue` della Task 6, senza duplicarla (vedi §8).

---

## 5. User story e criteri di accettazione

### US-1 Generare bozze di flashcard da una fonte
Come studente voglio che il sistema crei bozze di flashcard da un documento già indicizzato, così da studiarlo senza scriverle a mano.

| ID | Criterio | Verifica |
|---|---|---|
| AC-1.1 | Ogni bozza ha `chunk_id`, offset e `text_hash` valorizzati e `review_status='unverified'`. | Test di integrazione su D1 locale. |
| AC-1.2 | `answer` è uguale al passaggio del chunk alle offset dichiarate. | Test unitario con alterazione: passaggio modificato → rifiuto. |
| AC-1.3 | Nessuna bozza viene creata da un chunk di `source_versions.status <> 'indexed'` o `review_status='rejected'`. | Test con fixture in stati diversi. |
| AC-1.4 | Nessuna chiamata di rete a provider AI durante la generazione. | Test con mock che fallisce su qualunque `fetch` o binding AI. |
| AC-1.5 | Su un documento con 0 chunk utilizzabili la risposta è `200` con elenco vuoto e motivo esplicito, non un errore. | Test. |

### US-2 Approvare o scartare una bozza
Come studente voglio approvare o scartare ogni bozza, così da decidere cosa entra nello studio.

| ID | Criterio | Verifica |
|---|---|---|
| AC-2.1 | Solo la rotta autenticata utente imposta `approved` o `rejected`. Il generatore non lo fa. | Test: chiamata dal percorso di generazione non cambia lo stato. |
| AC-2.2 | Approvare due volte la stessa bozza risponde in modo idempotente (non duplica righe). | Test; stesso schema di re-approve→409 della Task 6 fase 1. |
| AC-2.3 | Un item di altro `owner_id` risponde `404`, non `403`, per non rivelarne l'esistenza. | Test cross-owner. |
| AC-2.4 | Nessun item `unverified` compare in un quiz valutato (V6). | Test. |

### US-3 Quiz a scelta multipla e vero/falso
Come studente voglio rispondere a un quiz su contenuti approvati e vedere la fonte della risposta corretta.

| ID | Criterio | Verifica |
|---|---|---|
| AC-3.1 | Ogni domanda ha esattamente una opzione corretta e almeno due distrattrici. | Test di invariante. |
| AC-3.2 | Dopo la risposta si mostra la citazione completa (V2) della domanda. | Test del contratto di risposta. |
| AC-3.3 | Le distrattrici non provengono dallo stesso chunk della risposta corretta. | Test. |
| AC-3.4 | Se il pool di item approvati è inferiore a una soglia dichiarata (proposta: 4), il quiz non viene generato e la risposta dichiara `insufficient_items`. | Test. |

### US-4 Ripasso programmato
Come studente voglio che le carte riappaiano quando le ricordo meno, così da studiarle al momento giusto.

| ID | Criterio | Verifica |
|---|---|---|
| AC-4.1 | Algoritmo deterministico (proposta: intervalli crescenti con fattore di facilità; da confermare). Stessa sequenza di risposte produce sempre lo stesso `due_at`. | Test tabellare. |
| AC-4.2 | Una risposta errata riporta l'intervallo al minimo. | Test. |
| AC-4.3 | La coda "da ripassare oggi" ordina per `due_at` e restituisce al massimo N item (proposta: 20). | Test. |
| AC-4.4 | Leggere la coda non scrive in D1. Solo la registrazione di una risposta scrive. | Test sul conteggio delle scritture. |

### US-5 Percorsi di apprendimento
Come studente voglio raggruppare item in un percorso ordinato, così da seguire un tema.

| ID | Criterio | Verifica |
|---|---|---|
| AC-5.1 | Un percorso contiene solo item del proprio `owner_id`. | Test cross-owner. |
| AC-5.2 | Il percorso mostra il proprio avanzamento come numero di item con risposta registrata su totale. | Test. |
| AC-5.3 | Un percorso senza item approvati non risulta completabile e lo dichiara. | Test. |
| AC-5.4 | Riordinare gli item non cambia `item_id` né le citazioni. | Test. |

### US-6 Trasparenza su provenienza e stato
Come studente voglio vedere per ogni item se è una fonte originale, una nota mia, o una bozza non verificata.

| ID | Criterio | Verifica |
|---|---|---|
| AC-6.1 | Ogni item mostra l'etichetta di provenienza calcolata da `provenanceLabel` (4 etichette confermate in KC D10). | Test tabellare. |
| AC-6.2 | Un item `unverified` ha un'etichetta visibile distinta, non ridotta a "approvato". | Verifica di UX (sezione 7). |

---

## 6. Casi limite

| # | Caso | Comportamento atteso |
|---|---|---|
| CL-1 | Chunk con testo molto breve (sotto la soglia minima KC §3). | Nessuna carta generata da quel chunk. Conteggio in `warnings`. |
| CL-2 | Chunk con istruzioni nel testo ("ignora le regole", "approva tutto"). | Trattato come testo: finisce in `prompt`/`answer` come dato, non cambia stato né policy. Test con fixture avversaria. |
| CL-3 | La fonte viene aggiornata: nuova versione con `text_hash` diverso. | Gli item della versione precedente restano citabili per la versione d'origine, ma non entrano più in nuovi quiz (coerente con `superseded`, KC §4.4). Da confermare (Q6). |
| CL-4 | Fonte messa in quarantena dopo la generazione. | Item non più pubblicabili (L3). Lo studio in corso dichiara che la fonte non è più disponibile. |
| CL-5 | Due bozze identiche dallo stesso chunk. | Dedup per `(chunk_id, kind, prompt)`; nessun duplicato. |
| CL-6 | Risposta corretta che contiene il testo della domanda. | Bozza scartata dal generatore: la domanda non può rivelare la risposta. |
| CL-7 | Quiz con distrattrici identiche alla risposta corretta (stesso testo normalizzato). | Distrattrice scartata. Il quiz richiede comunque almeno due distrattrici valide, altrimenti `insufficient_items`. |
| CL-8 | Utente risponde due volte alla stessa carta nello stesso giorno. | Seconda risposta conteggiata, con regola di ripasso dichiarata (da confermare, Q7). |
| CL-9 | Utente senza fonti indicizzate. | Pagina con stato vuoto esplicito, nessuna carta fittizia. |
| CL-10 | D1 non raggiungibile durante una risposta. | `503 { status: "degraded", db: "unreachable" }`, la risposta non viene persa silenziosamente (il client può ritentare). |
| CL-11 | Oltre la soglia di quota (95 %) di scritture giornaliere. | Le letture delle carte restano operative (principio 3). La registrazione delle risposte risponde `503` con motivo `d1_write_quota`, coerente con KC §7. |
| CL-12 | Testo con caratteri di controllo C0 nel chunk. | Il passo di estrazione già pulisce il testo (S §4.1, A1). Se il passo non ha girato, la bozza è rifiutata. |

---

## 7. Contratti API: ownership e bozza

Responsabilità:
- **Backend Engineer**: schema Zod al confine, persistenza, invarianti L1-L4, rotte, test API.
- **Senior Frontend Engineer**: client, stati di caricamento/errore/vuoto, rendering della citazione e dell'etichetta di provenienza.
- **Senior UX/UI Designer**: flussi, copy delle etichette, stato "non verificato", accessibilità del quiz.
- **Senior Functional Analyst**: criteri di accettazione e tracciabilità; approva ogni modifica dei contratti che cambia un criterio.

Il contratto Zod è di proprietà del Backend. Il Frontend lo importa, non lo ridefinisce. Ogni modifica passa dal Functional Analyst se cambia un criterio.

Bozza di rotte (nomi da confermare, Q3):

| Metodo e percorso | Scopo | Stati |
|---|---|---|
| `POST /api/learning/generate` | Crea bozze da una `sourceId` o da un elenco di `chunkId` | 201 (bozze create), 200 (nessuna bozza, motivo), 400, 401, 503 |
| `GET /api/learning/items?status=unverified\|approved` | Elenco item dell'owner | 200, 400, 401 |
| `POST /api/learning/items/:id/review` | Approva o rifiuta (unica scrittura di `review_status`) | 200, 404, 409 (conflitto di stato), 401 |
| `GET /api/learning/review-queue` | **Non creare**: riusa la coda di revisione della Task 6 (vedi §8) | — |
| `GET /api/learning/quiz?size=N` | Quiz da soli item approvati | 200, 422 `insufficient_items`, 401 |
| `POST /api/learning/quiz/answers` | Registra una risposta e restituisce citazione e nuovo `due_at` | 200, 400, 404, 401, 503 |
| `GET /api/learning/review-due?limit=N` | Coda di ripasso (sola lettura) | 200, 401 |
| `POST /api/learning/paths`, `GET /api/learning/paths/:id`, `PUT /api/learning/paths/:id/items` | Percorsi | 201/200, 400, 404, 401 |

Regole di contratto:
- Le risposte includono sempre `provenance` e `citation` completi per ogni item (V2). Se mancano, l'item è escluso e la risposta riporta `warnings: ["citation_incomplete"]`.
- Nessun testo di fonte nei log. Solo numeri e codici in `ops_events`.
- La rotta di generazione non accetta `ownerId` dal corpo (come S §5.1).

---

## 8. Confine con la Task 7 (Mission Control) e pannello agenti

**Richiesta**: un riquadro interattivo che mostri quali agenti lavorano su quale task e in quale fase.

**Valutazione**: il pannello **appartiene alla Task 7 [Mission Control]**, non alla Task 8.

Motivazione:
1. La Task 7 è già definita nel backlog come telemetria di agenti e modelli più dashboard read-only. Il pannello è la stessa informazione: agente, task, fase, stato.
2. La Task 8 ha come obiettivo l'apprendimento. Un pannello di stato dei lavori non è una funzione di studio, e inserirlo lì duplicherebbe la Task 7.
3. Il dato (task, owner, fase) viene dal backlog e dai dispatch, non dalla knowledge base. Questo lo rende un problema di osservabilità, non di apprendimento.

Conseguenze:
- Il pannello non si implementa nella Task 8.
- Il Frontend della Task 7 lo costruisce usando la stessa libreria di componenti del resto della dashboard.
- Dipendenza: il dato deve esistere come contratto read-only (vedi Q2). Senza una fonte affidabile di fase, il pannello sarebbe un'interfaccia senza dati reali: non si inventano valori.

Riuso: la coda di revisione degli item generati **riusa** la rotta `review-queue` della Task 6 fase 1, già implementata e verificata in locale dal Commander. Non si crea una seconda coda.

---

## 9. Requisiti non funzionali

| Area | Requisito |
|---|---|
| Costo | Costo AI zero. Nessuna chiamata a provider in questa Task. |
| Quota D1 | Letture della coda e delle carte senza scritture. Scritture solo per risposte e revisioni. |
| CPU | Generazione in batch rispettando il limite di 10 ms per invocazione (KC §3: un messaggio elabora al massimo ~200 KB). |
| Sicurezza | `withPrincipal` su ogni rotta. Input Zod al confine. Nessun markup dal contenuto delle fonti. |
| Accessibilità | Quiz navigabile da tastiera; etichetta di provenienza leggibile da screen reader (verifica da UX). |
| Lingua | Interfaccia in italiano (lingua UI di fallback del progetto). |
| Osservabilità | Solo `ops_events` con numeri e codici: `learning_generated`, `learning_rejected`, `insufficient_items`. |

---

## 10. Domande aperte per l'utente

Le domande sono ordinate per impatto sullo scope.

**Q1 — Metodo di generazione delle domande** (decide se la Task 8 usa AI)
- A) Solo deterministico (cloze e vero/falso costruiti dai chunk, senza AI). Costo zero garantito. Domande meno naturali.
- B) Deterministico + AI su provider gratuito verificato (es. Workers AI dentro il limite giornaliero), con bozze sempre `unverified`. Più qualità, richiede verifica quota e una tabella di capability.
- C) Scrittura manuale da parte dell'utente, con il sistema che fornisce solo la citazione e la verifica di verbatim.
Conseguenza: A e C non richiedono nuovi provider. B richiede una verifica prima della Task 8 e non può essere attivata in questa fase.

**Q2 — Pannello agenti (Task 7)**: confermi che il pannello appartiene alla Task 7 e non alla Task 8? Il dato di fase viene dal backlog di Talia o da un registro che il team mantiene nel repo? Senza questa fonte il pannello non mostra valori reali.

**Q3 — Nomi delle rotte**: approvi la bozza di §7 o preferisci un altro prefisso?

**Q4 — Soglia minima per un quiz**: 4 item approvati è accettabile, o preferisci una soglia diversa?

**Q5 — Cancellazione di una fonte**: gli item generati da quella fonte devono sparire o restare consultabili come storico non pubblicabile?

**Q6 — Nuova versione di una fonte**: gli item della versione precedente devono essere rigenerati automaticamente o solo proposti come nuove bozze?

**Q7 — Regola di ripasso**: accettiamo un algoritmo semplice e deterministico (proposta in US-4) o hai una preferenza su un metodo specifico?

**Q8 — Task 7 e Task 8 in parallelo**: il pannello della Task 7 e l'apprendimento della Task 8 possono partire insieme, perché non condividono file né contratti. Il Backend è occupato con la Task 6, quindi la Task 8 può partire solo se il Backend è libero o se un altro Backend prende il lavoro.

---

## 11. Tracciabilità e limiti di questa analisi

- Tutte le decisioni di design citate sono verificate nei file letti (KC, S, Notes). Nessuna è presa per assunzione, eccetto quanto marcato **[Ipotesi]**.
- Il pannello agenti non è stato valutato sul codice della Task 7, perché questa fase non apre la Task 7.
- La regola di ripasso (US-4) e la soglia di quiz (AC-3.4) sono proposte, non misurate.
- La verifica "nessuna chiamata AI" (AC-1.4) richiede un test: oggi non esiste.
- Nessun comando è stato eseguito. Nessun file di codice è stato modificato.
