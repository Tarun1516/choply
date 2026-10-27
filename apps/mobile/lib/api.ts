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
  /** Fired on an auth-invalid response (HTTP 401 or an AUTH_* error code).
   *  The session layer registers a handler that signs the cook out with a
   *  "session expired" explanation instead of leaving a dead session attached
   *  to the UI. Network-down failures never fire this (no response exists). */
  onAuthInvalid?: (code: string) => void;
}

/** Error codes the API maps to HTTP 401 (packages/shared errorCodes §1.9). */
const AUTH_INVALID_CODES = new Set(['AUTH_REQUIRED', 'AUTH_TOKEN_EXPIRED', 'AUTH_INVALID_TOKEN']);

function isAuthInvalidStatus(status: number, code: string): boolean {
  return status === 401 || AUTH_INVALID_CODES.has(code);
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
      const code = body?.error?.code ?? String(res.status);
      if (isAuthInvalidStatus(res.status, code)) this.opts.onAuthInvalid?.(code);
      throw new ApiClientError(
        code,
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
  /** 401-class failures — callers use this to react to session loss. */
  get isAuthError() {
    return isAuthInvalidStatus(401, this.code) || this.code === '401';
  }
}