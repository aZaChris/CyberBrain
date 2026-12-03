# Task 8 [Learning] — specifica UX/UI

Stato: **progetto, nessun codice**. Fonti: `apps/api/docs/learning-task8-requirements.md` (§0, §5, §6, §7), `apps/api/src/routes/learning.ts`, `apps/api/src/learning/schemas.ts`.
Lingua interfaccia: italiano. Il frontend parte solo da questo documento.

---

## 0. Principi di interfaccia

- Niente dashboard generica. La schermata principale è lo studio: cosa ripassare oggi, poi quiz e percorsi.
- Ogni item mostra sempre la fonte. Una domanda senza citazione non si visualizza (V2): la UI la nasconde e registra il motivo, senza mostrare un item incompleto.
- Lo stato di verifica è sempre visibile e mai ridotto a un colore. Un suggerimento non verificato non si presenta come conoscenza approvata.
- Le risposte dell'API vanno trattate come contratto: nessun campo viene inventato lato client. Dove manca un dato, la UI dichiara "non disponibile".
- Il testo delle fonti è dato, non markup: si rende come testo semplice, senza `innerHTML`.

---

## 1. Vocabolario e distinzione visiva (obbligatoria)

Le quattro etichette arrivano da `provenance.label` (contratto Zod, `schemas.ts`). Non esistono altre etichette.

| Etichetta API | Testo visibile (italiano) | Significato | Trattamento visivo |
|---|---|---|---|
| `contenuto_originale` | **Fonte originale** | Passaggio verbatim di un documento indicizzato | Icona documento, bordo neutro, citazione sempre espansa |
| `nota_utente` | **Nota personale** | Scritta dall'utente | Icona nota, bordo neutro, etichetta esplicita di autore |
| `suggerimento_non_verificato` | **Bozza non verificata** | Generata dal sistema, da approvare | Bordo tratteggiato, icona di attesa, testo "Non ancora approvata: non entra nei quiz" |
| `conoscenza_approvata` | **Conoscenza approvata** | Bozza approvata da una revisione umana | Icona di conferma, bordo pieno, testo "Approvata da te il <data>" |

Regole:
- Il colore non è l'unico canale: ogni stato ha testo e icona.
- **Sintesi AI**: nel contratto attuale non esiste un'etichetta per le sintesi AI, perché il provider AI è disattivato (D-1). Nessuna schermata mostra "sintesi AI". Se in futuro verrà abilitata, servirà una nuova etichetta e una nuova decisione (vedi §9).
- Le bozze non verificate hanno una tonalità distinta dalle approvate, ma il contrasto deve restare sopra soglia WCAG AA (vedi §8).

---

## 2. Stati comuni

Ogni schermata con dati gestisce questi stati, con un messaggio specifico per ciascuno:

| Stato | Quando | Messaggio e azione |
|---|---|---|
| Caricamento | Richiesta in corso | Scheletro con testo "Caricamento in corso…". Annuncio `aria-live="polite"` solo all'inizio, non a ogni aggiornamento |
| Vuoto | Lista con 0 elementi | Testo specifico per schermata (vedi §4) e azione primaria verso la sorgente da generare |
| Errore di rete o 503 | `503 { status: "degraded", db: "unreachable" }` | "Il database non è raggiungibile. Riprova tra poco." Pulsante "Riprova". La risposta non viene persa: la UI mantiene la scelta e la rimanda |
| 401 | Nessun principale | "Accesso richiesto." Nessun dato mostrato |
| 400 | Input non valido | Messaggio sul campo interessato; in produzione non si mostrano i dettagli Zod grezzi |
| 404 | Item inesistente o di altro owner | "Elemento non disponibile." Torna all'elenco. Non si rivela se esiste |

---

## 3. Flussi per user story

### US-1 Generare bozze da una fonte

**Passi**
1. Dalla pagina "Fonti" o dalla scheda di una fonte, l'utente sceglie "Crea bozze di studio".
2. Conferma (pulsante primario). Nessun invio automatico.
3. Stato di caricamento della generazione.
4. Esito: bozze create (201) oppure nessuna bozza (200 con `warnings`).
5. La UI porta alla coda "Da approvare" con le bozze nuove.

