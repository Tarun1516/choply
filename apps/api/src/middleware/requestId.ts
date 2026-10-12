// Middleware 1 — requestId (spec §1.4): generate server-side uuid, accept
// X-Client-Request-Id for correlation, echo on every response as X-Request-Id.
import type { MiddlewareHandler } from 'hono';
import { randomUUID } from 'node:crypto';

export const requestId: MiddlewareHandler = async (c, next) => {
  const clientId = c.req.header('X-Client-Request-Id');
  const id = clientId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientId)
    ? clientId
    : randomUUID();
  c.set('requestId', id);
  c.header('X-Request-Id', id);
  await next();
};
