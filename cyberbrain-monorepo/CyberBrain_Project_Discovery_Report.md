# CyberBrain — Project Discovery Report
Versione 1.1 — a cura del Commander, con contributo di Senior IT Architect e revisione indipendente di Senior QA Engineer
Data: 2026-12-02

## 1. Stato reale del workspace
La cartella di progetto primaria (`userWorkSpace`) è **vuota**: nessun repository, nessun file di configurazione, nessun artefatto SpecKit pre-esistente. Si parte da zero (greenfield). Nessun codice da riusare, quindi il principio Ponytail "verifica se esiste già" si applica solo a decisioni e convenzioni future, non a codice attuale.

## 2. Verifica SpecKit / RTK / Ponytail nell'ambiente effettivamente accessibile
**Esito: nessuno dei tre è invocabile direttamente da Talia in questo runtime.**
- Il tool di esecuzione shell del Commander ha restituito errore (`filesystem read confinement is unavailable on this platform`): Talia **non può eseguire comandi CLI** in questa sessione (niente `git`, `node`, `wrangler`, `specify`, `rtk`, `ponytail`).
- Da documentazione ufficiale Spec Kit: i comandi di processo (`/speckit.specify`, `/speckit.plan`, ecc.) **girano dentro il coding agent locale** (es. Claude Code), non in un terminale standalone, e richiedono prima `specify init` con la CLI Python (`specify-cli`, via PyPI o `uvx`). Questo conferma il punto 4.4 del brief: SpecKit vive nell'ambiente locale dell'utente, non in Talia.
- RTK e Ponytail: nessuna evidenza di installazione verificabile da qui; il brief stesso li assume presenti solo lato Claude Code locale. **Non presumere disponibilità.**
- Conclusione operativa: Talia (Commander) **prepara istruzioni/specifiche precise** da eseguire nella sessione Claude Code locale dell'utente; non finge di aver eseguito comandi locali.

## 3. Modalità di collaborazione Talia ↔ workflow locale
1. Talia coordina requisiti, architettura, task Talia-side (to-do di progetto) e revisione dei deliverable.
2. L'utente (o Claude Code) esegue effettivamente `specify init`, i comandi `/speckit.*`, RTK e Ponytail nell'ambiente locale.
3. Gli artefatti SpecKit (spec, plan, tasks nel repo) restano l'**unica fonte di verità per lo sviluppo**; le to-do di progetto Talia referenziano quegli artefatti, non li duplicano.
4. Prossimo passo concreto: prima di scrivere codice, l'utente deve eseguire localmente `specify init` + `/speckit.constitution` (una volta) e poi `/speckit.specify` per la prima feature (Fondazione repo). Il Commander può fornire il testo da incollare in quei comandi.

## 4. Architettura proposta (contributo Senior IT Architect, verificato dal Commander)
Un solo Worker Hono modulare (i confini sono dati da moduli/binding, non da micro-deploy) + un consumer Queues separato per l'ingestione asincrona.

- **Ingestion**: upload → registrazione fonte in D1 → file originale in R2 → pipeline a passi idempotenti su Queues (1 messaggio = 1 passo, non 1 per chunk), stato tracciato in D1, hash del testo per evitare rilavorazioni, quarantena per injection.
- **Knowledge Core (D1 come fonte di verità)**: fonti, documenti, versioni, chunk con offset/hash, concetti/relazioni con evidenza collegata, provenienza a due assi (`origin` × `review_status`), controllo accessi per `owner_id`.
- **Search/RAG**: FTS5 D1 sempre disponibile come base; Vectorize come indice derivato e rigenerabile (dietro feature flag, non sul percorso critico); fusione ibrida (RRF) solo quando il vettoriale è attivo; citazioni costruite da D1, mai generate dal modello.
- **AI layer**: router con registro capability/cost_class (`free_local` / `free_quota` ammessi, `unknown` bloccato di default); nessun provider obbligatorio; degradazione esplicita se quota esaurita → ricerca con estratti, senza generazione.
- **Mission Control**: log append-only nel backend (eventi, durate, esiti, token quando il provider li restituisce realmente), nessun testo di prompt salvato; telemetria Talia solo se il runtime la espone, con distinzione misurato/stimato/non disponibile.

