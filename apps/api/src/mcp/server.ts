// MCP server (ADR-003 — the ONE tool layer for Gemini Live function-calling
// and Mastra agents). This file wires the tool registry from @choply/ai to
// the live API surface. Each tool's handler dispatches to the corresponding
// Hono route (apps/api/src/routes/*) — the route already enforces auth +
// entitlement + RLS, so the MCP layer does not need to re-check.

import { Hono } from 'hono';
import { z } from 'zod';
import {
  TOOL_REGISTRY,
  recipeReadSchema,
  recipeSearchSchema,
  recipeScaleSchema,
  recipeVersionDiffSchema,
  pantryCheckSchema,
  pantryAddSchema,
  pantryConsumeSchema,
  pantryGetExpiringSchema,
  cartDraftSchema,
  cartPriceCompareSchema,
  cartCheckoutHandoffSchema,
  calendarBookSchema,
  calendarCheckInventorySchema,
  memoryRecallSchema,
  memoryWriteSchema,
  importParseUrlSchema,
} from '@choply/ai';
import type { Env } from '../env';

export const mcpServer = new Hono<{ Bindings: Env }>();

const TOOL_REQUEST = z.object({
  id: z.string(),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
});

const SCHEMA_BY_TOOL = {
  'recipe.read': recipeReadSchema,
  'recipe.search': recipeSearchSchema,
  'recipe.scale': recipeScaleSchema,
  'recipe.version_diff': recipeVersionDiffSchema,
  'pantry.check': pantryCheckSchema,
  'pantry.add': pantryAddSchema,
  'pantry.consume': pantryConsumeSchema,
  'pantry.getExpiring': pantryGetExpiringSchema,
  'cart.draft': cartDraftSchema,
  'cart.price_compare': cartPriceCompareSchema,
  'cart.checkout_handoff': cartCheckoutHandoffSchema,
  'calendar.book': calendarBookSchema,
  'calendar.check_inventory': calendarCheckInventorySchema,
  'memory.recall': memoryRecallSchema,
  'memory.write': memoryWriteSchema,
  'import.parse_url': importParseUrlSchema,
} as const;

/** Parse + validate a tool call. Returns a discriminated union. */
export function parseToolCall(toolName: string, args: Record<string, unknown>) {
  const entry = TOOL_REGISTRY[toolName];
  if (!entry) return { ok: false as const, error: `Unknown tool: ${toolName}` };
  const schema = (SCHEMA_BY_TOOL as Record<string, z.ZodTypeAny>)[toolName];
  if (!schema) return { ok: false as const, error: `No schema for tool: ${toolName}` };
  const parsed = schema.safeParse(args);
  if (!parsed.success) return { ok: false as const, error: parsed.error.message };
  return { ok: true as const, args: parsed.data as Record<string, unknown> };
}

/** Route each tool to the real internal route handler. The sub-request is
 *  dispatched through the main Hono app so the same auth/entitlement/RLS
 *  middleware chain applies; caller headers are forwarded. */
const TOOL_ROUTE: Record<string, { method: 'GET' | 'POST'; path: (a: Record<string, unknown>) => string; body?: (a: Record<string, unknown>) => unknown }> = {
  'recipe.read': { method: 'GET', path: (a) => `/v1/recipes/${a.recipeId}` },
  'recipe.search': { method: 'GET', path: (a) => `/v1/recipes?q=${encodeURIComponent(String(a.q))}&limit=${a.limit ?? 10}` },
  'recipe.scale': { method: 'POST', path: (a) => `/v1/recipes/${a.recipeId}/scale`, body: (a) => ({ servings: a.servings }) },
  'recipe.version_diff': { method: 'GET', path: (a) => `/v1/recipes/${a.recipeId}/versions` },
  'pantry.check': { method: 'GET', path: () => `/v1/pantry/items` },
  'pantry.add': { method: 'POST', path: () => `/v1/pantry/items`, body: (a) => a },
  'pantry.consume': { method: 'POST', path: () => `/v1/pantry/consume`, body: (a) => ({ items: a.items }) },
  'pantry.getExpiring': { method: 'GET', path: (a) => `/v1/pantry/views/expiring_soon?withinDays=${a.withinDays ?? 7}` },
  'cart.draft': { method: 'POST', path: () => `/v1/shopping/cart-drafts`, body: (a) => a },
  'cart.price_compare': { method: 'GET', path: (a) => `/v1/shopping/carts/${a.cartId}` },
  'cart.checkout_handoff': { method: 'POST', path: (a) => `/v1/shopping/carts/${a.cartId}/checkout`, body: (a) => ({ platform: a.platform, mode: a.mode }) },
  'calendar.book': { method: 'POST', path: () => `/v1/calendar/entries`, body: (a) => a },
  'calendar.check_inventory': { method: 'GET', path: (a) => `/v1/calendar/entries/${a.entryId}/inventory-check` },
  'memory.recall': { method: 'POST', path: () => `/v1/memories/recall`, body: (a) => a },
  'memory.write': { method: 'POST', path: () => `/v1/memories`, body: (a) => a },
  'import.parse_url': { method: 'POST', path: () => `/v1/imports`, body: (a) => ({ kind: 'url', url: a.url }) },
};