**Uscite**
- 201, `created` > 0: riepilogo "Create N bozze, M duplicate già presenti". Pulsante "Rivedi le bozze".
- 200, `created` vuoto (AC-1.5): messaggio con i motivi dai `warnings` (es. testo troppo breve, CL-1). Nessuna bozza fittizia.
- 400: un solo parametro tra fonte e chunk (la UI invia sempre `sourceId`).
- 503: vedi §2.

**Endpoint**: `POST /api/learning/generate`. Corpo `{ sourceId }`.

### US-2 Revisionare le bozze (approva o rifiuta)

**Passi**
1. Elenco "Da approvare" da `GET /api/learning/items?status=unverified`.
2. Ogni bozza mostra domanda o carta, citazione completa (fonte, versione, passaggio, hash breve), etichetta "Bozza non verificata".
3. L'utente sceglie "Approva" o "Rifiuta". Per le carte, la scelta è sul retro, dopo aver letto la risposta e la citazione.
4. Risposta: la bozza esce dalla coda e si aggiorna lo stato.

**Idempotenza (AC-2.2)**: se la stessa decisione è già registrata, la rotta risponde `200` senza riscrittura. La UI non mostra errore: mostra lo stato attuale come esito normale.

**Conflitto (409 `decision_conflict`)**: l'item è già stato deciso in modo diverso, per esempio in un'altra scheda. La UI non sovrascrive. Mostra "Questa bozza è già stata <approvata/rifiutata>. Aggiorno l'elenco." e ricarica l'item. Nessun pulsante "forza".

**Uscite**
- 200: conferma breve nella lista; la bozza sparisce dalla coda "Da approvare".
- 404: "Elemento non disponibile", torna alla lista.
- 409: vedi sopra.
- 400 (`invalid_body`): errore tecnico, testo generico, nessun dettaglio grezzo.

**Endpoint**: `POST /api/learning/items/:id/review`, corpo `{ decision: "approved" | "rejected" }`.

**Coda di revisione**: vedi §9, decisione aperta. Fino alla decisione la UI usa solo la coda di apprendimento.

### US-3 Quiz a scelta multipla

**Passi**
1. Dalla pagina "Studio" l'utente sceglie "Avvia quiz" e una dimensione (default 10, massimo 50).
2. `GET /api/learning/quiz?size=N` restituisce domande solo approvate.
3. Per ogni domanda: l'utente sceglie un'opzione e conferma con "Rispondi".
4. Dopo la risposta: esito (corretto o sbagliato), citazione completa della domanda (AC-3.2), pulsante "Domanda successiva".
5. Alla fine: riepilogo con numero di risposte corrette e un elenco di passaggi da riprendere, ciascuno con la fonte.

**Uscite**
- 200: avvio quiz.
- 422 `insufficient_items` con `available` e `required` (= 4): "Ti servono almeno 4 bozze approvate per un quiz. Ne hai N." Pulsante "Vai alla revisione". Il quiz non si avvia.
- 400 (`invalid_query`): dimensione non valida; la UI offre solo valori tra 1 e 50.
- 503: vedi §2.

**Risposta**: `POST /api/learning/answers` con `{ itemId, selectedOrdinal }`. Esiti: 200 con `correct`, `citation`, `dueAt`; 400 `invalid_option` o `item_not_approved`; 404.

**Nota di contratto**: il quiz non espone quale opzione è corretta prima della risposta. La UI non deve dedurlo.

### US-4 Ripasso programmato

**Regola dichiarata**: intervalli fissi `[1, 3, 7, 16, 35]` giorni, legati alla serie di risposte corrette consecutive. Un errore riporta la carta al primo intervallo. Il mapping esatto tra serie e intervallo va confermato nel test tabellare del backend.

