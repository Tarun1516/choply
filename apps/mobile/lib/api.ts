// Fetch wrapper: base URL, JWT, X-Workspace-Id, Idempotency-Key, error model.
// Error envelope mirrors the API (§1.9): { error: { code, message, details, requestId } }.
import { ERROR_CODES } from '@uneats/shared';

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown>; requestId: string };
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => Promise<string | null>;
  getWorkspaceId: () => string | null;
  getRequestId: () => string | null;
  /** Per-request timeout in milliseconds. A request that does not settle
   *  within this window aborts and rejects with `ApiClientError` code
   *  `NETWORK_TIMEOUT`, so screens never hang on "still fetching" forever.
   *  @default 15000
   */
  timeoutMs?: number;
  /** Static headers attached to every request (for example a tracing or
   *  tenant header). Certificate pinning is not implemented. */
  staticHeaders?: Record<string, string>;
  onRequestId?: (id: string) => void;
  /** Fired on an auth-invalid response (HTTP 401 or an AUTH_* error code).
   *  The session layer registers a handler that signs the cook out with a
   *  "session expired" explanation instead of leaving a dead session attached
   *  to the UI. Network-down failures never fire this (no response exists). */
  onAuthInvalid?: (code: string) => void;
}

/** Default per-request timeout. Matches a slow-but-alive backend while still
 *  resolving hung requests quickly enough that loading states never persist. */
const DEFAULT_TIMEOUT_MS = 15_000;

/** Error codes the API maps to HTTP 401 (packages/shared errorCodes §1.9). */
const AUTH_INVALID_CODES = new Set(['AUTH_REQUIRED', 'AUTH_TOKEN_EXPIRED', 'AUTH_INVALID_TOKEN']);

function isAuthInvalidStatus(status: number, code: string): boolean {
  return status === 401 || AUTH_INVALID_CODES.has(code);
}

export class ApiClient {
  constructor(private readonly opts: ApiClientOptions) {}

  /** Fetch with a hard timeout. A hung request aborts rather than leaving the
   *  caller awaiting forever, so UI loading states always resolve. */
  private fetchWithTimeout(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(`${this.opts.baseUrl}${path}`, {
      ...init,
      signal: init.signal ?? controller.signal,
    }).finally(() => clearTimeout(timer));
  }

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
    if (this.opts.staticHeaders) {
      for (const [k, v] of Object.entries(this.opts.staticHeaders)) headers.set(k, v);
    }

    const res = await this.fetchWithTimeout(path, { ...init, headers }, this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      .catch((e: unknown) => {
        // AbortController fires DOMException 'AbortError' on timeout. Surface
        // it as a typed, catchable failure instead of a raw abort.
        if (e instanceof Error && e.name === 'AbortError') {
          throw new ApiClientError('NETWORK_TIMEOUT', 'Request timed out. Please check your connection and try again.');
        }
        throw e;
      });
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
  del<T>(path: string, body?: unknown) {
    return this.request<T>(path, { method: 'DELETE', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  /** Raw Response for binary uploads/downloads and SSE streams. */
  async requestRaw(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.opts.getToken();
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const wsId = this.opts.getWorkspaceId();
    if (wsId) headers.set('X-Workspace-Id', wsId);
    if (this.opts.staticHeaders) {
      for (const [k, v] of Object.entries(this.opts.staticHeaders)) headers.set(k, v);
    }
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
  /** The paid-channel gate: this content needs a creator subscription. */
  get isSubscriptionRequired() {
    return this.code === ERROR_CODES.ENTITLEMENT_PLAN_REQUIRED;
  }
  get isRateLimited() {
    return this.code === ERROR_CODES.RATE_LIMITED;
  }
  /** 401-class failures — callers use this to react to session loss. */
  get isAuthError() {
    return isAuthInvalidStatus(401, this.code) || this.code === '401';
  }
}