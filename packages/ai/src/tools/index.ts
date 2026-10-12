// MCP tool layer (ADR-003) — single source of truth for Choply capabilities
// exposed to BOTH Gemini Live function-calling (in-session) and Mastra agents
// (background Agent Hub).
//
// Each tool has:
//   • name: machine name
//   • description: 1-2 lines, surfaced to the model
//   • parameters: zod schema (validated at the JSON boundary)
//   • handler: server-side implementation, calls into apps/api services
//
// Handlers are not implemented in this file — they are wired in
// apps/api/src/mcp/server.ts which re-registers the names + dispatches
// to the real Hono route handlers. This keeps the tool registry a thin
// contract; the host owns the I/O.

import { z } from 'zod';

// ── recipe tools ──
export const RECIPE_READ = 'recipe.read';
export const RECIPE_SEARCH = 'recipe.search';
export const RECIPE_SCALE = 'recipe.scale';
export const RECIPE_VERSION_DIFF = 'recipe.version_diff';
export const RECIPE_TOOLS = [RECIPE_READ, RECIPE_SEARCH, RECIPE_SCALE, RECIPE_VERSION_DIFF] as const;
export const recipeReadSchema = z.object({ recipeId: z.string().uuid() });
export const recipeSearchSchema = z.object({ q: z.string().min(1).max(200), limit: z.number().int().min(1).max(50).default(10) });
export const recipeScaleSchema = z.object({ recipeId: z.string().uuid(), servings: z.number().positive() });
export const recipeVersionDiffSchema = z.object({ recipeId: z.string().uuid(), fromVersion: z.number().int(), toVersion: z.number().int() });

// ── pantry tools ──
export const PANTRY_CHECK = 'pantry.check';
export const PANTRY_ADD = 'pantry.add';
export const PANTRY_CONSUME = 'pantry.consume';
export const PANTRY_GET_EXPIRING = 'pantry.getExpiring';
export const PANTRY_TOOLS = [PANTRY_CHECK, PANTRY_ADD, PANTRY_CONSUME, PANTRY_GET_EXPIRING] as const;
export const pantryCheckSchema = z.object({ ingredientIds: z.array(z.string()).min(1).max(80) });
export const pantryAddSchema = z.object({ name: z.string().min(1), quantity: z.number().positive(), unit: z.string().min(1), expiryDate: z.string().date().optional() });
export const pantryConsumeSchema = z.object({ items: z.array(z.object({ pantryItemId: z.string().uuid(), quantity: z.number().positive(), unit: z.string() })).min(1) });
export const pantryGetExpiringSchema = z.object({ withinDays: z.number().int().min(1).max(60).default(7) });

// ── cart tools ──
export const CART_DRAFT = 'cart.draft';
export const CART_PRICE_COMPARE = 'cart.price_compare';
export const CART_CHECKOUT_HANDOFF = 'cart.checkout_handoff';
export const CART_TOOLS = [CART_DRAFT, CART_PRICE_COMPARE, CART_CHECKOUT_HANDOFF] as const;
export const cartDraftSchema = z.object({ recipeIds: z.array(z.string().uuid()).optional(), items: z.array(z.object({ name: z.string(), quantity: z.number().positive(), unit: z.string() })).optional(), pantryAware: z.boolean().default(true) });
export const cartPriceCompareSchema = z.object({ cartId: z.string().uuid() });
export const cartCheckoutHandoffSchema = z.object({ cartId: z.string().uuid(), platform: z.enum(['blinkit', 'zepto', 'instamart', 'bigbasket', 'ondc']), mode: z.enum(['deep_link', 'ondc_init']), requiresConfirmation: z.boolean().default(true) });

// ── calendar tools ──
export const CALENDAR_BOOK = 'calendar.book';
export const CALENDAR_CHECK_INVENTORY = 'calendar.check_inventory';
export const CALENDAR_TOOLS = [CALENDAR_BOOK, CALENDAR_CHECK_INVENTORY] as const;
export const calendarBookSchema = z.object({ recipeId: z.string().uuid(), date: z.string().date(), slot: z.enum(['breakfast', 'lunch', 'dinner', 'snack']), servings: z.number().positive().default(1) });
export const calendarCheckInventorySchema = z.object({ entryId: z.string().uuid() });

// ── memory tools ──
export const MEMORY_RECALL = 'memory.recall';
export const MEMORY_WRITE = 'memory.write';
export const MEMORY_TOOLS = [MEMORY_RECALL, MEMORY_WRITE] as const;
export const memoryRecallSchema = z.object({ query: z.string().min(1).max(1000), limit: z.number().int().min(1).max(20).default(5) });
export const memoryWriteSchema = z.object({ category: z.enum(['cook_history', 'preference', 'session_summary', 'dietary']), text: z.string().min(1), recipeId: z.string().uuid().optional(), source: z.enum(['session', 'chat', 'manual']).default('manual') });

