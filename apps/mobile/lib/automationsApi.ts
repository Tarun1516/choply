// Agent routines (/v1/automations). Cards change nothing until approved.
import { api } from './client';

export interface AgentCardData {
  id: string;
  kind: string;
  status: 'pending' | 'approved' | 'dismissed' | 'undone';
  title: string;
  summary: string;
  lines: Array<{ text: string; detail?: string }>;
  actions: Array<{ type: string }>;
  options?: Array<{ label: string }> | null;
  decidedBy?: 'user' | 'auto' | null;
  outcome?: { applied: number; verified: boolean; skipped: string[] } | null;
  message?: string | null;
}

export interface Routine {
  kind: string;
  label: string;
  description: string;
  cadence: 'daily' | 'weekly' | 'event';
  enabled: boolean;
  /** Make reversible changes without asking. */
  auto: boolean;
  hour: number;
  weekday: number | null;
}

export interface PantryDish {
  recipeId: string;
  title: string;
  ratio: number;
  have: string[];
  missing: string[];
  usesExpiring: string[];
}

export interface TimelineEvent {
  dishId: string;
  dishTitle: string;
  text: string;
  minutes: number;
  resource: 'burner' | 'cooker' | 'hands' | 'wait';
  start: number;
  end: number;
}

export interface DinnerPlan {
  serveAt: number;
  startAt: number;
  events: TimelineEvent[];
  ahead: Array<{ dishTitle: string; text: string; minutes: number }>;
  withoutSteps: string[];
}

/** Minutes east of UTC, so the server knows what day it is for this cook. */
export const utcOffsetMinutes = () => -new Date().getTimezoneOffset();

/** Minutes from midnight as a clock time; earlier days wrap round. */
export function clock(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  const hour = Math.floor(m / 60);
  return `${hour % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

export const getAutomations = () => api.get<{ routines: Routine[]; cards: AgentCardData[] }>('/automations');

export const saveRoutine = (kind: string, body: { enabled: boolean; hour?: number; weekday?: number | null; auto?: boolean }) =>
  api.put(`/automations/routines/${kind}`, { ...body, utcOffsetMinutes: utcOffsetMinutes() });

export const parseRoutine = (text: string) =>
  api.post<{ routine: { kind: string; label: string; weekday: number | null; hour: number } | null }>('/automations/parse', { text });

export const runRoutine = (kind: string, input: Record<string, unknown> = {}) =>
  api.post<{ card: AgentCardData | null }>(`/automations/run/${kind}`, { utcOffsetMinutes: utcOffsetMinutes(), input });

export const sendCookReply = (text: string) =>
  api.post<{ card: AgentCardData | null }>('/automations/reply', { text, utcOffsetMinutes: utcOffsetMinutes() });

export const decideCard = (id: string, decision: 'approve' | 'dismiss' | 'undo', option?: number) =>
  api.post<{ status: AgentCardData['status']; skipped?: string[]; outcome?: AgentCardData['outcome'] }>(
    `/automations/cards/${id}/${decision}`, option == null ? {} : { option });

export interface GoalAnswer {
  understood: boolean;
  card: AgentCardData | null;
  /** A question to answer before anything can be done. */
  ask?: string;
  routine?: { kind: string; label: string; weekday: number | null; hour: number };
}

export const askChoply = (text: string) =>
  api.post<GoalAnswer>('/automations/goal', { text, utcOffsetMinutes: utcOffsetMinutes() });

export const sendDebrief = (body: { recipeId: string; rating?: number; changed?: string; servings?: number }) =>
  api.post<{ card: AgentCardData | null }>('/automations/debrief', { ...body, utcOffsetMinutes: utcOffsetMinutes() });

export const sendReceipt = (items: Array<{ name: string; quantity: number | null; unit: string | null; priceInr?: number | null }>) =>
  api.post<{ card: AgentCardData | null }>('/automations/receipt', { items, utcOffsetMinutes: utcOffsetMinutes() });

export const getPantryDishes = () =>
  api.get<{ pantryCount: number; recipeCount: number; dishes: PantryDish[] }>(`/automations/pantry-dishes?utcOffsetMinutes=${utcOffsetMinutes()}`);

export const getDishes = () =>
  api.get<{ dishes: Array<{ id: string; title: string; servings: number | null; steps: number }> }>('/automations/dishes');

export const planDinner = (body: { recipeIds: string[]; serveAt: number; burners: number; cookers: number }) =>
  api.post<DinnerPlan>('/automations/dinner', body);
