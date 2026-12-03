import { apiRequest, type ApiResult } from "./client";
import type {
  AnswerRequest,
  AnswerResponse,
  CreatePathRequest,
  CreatePathResponse,
  GenerateRequest,
  GenerateResponse,
  ItemsResponse,
  PathItemsRequest,
  PathResponse,
  QuizResponse,
  ReviewDecisionRequest,
  ReviewDecisionResponse,
  ReviewDueResponse,
} from "./types";

/**
 * Funzioni tipizzate per `/api/learning`, una per rotta reale in
 * `apps/api/src/routes/learning.ts`. Nessuna rotta inventata.
 */

export function generateDrafts(input: GenerateRequest): Promise<ApiResult<GenerateResponse>> {
  return apiRequest<GenerateResponse>("/api/learning/generate", { method: "POST", body: input });
}

export function listItems(status: "unverified" | "approved"): Promise<ApiResult<ItemsResponse>> {
  return apiRequest<ItemsResponse>("/api/learning/items", { query: { status } });
}

export function reviewItem(
  id: string,
  decision: ReviewDecisionRequest["decision"],
): Promise<ApiResult<ReviewDecisionResponse>> {
  return apiRequest<ReviewDecisionResponse>(`/api/learning/items/${encodeURIComponent(id)}/review`, {
    method: "POST",
    body: { decision },
  });
}

export function getQuiz(size?: number): Promise<ApiResult<QuizResponse>> {
  return apiRequest<QuizResponse>("/api/learning/quiz", { query: { size } });
}

export function submitAnswer(input: AnswerRequest): Promise<ApiResult<AnswerResponse>> {
  return apiRequest<AnswerResponse>("/api/learning/answers", { method: "POST", body: input });
}

export function getReviewDue(limit?: number): Promise<ApiResult<ReviewDueResponse>> {
  return apiRequest<ReviewDueResponse>("/api/learning/review-due", { query: { limit } });
}

// ---------------------------------------------------------------------------
// US-5 Percorsi
// ---------------------------------------------------------------------------

export function createPath(input: CreatePathRequest): Promise<ApiResult<CreatePathResponse>> {
  return apiRequest<CreatePathResponse>("/api/learning/paths", { method: "POST", body: input });
}

export function getPath(id: string): Promise<ApiResult<PathResponse>> {
  return apiRequest<PathResponse>(`/api/learning/paths/${encodeURIComponent(id)}`);
}

export function updatePathItems(id: string, input: PathItemsRequest): Promise<ApiResult<PathResponse>> {
  return apiRequest<PathResponse>(`/api/learning/paths/${encodeURIComponent(id)}/items`, {
    method: "PUT",
    body: input,
  });
}