// ── import tools (FR-1.2 — used by Discovery, not Partner) ──
export const IMPORT_PARSE_URL = 'import.parse_url';
export const IMPORT_TOOLS = [IMPORT_PARSE_URL] as const;
export const importParseUrlSchema = z.object({ url: z.string().url() });

// ── tool registry used by agents and live function-calling ──

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: z.ZodTypeAny;
}

export const TOOL_REGISTRY: Record<string, ToolDefinition> = {
  [RECIPE_READ]: { name: RECIPE_READ, description: 'Read a single recipe by id.', parameters: recipeReadSchema },
  [RECIPE_SEARCH]: { name: RECIPE_SEARCH, description: "Search the user's recipe library by name, ingredient, or tag.", parameters: recipeSearchSchema },
  [RECIPE_SCALE]: { name: RECIPE_SCALE, description: 'Scale a recipe to a target serving count with unit-aware rounding.', parameters: recipeScaleSchema },
  [RECIPE_VERSION_DIFF]: { name: RECIPE_VERSION_DIFF, description: 'Diff two recipe versions (for Recipe Improvement Agent).', parameters: recipeVersionDiffSchema },
  [PANTRY_CHECK]: { name: PANTRY_CHECK, description: 'Check whether the user has the given ingredients (with quantity + expiry aware).', parameters: pantryCheckSchema },
  [PANTRY_ADD]: { name: PANTRY_ADD, description: 'Add an item to pantry inventory.', parameters: pantryAddSchema },
  [PANTRY_CONSUME]: { name: PANTRY_CONSUME, description: 'Consume (decrement) pantry items after a cook.', parameters: pantryConsumeSchema },
  [PANTRY_GET_EXPIRING]: { name: PANTRY_GET_EXPIRING, description: 'List pantry items expiring within N days.', parameters: pantryGetExpiringSchema },
  [CART_DRAFT]: { name: CART_DRAFT, description: 'Build a draft cart for the given recipes or items, pantry-aware.', parameters: cartDraftSchema },
  [CART_PRICE_COMPARE]: { name: CART_PRICE_COMPARE, description: 'Trigger a price refresh + comparison for an existing cart draft.', parameters: cartPriceCompareSchema },
  [CART_CHECKOUT_HANDOFF]: { name: CART_CHECKOUT_HANDOFF, description: 'Hand off the cart to a grocery platform (deep link or ONDC). REQUIRES user confirmation before any spend.', parameters: cartCheckoutHandoffSchema },
  [CALENDAR_BOOK]: { name: CALENDAR_BOOK, description: 'Book a recipe onto a meal slot.', parameters: calendarBookSchema },
  [CALENDAR_CHECK_INVENTORY]: { name: CALENDAR_CHECK_INVENTORY, description: 'Recheck a calendar entry against pantry (quantity + quality + expiry).', parameters: calendarCheckInventorySchema },
  [MEMORY_RECALL]: { name: MEMORY_RECALL, description: 'Recall a memory by partial clue (semantic + lexical + recency).', parameters: memoryRecallSchema },
  [MEMORY_WRITE]: { name: MEMORY_WRITE, description: 'Write a memory entry (cook history, preference, session summary, dietary).', parameters: memoryWriteSchema },
  [IMPORT_PARSE_URL]: { name: IMPORT_PARSE_URL, description: 'Parse a URL (social, blog) for a recipe.', parameters: importParseUrlSchema },
};

export const TOOL_NAMES = Object.keys(TOOL_REGISTRY);

// The per-agent tool subsets that used to live here were removed in P2-30: they
// had zero consumers AND they had already diverged from the live table in
// apps/workers/trigger/agentRun.job.ts (TOOLS_BY_TYPE), which is the one that
// actually gates FR-4.1. Two copies of a security-relevant allow-list is how an
// agent ends up able to call something it should not, so the dead one is gone.
export const EVENT_PLANNING_TOOLS: readonly string[] = [...RECIPE_TOOLS, ...PANTRY_TOOLS, ...CART_TOOLS, ...CALENDAR_TOOLS, MEMORY_RECALL];
export const KITCHEN_TOOLS: readonly string[] = [...PANTRY_TOOLS, ...CALENDAR_TOOLS, MEMORY_RECALL, MEMORY_WRITE];