## 5. Limiti e costi Cloudflare Free (verificati via ricerca web, fonti ufficiali Cloudflare + aggregatori, 2026-12-02)
| Servizio | Piano Free | Nota |
|---|---|---|
| Workers | 100.000 richieste/giorno, CPU ~10ms/invocazione | Parsing PDF pesante non ci sta: serve chunking a passi piccoli |
| D1 | incluso nel free, quota di righe scritte/giorno | Write amplification di FTS5 da misurare su campione prima di import massivi |
| R2 | 10 GB storage gratis | **Non verificata con fonte primaria in questa fase**: l'ipotesi "richiede metodo di pagamento in account" non è confermata da una fonte citabile; da verificare prima di creare un bucket. Nessun bucket creato senza conferma esplicita utente |
| Queues | ora incluse nel piano Free, 10.000 operazioni/giorno | Confermato da changelog Cloudflare community (2025) |
| Vectorize | **gratuito confermato**: FAQ ufficiale pricing Cloudflare ("the Workers free tier will always include the ability to prototype and experiment with Vectorize for free") | ~5M dimensioni memorizzate (~6.500 chunk a 768-dim), ~30M dimensioni interrogate/mese, 100 indici — cifre confermate dalla fonte primaria |
| Workers AI | 10.000 Neuron/giorno gratis, reset 00:00 UTC; oltre soglia le chiamate falliscono (no fallback automatico a pagamento) | Adatto a inferenza leggera/embeddings a basso volume, non a uso intensivo |

**Rischio trasversale**: Vectorize gratuito è ora confermato da fonte primaria (vedi sopra); resta da verificare solo l'eventuale necessità di metodo di pagamento per R2. Prima di impegnarsi su R2, verificare direttamente nel dashboard Cloudflare dell'utente (azione che richiede approvazione, non eseguita in questa fase). *Nota di revisione QA*: la versione 1.0 di questo report sovrastimava l'incertezza su Vectorize; corretto in v1.1 dopo revisione indipendente.

## 6. Provider AI utilizzabili senza spesa aggiuntiva
- **Cloudflare Workers AI**: 10.000 Neuron/giorno gratis — utilizzabile per embeddings/inferenza leggera, nessun costo se si resta sotto soglia, nessun fallback silenzioso a pagamento da implementare.
- **Ollama locale**: zero costo, nessuna quota, ma richiede hardware locale dell'utente e non è accessibile da un Worker Cloudflare in produzione — utile solo per sviluppo locale o per un layer self-hosted separato, non per il backend edge.
- Altri provider (OpenAI, Anthropic API, ecc.): esclusi per default, nessuna verifica di gratuità trovata; da attivare solo con approvazione esplicita e solo se emergerà un bisogno non coperto dai due sopra.

## 7. Fattibilità Mission Control / telemetria
- Fattibile una versione minima: log applicativo in D1 (eventi, durate, esiti) scritto dal nostro stesso backend — dati reali, non stimati.
- Token effettivi: disponibili solo se il provider li restituisce nella risposta (es. Workers AI può esporre uso); da verificare per modello specifico quando si implementa l'AI layer.
- Telemetria sugli agenti Talia stessi (get_team_usage, ecc.): non verificata in questa fase — nessuna evidenza che questo runtime Talia esponga tali metriche al Commander via MCP o altro meccanismo. Da trattare come backlog separato (skill `observability-ai-telemetry`), non come requisito bloccante per l'MVP.

## 8. Skill e connettori: stato
- Skill selezionate per questo progetto e disponibili: `rag-knowledge-engineering`, `cloudflare-development`, `llm-agent-engineering` (lette e in uso per questo task), più `secure-development` e `observability-ai-telemetry` disponibili a catalogo.
- Connettori: nessuno verificato come connesso in questa sessione (es. GitHub, Cloudflare dashboard) — da verificare quando serve un'azione concreta (push repo, deploy).
- Nessuna skill o connettore mancante blocca la fase di discovery; bloccheranno le fasi di implementazione/deploy se non confermati prima.

