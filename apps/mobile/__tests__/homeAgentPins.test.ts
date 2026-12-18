// "Add to home" for agents: the pin list is persisted, de-duplicated and
// removable, and a corrupt stored value degrades to an empty list instead of
// crashing the Home tab.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.mock('../lib/storage', () => ({
  storageGet: async (k: string) => store.get(k) ?? null,
  storageSet: async (k: string, v: string) => { store.set(k, v); },
  storageDelete: async (k: string) => { store.delete(k); },
}));

const { readPinnedAgents, pinAgent, unpinAgent } = await import('../lib/homeAgentPins');

beforeEach(() => store.clear());

describe('agent pins', () => {
  it('starts empty and round-trips a pin', async () => {
    expect(await readPinnedAgents()).toEqual([]);
    await pinAgent({ type: 'nutrition', name: 'Nutrition Coach' }, 'home_page');
    expect(await readPinnedAgents()).toEqual([{ type: 'nutrition', name: 'Nutrition Coach', destination: 'home_page' }]);
  });

  it('re-pinning moves the agent to the front instead of duplicating it', async () => {
    await pinAgent({ type: 'nutrition', name: 'Nutrition Coach' }, 'home_page');
    await pinAgent({ type: 'budget', name: 'Budget Agent' }, 'home_page');
    const next = await pinAgent({ type: 'nutrition', name: 'Nutrition Coach' }, 'home_screen');
    expect(next.map((p) => p.type)).toEqual(['nutrition', 'budget']);
    expect(next[0]!.destination).toBe('home_screen');
  });

  it('unpins one agent', async () => {
    await pinAgent({ type: 'nutrition', name: 'Nutrition Coach' }, 'home_page');
    await pinAgent({ type: 'budget', name: 'Budget Agent' }, 'home_page');
    expect((await unpinAgent('nutrition')).map((p) => p.type)).toEqual(['budget']);
  });

  it('a corrupt stored value reads as empty', async () => {
    store.set('choply.homeAgents', '{not json');
    expect(await readPinnedAgents()).toEqual([]);
    store.set('choply.homeAgents', JSON.stringify([{ nope: true }, { type: 'x', name: 'X' }]));
    expect(await readPinnedAgents()).toEqual([{ type: 'x', name: 'X' }]);
  });
});
