// docs/09 §1: "Routing is config-driven so a pricing change or deprecation is a
// one-line edit, not a release." These tests pin that every task resolves from
// the table, that an env override repoints a single task, and that an unknown
// task fails loudly instead of silently defaulting.
import { describe, it, expect, afterEach } from 'vitest';
import {
  MODEL_ROUTES,
  routeModel,
  routeModelChain,
  getRoute,
  allModelTasks,
  type ModelTask,
} from './modelRouting';

const ENV_KEYS = allModelTasks().map((t) => `CHOPLY_MODEL_${t.toUpperCase()}`);

afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});

describe('model routing table', () => {
  it('gives every task a model, a cost envelope and a rationale', () => {
    for (const route of MODEL_ROUTES) {
      expect(route.model.length).toBeGreaterThan(0);
      expect(route.approxCostUsd.length).toBeGreaterThan(0);
      expect(route.note.length).toBeGreaterThan(10);
    }
  });

  it('has no duplicate task ids', () => {
    const ids = MODEL_ROUTES.map((r) => r.task);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('resolves every declared task', () => {
    for (const task of allModelTasks()) {
      expect(routeModel(task)).toBe(getRoute(task).model);
    }
  });

  it('throws loudly on an unknown task rather than defaulting', () => {
    expect(() => routeModel('not_a_real_task' as ModelTask)).toThrow(/no model route/i);
  });

  it('pins the Live voice model and the embedding width used by pgvector', () => {
    expect(routeModel('live_voice')).toContain('native-audio');
    expect(routeModel('embeddings')).toBe('gemini-embedding-001');
  });

  it('routes the free discovery tier to the cheaper model than the paid tier', () => {
    expect(routeModel('discovery_free_tier')).toBe('gemini-3.5-flash-lite');
    expect(routeModel('discovery_chat')).toBe('gemini-3.5-flash');
  });

  it('keeps both agent tasks on a model new keys can call', () => {
    expect(routeModel('agent_complex')).toBe('gemini-3.5-flash-lite');
    expect(routeModel('agent_cheap')).toBe('gemini-3.5-flash-lite');
  });
});

describe('env override', () => {
  it('repoints a single task without touching the others', () => {
    process.env.CHOPLY_MODEL_DISCOVERY_CHAT = 'gemini-3-pro-preview';
    expect(routeModel('discovery_chat')).toBe('gemini-3-pro-preview');
    // Every other task is unaffected — this is the "one-line edit" property.
    expect(routeModel('agent_cheap')).toBe('gemini-3.5-flash-lite');
    expect(routeModel('vision_diff')).toBe('gemini-3.5-flash');
  });

  it('ignores a blank override', () => {
    process.env.CHOPLY_MODEL_DISCOVERY_CHAT = '   ';
    expect(routeModel('discovery_chat')).toBe('gemini-3.5-flash');
  });

  it('puts the override first in the fallback chain, without duplicates', () => {
    process.env.CHOPLY_MODEL_VISION_DIFF = 'gemini-2.5-pro';
    const chain = routeModelChain('vision_diff');
    expect(chain[0]).toBe('gemini-2.5-pro');
    expect(chain).toContain('gemini-3.5-flash');
    expect(new Set(chain).size).toBe(chain.length);
  });

  it('always yields at least the primary model in the chain', () => {
    for (const task of allModelTasks()) {
      expect(routeModelChain(task).length).toBeGreaterThanOrEqual(1);
    }
  });
});
