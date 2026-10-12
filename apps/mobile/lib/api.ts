// Fetch wrapper: base URL, JWT, X-Workspace-Id, Idempotency-Key, error model.
// Error envelope mirrors the API (§1.9): { error: { code, message, details, requestId } }.
import { ERROR_CODES } from '@choply/shared';

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown>; requestId: string };
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  getWorkspaceId: () => string | null;
  getRequestId: () => string | null;
  onRequestId?: (id: string) => void;
}

export class ApiClient {
  constructor(private readonly opts: ApiClientOptions) {}

  async request<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
    const token = await this.opts.getToken();
    const headers = new Headers(init.headers);
    headers.set('Content-Type', 'application/json');
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const wsId = this.opts.getWorkspaceId();
    if (wsId) headers.set('X-Workspace-Id', wsId);
    const clientId = this.opts.getRequestId();
    if (clientId) headers.set('X-Client-Request-Id', clientId);
    if (init.idempotencyKey) headers.set('Idempotency-Key', init.idempotencyKey);

    const res = await fetch(`${this.opts.baseUrl}${path}`, { ...init, headers });
    const requestId = res.headers.get('X-Request-Id');
    if (requestId) this.opts.onRequestId?.(requestId);

    if (!res.ok) {
      let body: ApiErrorBody | null = null;
      try {
        body = (await res.json()) as ApiErrorBody;
      } catch {
        // non-JSON error body — surface generic
      }
      throw new ApiClientError(
        body?.error?.code ?? String(res.status),
        body?.error?.message ?? `Request failed with status ${res.status}`,
        body?.error?.details,
        body?.error?.requestId ?? requestId ?? null,
      );
    }
    return (await res.json()) as T;
  }

  get<T>(path: string) {
    return this.request<T>(path);
  }
  post<T>(path: string, body: unknown, idempotencyKey?: string) {
    return this.request<T>(path, { method: 'POST', body: JSON.stringify(body), idempotencyKey });
  }
  patch<T>(path: string, body: unknown) {
    return this.request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
  }
  put<T>(path: string, body: unknown, idempotencyKey?: string) {
    return this.request<T>(path, { method: 'PUT', body: JSON.stringify(body), idempotencyKey });
  }
  del<T>(path: string) {
    return this.request<T>(path, { method: 'DELETE' });
  }
  /** Raw Response for binary uploads/downloads and SSE streams. */
  async requestRaw(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.opts.getToken();
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const wsId = this.opts.getWorkspaceId();
    if (wsId) headers.set('X-Workspace-Id', wsId);
    return fetch(`${this.opts.baseUrl}${path}`, { ...init, headers });
  }
}

export class ApiClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
  get isEntitlement() {
    return this.code === ERROR_CODES.ENTITLEMENT_LIMIT;
  }
  get isRateLimited() {
    return this.code === ERROR_CODES.RATE_LIMITED;
  }
}