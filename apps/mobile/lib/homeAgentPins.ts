// The agents a cook pinned to Home — the pure half of lib/homeAgents.
//
// Kept free of React Native imports so the node test project can load it;
// the platform half (install prompt, share sheet) lives in homeAgents.ts.
import { storageGet, storageSet } from './storage';

const PIN_KEY = 'choply.homeAgents';

export type AgentPinDestination = 'home_page' | 'home_screen';

export interface PinnedAgent {
  type: string;
  name: string;
  destination: AgentPinDestination;
}

/** Read the pinned agents ([] on any failure — a pin is a convenience). */
export async function readPinnedAgents(): Promise<PinnedAgent[]> {
  try {
    const raw = await storageGet(PIN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is PinnedAgent =>
        Boolean(p) && typeof (p as PinnedAgent).type === 'string' && typeof (p as PinnedAgent).name === 'string',
    );
  } catch {
    return [];
  }
}

/** Add (or re-target) one agent and return the new list. */
export async function pinAgent(agent: { type: string; name: string }, destination: AgentPinDestination): Promise<PinnedAgent[]> {
  const current = (await readPinnedAgents()).filter((p) => p.type !== agent.type);
  const next = [{ ...agent, destination }, ...current].slice(0, 6);
  await storageSet(PIN_KEY, JSON.stringify(next)).catch(() => undefined);
  return next;
}

export async function unpinAgent(type: string): Promise<PinnedAgent[]> {
  const next = (await readPinnedAgents()).filter((p) => p.type !== type);
  await storageSet(PIN_KEY, JSON.stringify(next)).catch(() => undefined);
  return next;
}