**Testo da mostrare all'utente** (dopo ogni risposta, nella scheda):
- Corretta: "Ricordata. Riapparirà tra X giorni." Il valore X viene da `dueAt`, calcolato come differenza dalla data di oggi.
- Errata: "Da rivedere. Riapparirà domani." (intervallo minimo).
- Sotto al pulsante "Come funziona": "Le carte tornano dopo intervalli fissi: 1, 3, 7, 16 e 35 giorni. Una risposta sbagliata riporta la carta al primo intervallo."

**Passi**
1. Pagina "Ripasso di oggi": `GET /api/learning/review-due?limit=20`, ordinate per scadenza.
2. Flashcard fronte/retro. Dopo aver girato la carta, due pulsanti: "Ricordavo" e "Non ricordavo" (valori API `remembered` / `forgot`).
3. Dopo l'invio, la carta esce dalla coda locale e il contatore si aggiorna.

**Uscite**
- Coda vuota: "Nessuna carta da ripassare oggi. La prossima scadenza è il <data>." Se non ci sono carte programmate: "Approva delle bozze per iniziare il ripasso." (vedi §4).
- 400 `item_not_approved`: la carta non è più valida; la rimuove dalla coda e mostra "Questa carta non è più disponibile".
- 503: la risposta non viene persa silenziosamente. La UI tiene la scelta visibile e chiede di riprovare.

**Lettura senza scrittura (AC-4.4)**: aprire la pagina non registra nulla; la scrittura avviene solo con una risposta esplicita.

**Endpoint**: `GET /api/learning/review-due`, `POST /api/learning/answers` con `{ itemId, result }`.

### US-5 Percorsi di apprendimento

**Stato**: le rotte dei percorsi non sono ancora nel `routes/learning.ts` letto. Il backend ha ricevuto il completamento della US-5 con la migrazione `0007_learning_paths.sql`. Questa sezione descrive il flusso richiesto; le forme dei payload vanno confermate sul contratto finale.

**Passi**
1. Pagina "Percorsi": elenco con titolo e avanzamento "N di M item con risposta".
2. "Nuovo percorso": titolo (testo) e selezione di item approvati del proprio owner (AC-5.1).
3. Riordino con pulsanti "Sposta su" e "Sposta giù" (tastiera ok). Il trascinamento non è l'unico modo (vedi §8).
4. Pagina del percorso: elenco ordinato con per ogni item la fonte, lo stato di risposta e il link allo studio.

**Uscite**
- Percorso senza item approvati (AC-5.3): "Questo percorso non è completabile: nessun item approvato." Il pulsante "Completa" è disabilitato con testo esplicito, non grigio muto.
- Percorso di altro owner: 404, "Elemento non disponibile".
- Riordino: l'ordine cambia, non le citazioni (AC-5.4).

**Avanzamento**: "N di M" conta gli item con risposta registrata, non un voto.

### Accesso ai contenuti di riferimento

- Ogni schermata di studio ha un link "Vai alla fonte" che apre la pagina della fonte nel punto del passaggio (`chunkId`, `charStart`, `charEnd`).
- Se la fonte non è più disponibile (CL-4), il link non compare e il testo dice "La fonte non è più disponibile. La citazione resta come storico."

---

## 4. Schermate

Per ogni schermata: scopo, dati mostrati, endpoint, stati.

### S1 Studio (home del modulo)
- **Scopo**: punto di ingresso con tre azioni: ripasso di oggi, quiz, percorsi.
- **Dati**: numero di carte in scadenza (dalla coda di ripasso), numero di bozze da approvare, numero di item approvati.
- **Endpoint**: `GET /api/learning/review-due?limit=20`, `GET /api/learning/items?status=unverified`, `GET /api/learning/items?status=approved`.
- **Stati**: caricamento (scheletro delle tre card); vuoto (vedi S6); errore (§2).

### S2 Ripasso di oggi
- **Dati**: carta (fronte), pulsante "Gira", retro con risposta e citazione, etichetta di provenienza, testo della regola di intervallo.
- **Endpoint**: `GET /api/learning/review-due`, `POST /api/learning/answers`.
- **Stati**: caricamento; coda vuota con prossima scadenza; carta in invio (pulsanti disabilitati); esito con testo dell'intervallo; 400 `item_not_approved`; 503.

