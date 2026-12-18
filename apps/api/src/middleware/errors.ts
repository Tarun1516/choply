// RFC 9457-style error envelope (API spec §1.9). Single source of truth for
// code → HTTP mapping lives in @choply/shared/constants/errorCodes.ts.
import { ERROR_CODES, ERROR_HTTP_STATUS, type ErrorCode } from '@choply/shared';
import type { Context } from 'hono';

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly status: number;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.details = details;
    this.status = ERROR_HTTP_STATUS[code];
  }
}

export const err = {
  validation: (message: string, fields?: Record<string, string[]>) =>
    new ApiError(ERROR_CODES.VALIDATION_FAILED, message, fields ? { fields } : undefined),
  notFound: (message = 'Resource not found') => new ApiError(ERROR_CODES.NOT_FOUND, message),
  conflict: (message: string) => new ApiError(ERROR_CODES.CONFLICT, message),
  vaultRecipeLocked: (message: string) => new ApiError(ERROR_CODES.VAULT_RECIPE_LOCKED, message),
  authRequired: (message = 'Missing or malformed Bearer token') => new ApiError(ERROR_CODES.AUTH_REQUIRED, message),
  authInvalid: (message = 'Invalid token') => new ApiError(ERROR_CODES.AUTH_INVALID_TOKEN, message),
  clerkNotConfigured: (message = 'Clerk is not configured (set CLERK_ISSUER)') =>
    new ApiError(ERROR_CODES.CLERK_NOT_CONFIGURED, message),
  forbidden: (message = 'Not allowed') => new ApiError(ERROR_CODES.AUTH_FORBIDDEN, message),
  wsForbidden: (message = 'Not a member of this workspace') => new ApiError(ERROR_CODES.WS_FORBIDDEN, message),
  wsRoleRequired: (permission: string) =>
    new ApiError(ERROR_CODES.WS_ROLE_REQUIRED, `Role lacks permission: ${permission}`, { requiredPermission: permission }),
  entitlementPlan: (message: string) => new ApiError(ERROR_CODES.ENTITLEMENT_PLAN_REQUIRED, message),
  entitlementLimit: (message: string, details?: Record<string, unknown>) =>
    new ApiError(ERROR_CODES.ENTITLEMENT_LIMIT, message, details),
  minutesExhausted: (details: Record<string, unknown>) =>
    new ApiError(ERROR_CODES.SESSION_MINUTES_EXHAUSTED, 'Cooking Partner minutes exhausted for this period', details),
  agentCap: (details: Record<string, unknown>) =>
    new ApiError(ERROR_CODES.AGENT_CAP_REACHED, 'Per-plan agent run cap reached', details),
  provider: (message = 'Upstream provider error — retry later') => new ApiError(ERROR_CODES.PROVIDER_ERROR, message),
  rateLimited: (retryAfter: number) => new ApiError(ERROR_CODES.RATE_LIMITED, `Rate limit exceeded — retry in ${retryAfter}s`),
  internal: (message = 'Internal error') => new ApiError(ERROR_CODES.INTERNAL, message),
};

/** Serialize an ApiError into the §1.9 body (injects requestId). */
export function sendError(c: Context, e: ApiError) {
  const requestId = (c.get('requestId') as string) || 'unknown';
  return c.json(
    {
      error: {
        code: e.code,
        message: e.message,
        ...(e.details ? { details: e.details } : {}),
        requestId,
      },
    },
    e.status as 400,
  );
}
