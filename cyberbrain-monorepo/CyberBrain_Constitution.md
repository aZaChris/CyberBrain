# CyberBrain — Constitution

Principi permanenti e non negoziabili. Prevalgono su preferenze tecnologiche, scadenze e comodità implementativa. Una feature che viola un principio non viene implementata: si cambia la feature o si emenda esplicitamente questa costituzione.

**1. Spesa AI aggiuntiva pari a zero.**
Nessun servizio AI, API, upgrade di piano o risorsa a consumo viene attivato senza approvazione umana esplicita e preventiva. Prezzi, quote e limiti vanno verificati su documentazione ufficiale prima che l'architettura dipenda da un servizio.

**2. Nessun fallback a pagamento silenzioso, con allerta prima della degradazione.**
Quando una quota gratuita si avvicina all'esaurimento o un provider non è disponibile, il sistema genera un alert visibile (dashboard/log/notifica) prima di degradare, così che l'utente possa intervenire; non commuta mai autonomamente su un provider fatturabile. Se l'esaurimento si verifica comunque, il sistema degrada in modo visibile e dichiarato. Ogni provider è registrato con una classe di costo, e una classe di costo non verificata è trattata come non utilizzabile.

**3. Il core funziona senza AI.**
Import, archiviazione, organizzazione, ricerca testuale e citazioni devono restare operativi anche con tutti i provider AI indisponibili. Le funzioni generative sono un livello aggiuntivo e opzionale, mai una dipendenza del percorso critico.

**4. Provenienza come requisito, non come metadato accessorio.**
Ogni affermazione presentata all'utente è riconducibile a fonte originale, documento e versione, chunk o posizione nel testo, data di acquisizione o verifica. Un contenuto senza provenienza ricostruibile non viene mostrato come conoscenza.

**5. Distinzione obbligatoria tra livelli di affidabilità.**
Contenuto originale, estratto, riassunto generato, affermazione del modello, nota dell'utente, conoscenza approvata e suggerimento non verificato sono stati distinti e visibili nel dato e nell'interfaccia. Nulla di non supportato dalle fonti viene presentato come verificato.

**6. I documenti importati sono input non attendibili.**
Il contenuto acquisito non può modificare istruzioni di sistema, prompt, configurazioni o comportamento degli agenti. Istruzioni, dati recuperati e output dei modelli restano separati per costruzione, e il materiale sospetto viene isolato invece di essere eseguito.

**7. Privilegio minimo e nessuna esecuzione arbitraria.**
Ogni componente riceve solo i permessi e i dati necessari al proprio compito; input e output sono validati ai confini. Il sistema non esegue codice o comandi provenienti da documenti, modelli o utenti.

**8. Segreti lato server e mai nei log.**
Credenziali e chiavi risiedono esclusivamente in configurazione server-side, non nel repository, nel client o nelle tracce di telemetria. La telemetria registra eventi e metriche, non contenuti sensibili né prompt integrali.

**9. Approvazione umana per ciò che è distruttivo, esterno o sensibile.**
Deploy, creazione o cancellazione di risorse, operazioni potenzialmente fatturabili, scritture verso sistemi esterni e cancellazioni di massa richiedono conferma umana. Gli agenti propongono; la persona decide.

**10. Minimalismo come disciplina (Ponytail).**
Prima di aggiungere codice si verifica cosa esiste già e si riusa; si preferiscono libreria standard e funzionalità native della piattaforma; si scrive il minimo che soddisfa davvero i requisiti. Astrazioni, dipendenze e wrapper non giustificati da un vincolo concreto non entrano nel progetto.

**11. La riduzione del codice non riduce correttezza, sicurezza né test.**
Validazione, gestione degli errori, accessibilità e controlli di sicurezza non sono materia di taglio; i test sono mirati su logica rischiosa, parser, rami condizionali, confini di sicurezza e isolamento dei dati. Ciò che è omesso, non verificato o rimandato viene dichiarato esplicitamente insieme ai rischi residui.

**12. Architettura indipendente dal dominio.**
La Cyber Security è il primo dominio applicativo, non un vincolo strutturale: modello dati, ingestion, ricerca e AI layer non assumono tassonomie o formati specifici di dominio. La specializzazione vive in configurazione, contenuti e viste, non nel nucleo.

**13. Cloudflare-first, senza vincolo tecnologico cieco.**
La piattaforma preferita è Cloudflare nel piano gratuito, ma ogni servizio viene adottato solo se la sua idoneità e il suo limite free sono verificati per il caso d'uso reale; si sceglie la soluzione più semplice che soddisfa i requisiti. Indici derivati (es. vettoriale) devono essere rigenerabili dalla fonte di verità, così che un servizio possa essere sostituito senza perdita di conoscenza.

**14. Verificabilità del lavoro e tracciabilità delle decisioni.**
Niente viene dichiarato completato senza test o evidenza; fatti osservati, ipotesi e verifiche eseguite restano distinti nella documentazione. Le decisioni architetturali e il debito tecnico differito sono registrati nel repository, che resta la fonte di verità condivisa insieme agli artefatti di specifica.

---

Note del Commander:

- Sono 14 principi (non 8-12 come indicato inizialmente nella richiesta): i punti con conseguenze operative distinte sono stati tenuti separati per rimanere verificabili (es. 1 vs 2: autorizzazione della spesa vs comportamento al degrado; 10 vs 11: cosa togliere vs cosa non togliere mai).
- Questo testo è pronto per essere incollato come input di `/speckit-constitution` nell'ambiente locale (Claude Code), poiché Talia non dispone di esecuzione CLI in questo runtime.