### S3 Quiz
- **Dati**: domanda, opzioni come testo, numero di domanda "N di M", etichetta di provenienza, esito, citazione dopo la risposta.
- **Endpoint**: `GET /api/learning/quiz?size=N`, `POST /api/learning/answers`.
- **Stati**: avvio; 422 `insufficient_items`; in corso; riepilogo finale; errore.

### S4 Revisione bozze ("Da approvare")
- **Dati**: domanda o carta, risposta prevista, citazione completa, stato "Bozza non verificata", azioni approva/rifiuta.
- **Endpoint**: `GET /api/learning/items?status=unverified`, `POST /api/learning/items/:id/review`.
- **Stati**: vuoto "Nessuna bozza da approvare. Genera bozze da una fonte."; caricamento; 409 con ricarica; 404; 503.

### S5 Elenco conoscenza approvata
- **Dati**: item approvati con etichetta "Conoscenza approvata", data di approvazione, fonte.
- **Endpoint**: `GET /api/learning/items?status=approved`.
- **Stati**: vuoto "Non hai ancora approvato nulla. Approva una bozza per iniziare."; caricamento; errore.

### S6 Creazione bozze da fonte
- **Dati**: fonte scelta, numero di bozze create o duplicate, motivi dei `warnings`.
- **Endpoint**: `POST /api/learning/generate` con `{ sourceId }`.
- **Stati**: caricamento; successo 201; nessuna bozza 200 con motivi; 400; 503; "Nessuna fonte indicizzata": non genera nulla e rimanda al caricamento di una fonte (CL-9).

### S7 Percorsi
- **Dati**: titolo, avanzamento "N di M", stato completabile o no.
- **Endpoint**: rotte dei percorsi da confermare (vedi US-5).
- **Stati**: vuoto "Nessun percorso. Crea un percorso con item approvati."; percorso senza item approvati; 404.

---

## 5. Revisione delle bozze: sintesi di comportamento

| Caso | Esito API | Cosa vede l'utente |
|---|---|---|
| Prima approvazione | 200 | Bozza nella lista "Approvate" |
| Stessa approvazione ripetuta | 200, nessuna riscrittura | Stesso esito, nessun errore |
| Decisione opposta a quella registrata | 409 `decision_conflict` | Messaggio di conflitto e ricarica, nessuna sovrascrittura |
| Altro owner o inesistente | 404 | "Elemento non disponibile" |

---

## 6. Accessibilità

- **Tastiera**: ogni azione raggiungibile con Tab. Quiz: frecce su e giù per le opzioni, Invio o Spazio per selezionare, Invio per confermare. Flashcard: Invio o Spazio per girare la carta; i pulsanti "Ricordavo" e "Non ricordavo" sono nell'ordine di lettura.
- **Focus**: dopo una risposta il focus va sull'esito; dopo "Domanda successiva" va sulla nuova domanda; dopo un'approvazione va sulla bozza successiva, o sull'intestazione della lista se non ce ne sono. Il focus visibile è sempre presente, con contorno di almeno 2 px.
- **Ruoli ARIA quiz**: l'elenco delle opzioni è `role="radiogroup"` con etichetta collegata alla domanda (`aria-labelledby`); ogni opzione è `role="radio"` con `aria-checked`. Il feedback dopo la risposta è in una regione `aria-live="polite"`.
- **Ruoli ARIA flashcard**: la carta è un contenuto con etichetta "Carta, fronte" o "Carta, retro"; il pulsante "Gira" ha `aria-expanded`. Il cambio di lato viene annunciato.
- **Etichetta di provenienza**: testo reale, non solo icona o colore. L'icona ha `aria-hidden="true"`.
- **Contrasto**: testo normale almeno 4,5:1; testo grande e componenti di interfaccia almeno 3:1 (WCAG AA). La verifica effettiva va fatta sui colori scelti, non dichiarata.
- **Movimento**: nessuna animazione obbligatoria per capire lo stato; rispetto di `prefers-reduced-motion`.
- **Lingua**: `lang="it"` sulla pagina.
- **Riduzione del testo**: la citazione è espandibile ma non si nasconde del tutto: resta leggibile senza azioni aggiuntive.

