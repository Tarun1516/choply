// MCP server contract test (C1 of missing.md). The host (Live / Mastra)
// depends on a uniform parseToolCall contract + a /catalog endpoint that
// enumerates every tool with name + description + zod schema.
import { describe, it, expect } from 'vitest';
import { parseToolCall } from '../mcp/server.js';
import { TOOL_REGISTRY } from '@choply/ai';

describe('MCP server (ADR-003)', () => {
  it('catalog lists every tool with name + description', () => {
    for (const t of Object.values(TOOL_REGISTRY)) {
      expect(t.name).toBeTruthy();
      expect(t.description.length).toBeGreaterThan(5);
    }
  });

  it('rejects unknown tools', () => {
    const r = parseToolCall('recipe.bogus', {});
    expect(r.ok).toBe(false);
  });

  it('rejects invalid args', () => {
    const r = parseToolCall('recipe.read', { recipeId: 'not-a-uuid' });
    expect(r.ok).toBe(false);
  });

  it('accepts valid recipe.read args', () => {
    const r = parseToolCall('recipe.read', { recipeId: '123e4567-e89b-12d3-a456-426614174000' });
    expect(r.ok).toBe(true);
  });

  it('accepts valid memory.recall args', () => {
    const r = parseToolCall('memory.recall', { query: 'palak paneer', limit: 3 });
    expect(r.ok).toBe(true);
  });

  it('accepts valid cart.draft args with pantryAware', () => {
    const r = parseToolCall('cart.draft', { pantryAware: true, recipeIds: ['123e4567-e89b-12d3-a456-426614174000'] });
    expect(r.ok).toBe(true);
  });
});
