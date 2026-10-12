// Middleware 7 — validate (spec §1.9/§5.1): zod schema from @choply/shared.
// On failure → 400 VALIDATION_FAILED with per-field issues in details.fields.
import type { MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import { err } from './errors';

type ZodSchema = z.ZodTypeAny;

export function validate(schema: ZodSchema): MiddlewareHandler {
  return async (c, next) => {
    const raw = await c.req.text();
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      throw err.validation('Request body must be valid JSON');
    }
    const result = schema.safeParse(parsed);
    if (!result.success) {
      const fields: Record<string, string[]> = {};
      for (const issue of result.error.issues) {
        const key = issue.path.join('.') || '_root';
        (fields[key] ??= []).push(issue.message);
      }
      throw err.validation('Validation failed', fields);
    }
    c.set('validated', result.data);
    await next();
  };
}

declare module 'hono' {
  interface ContextVariableMap {
    validated: unknown;
  }
}