---

## 7. Copy di riferimento

| Contesto | Testo |
|---|---|
| Bozza non verificata | "Non ancora approvata. Non entra nei quiz." |
| Approvazione | "Approvata. Ora può entrare nei quiz e nel ripasso." |
| Rifiuto | "Scartata. Non verrà usata." |
| Conflitto 409 | "Questa bozza è già stata {approvata o rifiutata}. Aggiorno l'elenco." |
| Quiz insufficiente | "Per un quiz ti servono almeno 4 bozze approvate. Ne hai {N}." |
| Ripasso corretto | "Ricordata. Riapparirà tra {X} giorni." |
| Ripasso errato | "Da rivedere. Riapparirà domani." |
| Spiegazione ripasso | "Le carte tornano dopo intervalli fissi: 1, 3, 7, 16 e 35 giorni. Una risposta sbagliata riporta la carta al primo intervallo." |
| Coda vuota | "Nessuna carta da ripassare oggi." |
| Fonte non disponibile | "La fonte non è più disponibile. La citazione resta come storico." |
| Errore database | "Il database non è raggiungibile. Riprova tra poco." |

---

## 8. Verifiche previste per il frontend

Da eseguire quando esiste il frontend, non ora:
- Test di interazione da tastiera su quiz, flashcard e approvazione.
- Verifica di contrasto sui colori effettivi delle quattro etichette.
- Controllo che nessun item senza citazione completa venga mostrato.
- Test degli stati vuoto, caricamento, errore, 409, 422 e 404.
- Controllo visivo a 390 px e a 1440 px.

Questo documento non rappresenta una verifica eseguita: è una specifica.

---

## 9. Decisioni aperte (richiedono scelta dell'utente)

Nessuna di queste è decisa in questo documento.

1. **Coda di revisione unica.** Oggi le bozze di apprendimento si approvano da `POST /api/learning/items/:id/review`, mentre la coda della Task 6 (`/api/review-queue`) copre solo altre tabelle. Opzioni:
   - A) Coda separata solo per l'apprendimento. Più semplice; due punti di revisione.
   - B) Una coda unica che mostra anche le bozze di apprendimento. Un solo punto di revisione; richiede modifica al modulo della Task 6.
2. **Percorsi: stato completato.** Un percorso è "completato" quando tutti gli item hanno una risposta, o quando sono anche corrette? Oggi la specifica dice solo "N di M con risposta".
3. **Dimensione del quiz.** Il default proposto è 10 (massimo 50). Confermi o preferisci un altro valore?
4. **Quante carte mostrare nel ripasso.** Il limite proposto è 20. Confermi?
5. **Sintesi AI.** Nessuna etichetta è prevista finché l'AI è disattivata. Quando ne parleremo, serve una nuova decisione su etichetta e fiducia.
6. **Scelta dell'utente sulle bozze non verificate.** Il requisito V6 consente di includere le bozze non verificate solo con una scelta esplicita. Oggi non è previsto. Vuoi che esista?
7. **Origine delle fonti nella generazione.** La UI deve scegliere una fonte da un elenco. La rotta di elenco fonti va confermata con il backend (`routes/sources.ts`, non letto in questa fase).
8. **Forma delle risposte dei percorsi e di `review-due`.** I payload definitivi dei percorsi (US-5) e i campi di `review-due` vanno confermati dal contratto Zod finale prima dell'implementazione del client.

---

## 10. Limiti di questo documento

- Il ripasso mostra intervalli dichiarati, non misurati. Il mapping esatto tra serie di risposte e intervallo è da confermare nel test del backend.
- Le rotte dei percorsi non erano presenti nel codice letto. Le sezioni che le riguardano sono una specifica da verificare.
- Non è stato eseguito alcun render, controllo di contrasto o test di interazione: non esiste ancora un frontend.
