/**
 * Tipi del contratto `/api/learning`, derivati da:
 * - apps/api/src/learning/schemas.ts (contratto Zod, di proprietà del Backend)
 * - apps/api/src/routes/learning.ts (forme di risposta effettive)
 *
 * Il Frontend non ridefinisce il contratto: lo riflette. Se il Backend cambia
 * un campo, questo file va aggiornato di conseguenza, non adattato con `any`.
 *
 * Stato alla fase 2: le rotte dei percorsi (US-5, `POST /paths`,
 * `GET /paths/:id`, `PUT /paths/:id/items`) sono montate in
 * `routes/learning.ts` e qui riflesse esattamente come lette in quel file e
 * in `learning/schemas.ts` (campi `pathResponseSchema`/`pathItemPublicSchema`).
 *
 * Limite dichiarato: non esiste una rotta `GET /api/learning/paths` (elenco).
 * Il backend espone solo creazione e lettura per id. La UI non inventa un
 * elenco server-side: tiene una cache locale (localStorage) degli id creati
 * in questa fase, dichiarata come tale nello schermo Percorsi.
 *
 * Campo `completed` (decisione utente 2026-12-03, ora in `pathResponseSchema`):
 * `completable` = il percorso ha almeno un item approvato (può iniziare a
 * essere studiato). `completed` = OGNI item approvato ha almeno una riga in
 * `study_progress` per l'owner (ripassato almeno una volta); `false` se non
 * ci sono item approvati (non "vacuously true"). Un percorso può essere
 * `completable:true` e `completed:false`, non il contrario. Il Frontend
 * legge `completed` dal Backend e non lo ricalcola.
 */

export const learningItemKindValues = ["flashcard", "quiz_mcq"] as const;
export type LearningItemKind = (typeof learningItemKindValues)[number];

export const learningReviewStatusValues = ["unverified", "approved", "rejected"] as const;
export type LearningReviewStatus = (typeof learningReviewStatusValues)[number];

export type ProvenanceLabel =
  | "contenuto_originale"
  | "nota_utente"
  | "conoscenza_approvata"
  | "suggerimento_non_verificato";

export interface Provenance {
  origin: "source_original" | "user_note";
  // Allineato al dominio reale della colonna `chunks.review_status`
  // (`apps/api/src/db/schema.ts`, vincolo CHECK IN ('unverified','approved',
  // 'rejected')): un chunk rifiutato in revisione resta citabile da item già
  // generati prima del rifiuto, quindi questo campo arriva davvero come
  // "rejected" nelle risposte reali (vedi QA 2026-12-03, difetto A). La
  // bijection origin×reviewStatus di `provenanceLabel` (solo unverified/
  // approved) resta un limite del Backend: qui riflettiamo il valore
  // ricevuto, non lo restringiamo.
  reviewStatus: LearningReviewStatus;
  sourceTrust: "untrusted" | "reviewed" | "trusted";
  label: ProvenanceLabel;
}

export interface Citation {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  versionId: string;
  versionNo: number;
  charStart: number;
  charEnd: number;
  headingPath: string | null;
  textHash: string;
  provenance: Provenance;
}

export interface OptionPublic {
  ordinal: number;
  label: string;
}

export interface LearningItem {
  id: string;
  kind: LearningItemKind;
  prompt: string;
  reviewStatus: LearningReviewStatus;
  createdAt: string;
  citation: Citation;
  options: OptionPublic[];
}

// ---------------------------------------------------------------------------
// POST /api/learning/generate
// ---------------------------------------------------------------------------

export interface GenerateRequest {
  sourceId?: string;
  chunkIds?: string[];
}

export interface GenerateResponse {
  created: string[];
  duplicates: number;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// GET /api/learning/items?status=unverified|approved
// ---------------------------------------------------------------------------

export interface ItemsQuery {
  status: "unverified" | "approved";
}

export interface ItemsResponse {
  items: LearningItem[];
}

// ---------------------------------------------------------------------------
// POST /api/learning/items/:id/review
// ---------------------------------------------------------------------------

export interface ReviewDecisionRequest {
  decision: "approved" | "rejected";
}

export interface ReviewDecisionResponse {
  id: string;
  kind: LearningItemKind;
  reviewStatus: LearningReviewStatus;
}

// Corpo di un 409 decision_conflict
export interface DecisionConflictBody {
  error: "decision_conflict";
  reviewStatus: string;
}

// ---------------------------------------------------------------------------
// GET /api/learning/quiz?size=N
// ---------------------------------------------------------------------------

export interface QuizQuery {
  size?: number;
}

export interface QuizResponse {
  items: LearningItem[];
}

// Corpo di un 422 insufficient_items
export interface InsufficientItemsBody {
  error: "insufficient_items";
  available: number;
  required: number;
}

// ---------------------------------------------------------------------------
// POST /api/learning/answers
// ---------------------------------------------------------------------------

export interface AnswerRequest {
  itemId: string;
  selectedOrdinal?: number; // quiz_mcq
  result?: "remembered" | "forgot"; // flashcard
}

export interface AnswerResponse {
  itemId: string;
  correct: boolean;
  citation: Citation;
  dueAt: string;
}

// ---------------------------------------------------------------------------
// GET /api/learning/review-due?limit=N
// ---------------------------------------------------------------------------

export interface ReviewDueQuery {
  limit?: number;
}

export interface ReviewDueResponse {
  items: LearningItem[];
}

// ---------------------------------------------------------------------------
// Risposte di errore comuni
// ---------------------------------------------------------------------------

export interface DbUnreachableBody {
  status: "degraded";
  db: "unreachable";
}

export interface GenericErrorBody {
  error: string;
  details?: unknown;
}

// ---------------------------------------------------------------------------
// US-5 Percorsi — POST /api/learning/paths, GET /api/learning/paths/:id,
// PUT /api/learning/paths/:id/items
// ---------------------------------------------------------------------------

export interface CreatePathRequest {
  title: string;
}

export interface CreatePathResponse {
  id: string;
  title: string;
  status: string;
}

export interface PathItemPublic {
  itemId: string;
  ordinal: number;
  kind: LearningItemKind;
  prompt: string;
  reviewStatus: LearningReviewStatus;
  citation: Citation;
}

export type PathCompletableReason = "no_items" | "no_approved_items";

export interface PathResponse {
  id: string;
  title: string;
  status: string;
  items: PathItemPublic[];
  progress: { answered: number; total: number };
  completable: boolean;
  completableReason?: PathCompletableReason;
  completed: boolean;
}

export interface PathItemsRequest {
  itemIds: string[];
}

// Corpo di un 400 invalid_items (US-5, AC-5.1)
export interface InvalidItemsBody {
  error: "invalid_items";
  itemIds: string[];
}
