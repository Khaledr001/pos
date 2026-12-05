import type { ApiClient } from './client.ts';
import type { FormSubmission, FormSubmitResult, PublicForm, CreateQuoteInput, Paged, QuoteSummary, QuoteView, StockAlertInput, OwnReview, PublicReviewPage, ReviewFit, ReviewSort } from './types.ts';

/** Back-in-stock alerts. Public: a guest can subscribe. */
export const stockAlertsApi = (api: ApiClient) => ({
  subscribe: (input: StockAlertInput) => api.post<{ subscribed: true }>('/stock-alerts', input),
  unsubscribe: (token: string) => api.post<{ unsubscribed: true }>(`/stock-alerts/unsubscribe/${token}`),
});

/** Trade quotes. Needs a signed-in shopper. */
export const quotesApi = (api: ApiClient) => ({
  create: (input: CreateQuoteInput) => api.post<QuoteView>('/quotes', input),
  list: (page = 1) => api.get<Paged<QuoteSummary>>(`/quotes?page=${page}`),
  get: (id: string) => api.get<QuoteView>(`/quotes/${id}`),
  accept: (id: string) => api.post<QuoteView>(`/quotes/${id}/accept`),
  decline: (id: string) => api.post<QuoteView>(`/quotes/${id}/decline`),
});

/** Forms from the form builder. Public: a guest can submit. */
export const formsApi = (api: ApiClient) => ({
  get: (slug: string) => api.get<PublicForm>(`/forms/${slug}`),
  submit: (slug: string, input: FormSubmission) => api.post<FormSubmitResult>(`/forms/${slug}/submit`, input),
});

export interface WriteReviewInput {
  productId: string;
  variantId?: string;
  rating: number;
  title?: string;
  body: string;
  fit?: ReviewFit;
  /** Honeypot: left empty by people. */
  website?: string;
}

/** Product reviews. Reading is public; writing needs a signed-in shopper and goes to staff for approval. */
export const reviewsApi = (api: ApiClient) => ({
  list: (slug: string, page = 1, sort: ReviewSort = 'recent') =>
    api.get<PublicReviewPage>(`/catalog/products/${encodeURIComponent(slug)}/reviews?page=${page}&sort=${sort}`),
  mine: (productId: string) => api.get<{ review: OwnReview | null; verifiedPurchase: boolean }>(`/me/reviews/${productId}`),
  write: (input: WriteReviewInput) => api.post<{ review: OwnReview | null }>('/reviews', input),
});