import type { Context } from 'hono';

async function dispatchTool(c: Context<{ Bindings: Env }>, tool: string, args: Record<string, unknown>) {
  const route = TOOL_ROUTE[tool];
  if (!route) return { ok: false as const, error: `No route for tool: ${tool}` };
  const { default: app } = await import('../index');
  const headers = new Headers();
  for (const h of ['authorization', 'x-workspace-id', 'x-request-id', 'cookie']) {
    const v = c.req.header(h);
    if (v) headers.set(h, v);
  }
  let req: Request;
  const url = `http://internal${route.path(args)}`;
  if (route.method === 'GET') {
    req = new Request(url, { method: 'GET', headers });
  } else {
    headers.set('content-type', 'application/json');
    req = new Request(url, { method: 'POST', headers, body: JSON.stringify(route.body ? route.body(args) : args) });
  }
  const res = await app.fetch(req, c.env);
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  // pantry.check: narrow the pantry/items payload to the requested ingredient ids.
  if (tool === 'pantry.check' && res.ok) {
    const rows = (json as { data?: Array<{ id: string; name?: string }> }).data ?? [];
    const wanted = new Set((args.ingredientIds as string[]) ?? []);
    const matched = rows.filter((r) => wanted.has(r.id) || (r.name != null && wanted.has(r.name)));
    return { ok: true as const, result: { matched, availableCount: matched.length, requestedCount: wanted.size } };
  }
  // cart.price_compare: enqueue a real refresh and surface the latest cart state.
  if (tool === 'cart.price_compare' && res.ok) {
    const { triggerTask } = await import('../services/jobQueue');
    const refreshing = await triggerTask(c.env, 'grocery-price-refresh', { cartDraftId: args.cartId });
    return { ok: true as const, result: { cart: (json as { data?: unknown }).data ?? json, refreshing } };
  }
  if (!res.ok) {
    return { ok: false as const, error: `Upstream ${res.status}`, status: res.status, body: json };
  }
  return { ok: true as const, result: (json as { data?: unknown }).data ?? json };
}

mcpServer.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = TOOL_REQUEST.safeParse(body);
  if (!parsed.success) return c.json({ error: { code: 'VALIDATION_FAILED', message: parsed.error.message } }, 400);
  const { id, tool, args } = parsed.data;
  const result = parseToolCall(tool, args);
  if (!result.ok) {
    return c.json({ id, error: { code: 'TOOL_INVOCATION_FAILED', message: result.error } }, 400);
  }
  const dispatched = await dispatchTool(c, tool, result.args);
  if (!dispatched.ok) {
    return c.json({ id, error: { code: 'TOOL_INVOCATION_FAILED', message: dispatched.error, details: dispatched } }, (dispatched as { status?: number }).status === 404 ? 404 : 502);
  }
  return c.json({ id, result: dispatched.result });
});

/** Catalogue endpoint — clients (Live, Mastra) call this to enumerate tools. */
mcpServer.get('/catalog', (c) => c.json({ tools: Object.values(TOOL_REGISTRY) }));