## 9. Rischi principali
1. Vectorize gratuito confermato da fonte primaria, ma resta prudente tenerlo fuori dal percorso critico in M1-M2 (FTS5 come base, Vectorize dietro feature flag) per non bloccare l'MVP su un servizio non ancora testato in pratica dal progetto.
2. R2: l'ipotesi "richiede metodo di pagamento" non è verificata con fonte primaria → nessun bucket creato senza conferma esplicita dell'utente; fallback temporaneo: testo estratto in D1. Se un metodo di pagamento risultasse effettivamente necessario, va trattato come rischio di spesa accidentale anche per Queues/Vectorize una volta associato all'account (non solo per provider AI a pagamento).
3. CPU limit Workers (10ms): parsing documenti pesanti non regge in un singolo invocation → pipeline a step piccoli e idempotenti.
4. Quota scritture D1 e write amplification FTS5 non misurata: import massivi rischiano di saturare la quota giornaliera → ritmo controllato + misura su campione.
5. Talia non ha esecuzione CLI in questo runtime → SpecKit/RTK/Ponytail vanno eseguiti dall'utente/Claude Code; rischio di divergenza tra artefatti SpecKit e to-do Talia se non sincronizzati manualmente.
6. Nessun provider AI a pagamento deve attivarsi per fallback silenzioso: da bloccare esplicitamente nel codice del router AI (capability `unknown` → rifiutato di default).
7. Deriva del modello di embedding: cambiare provider/modello in futuro richiede rigenerare tutti i vettori esistenti; mitigazione prevista (`embedding_model` + `text_hash` in schema) ma va trattata come rischio esplicito, non solo come dettaglio implementativo.
8. Contenuti di dominio sensibili (campioni di exploit/malware, CVE, dati riservati) importati nella KB cyber security: nessuna politica di gestione definita in questa fase — da affrontare prima di abilitare import non controllati.

## 10. Prime due milestone proposte
**M1 — Fondazione** (owner: DevOps + Backend, review: Architect)
Monorepo (web Vite/React, worker, schema condiviso), `wrangler.jsonc` con binding per ambiente, D1 locale + migrazioni Drizzle, CI con tsc/vitest/check segreti, `wrangler deploy --dry-run`.
*Accettazione*: preflight verde in locale (definizione da fissare in sede di piano: minimo `tsc --noEmit` + `vitest run` + lint + check segreti), zero segreti nel repo, zero risorse cloud create senza approvazione, healthcheck locale funzionante.

**M2 — Knowledge Core** (owner: Backend, review: QA + Architect)
Ingest testo/Markdown (PDF in fase successiva), schema con provenienza e ACL per `owner_id`, ricerca FTS5 con citazioni verbatim e offset reali, quarantena per contenuti con injection.
*Accettazione*: reingest dello stesso file non duplica (hash); isolamento dati per utente verificato con test che tenta accesso cross-owner e si aspetta rifiuto; golden set di 20-30 query con recall@5 misurato e soglia minima da fissare in fase di piano (es. ≥0.7) non solo "misurato"; righe scritte per documento misurate con soglia di allarme esplicita rispetto alla quota giornaliera D1.

*Nota QA*: i criteri M1/M2 sopra sono stati resi più specifici in v1.1 dopo revisione indipendente (in v1.0 "preflight verde" e "isolamento testato" erano generici senza soglie/metodo).

## 11. Decisioni in attesa di approvazione utente
- Creazione repository Git (locale o remoto GitHub).
- Creazione di qualsiasi risorsa Cloudflare reale (account, D1, R2, Queues, Vectorize) — nessuna creata in questa fase.
- Attivazione account Cloudflare con metodo di pagamento per R2 (anche se nominalmente gratuito sotto soglia).
- Esecuzione locale di `specify init` e prima `/speckit.constitution` (azione dell'utente/Claude Code, non di Talia).

## 12. Conclusione
Nessun codice o deploy è stato prodotto in questa fase, come previsto dal brief (§13: "Attendi approvazione prima di deploy..."). Il report è pronto per la revisione umana e per sbloccare la Milestone 1 (Fondazione), subordinata a: (a) conferma dell'architettura proposta, (b) conferma di procedere senza bucket R2 nella primissima iterazione, (c) avvio locale di SpecKit da parte dell'utente.
