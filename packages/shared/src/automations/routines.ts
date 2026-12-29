// When routines run, and turning a typed wish into one.
import { materializeOccurrences } from '../utils/recurrence';
import { addDays, cooksNote, pantryKeeper, prepWatch, recipeInbox, useItFirst, weekPlanner, weeklyRecap } from './builders';
import { moneyAndNutrition, skillCoach } from './coach';
import { kitchenOps } from './kitchen';
import { replan, shoppingAgent } from './planner';
import type { AutomationContext, AutomationKind, CardDraft } from './types';

export type RoutineKind = Exclude<AutomationKind, 'cook_from_pantry' | 'host_helper' | 'debrief' | 'receipt' | 'recall'>;

export interface RoutineInfo {
  kind: RoutineKind;
  label: string;
  description: string;
  cadence: 'daily' | 'weekly' | 'event';
  hour: number;
  weekday: number | null;
  build: (ctx: AutomationContext) => CardDraft | null;
  /** Whether reversible changes are made without asking, unless the cook says otherwise. */
  auto: boolean;
}

export const ROUTINES: RoutineInfo[] = [
  // A choice between dishes, so it waits for one.
  { kind: 'use_it_first', label: 'Use It First', description: 'Three dishes for food that is about to expire.', cadence: 'daily', hour: 8, weekday: null, build: useItFirst, auto: false },
  { kind: 'week_planner', label: 'Week Planner', description: 'A week of dinners and the shopping list.', cadence: 'weekly', hour: 18, weekday: 0, build: weekPlanner, auto: true },
  { kind: 'replanner', label: 'Replanner', description: 'Reworks the plan when a meal is missed or food will spoil.', cadence: 'event', hour: 0, weekday: null, build: replan, auto: true },
  { kind: 'shopping_agent', label: 'Shopping draft', description: 'What the plan is short of and what is running out.', cadence: 'weekly', hour: 10, weekday: 6, build: shoppingAgent, auto: true },
  { kind: 'prep_watch', label: 'Prep Watch', description: 'Soak, thaw and marinate reminders the night before.', cadence: 'daily', hour: 20, weekday: null, build: prepWatch, auto: false },
  { kind: 'pantry_keeper', label: 'Pantry Keeper', description: 'Keeps a restock list as things run low.', cadence: 'event', hour: 0, weekday: null, build: (c) => pantryKeeper(c), auto: true },
  { kind: 'recipe_inbox', label: 'Recipe Inbox', description: 'Checks each new recipe for allergens, copies and missing items.', cadence: 'event', hour: 0, weekday: null, build: (c) => recipeInbox(c), auto: true },
  { kind: 'cooks_note', label: 'Cook’s Note', description: 'Tomorrow’s dishes, ready to send to your cook.', cadence: 'daily', hour: 19, weekday: null, build: (c) => cooksNote(c), auto: false },
  { kind: 'weekly_recap', label: 'Weekly Recap', description: 'What you cooked, spent, saved and wasted.', cadence: 'weekly', hour: 9, weekday: 1, build: weeklyRecap, auto: false },
  { kind: 'money_nutrition', label: 'Money and nutrition', description: 'Cost per serving, protein and easy swaps.', cadence: 'weekly', hour: 9, weekday: 0, build: moneyAndNutrition, auto: false },
  { kind: 'skill_coach', label: 'Skill coach', description: 'The next dish to learn, and mistakes to avoid.', cadence: 'weekly', hour: 17, weekday: 5, build: skillCoach, auto: false },
  { kind: 'kitchen_shift', label: 'Kitchen Shift', description: 'Prep by station, orders, waste and handover for a team.', cadence: 'daily', hour: 6, weekday: null, build: kitchenOps, auto: false },
];

export interface RoutineState {
  kind: RoutineKind;
  enabled: boolean;
  weekday: number | null;
  hour: number;
  utcOffsetMinutes: number;
  /** Local date of the last run. */
  lastRunDate: string | null;
}

/** Repeating meals appear once per day they fall on, a week either side. */
export function expandMeals(ctx: AutomationContext): AutomationContext {
  const from = addDays(ctx.today, -7);
  const to = addDays(ctx.today, 14);
  const meals = ctx.meals.flatMap((m) =>
    m.recurrenceRule
      ? materializeOccurrences(m.recurrenceRule, m.date, from, to).map((date) => ({ ...m, date, cooked: m.cooked && date === m.date }))
      : [m]);
  return { ...ctx, meals };
}

export function localDate(now: Date, utcOffsetMinutes: number): string {
  return new Date(now.getTime() + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function isDue(r: RoutineState, now: Date): boolean {
  if (!r.enabled) return false;
  const info = ROUTINES.find((x) => x.kind === r.kind);
  if (!info) return false;
  // Event routines look every hour; the card's dedupe key stops repeats.
  if (info.cadence === 'event') return true;
  const local = new Date(now.getTime() + r.utcOffsetMinutes * 60_000);
  if (r.lastRunDate === local.toISOString().slice(0, 10)) return false;
  if (info.cadence === 'weekly' && local.getUTCDay() !== (r.weekday ?? info.weekday)) return false;
  return local.getUTCHours() === r.hour;
}

const WORDS: Array<[RoutineKind, RegExp]> = [
  ['prep_watch', /soak|thaw|marinat|prep(are)? (for )?tomorrow|night before/],
  ['use_it_first', /expir|go(ing)? (bad|off)|use (it )?first|spoil/],
  ['weekly_recap', /recap|summary|how much .*(spent|wasted)|report/],
  ['week_planner', /plan.*(week|dinner|meal)|weekly plan|meal plan/],
  ['cooks_note', /\bcook(’|')?s? note|(send|tell).*(my |the )cook\b|maid/],
  ['pantry_keeper', /restock|running (low|out)|update.*(pantry|stock)/],
  ['recipe_inbox', /new recipe|when i (save|share|add)/],
  ['kitchen_shift', /shift|prep list|team task/],
];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function parseRoutineRequest(text: string): { kind: RoutineKind; weekday: number | null; hour: number } | null {
  const t = text.toLowerCase();
  const hit = WORDS.find(([, re]) => re.test(t));
  if (!hit) return null;
  const info = ROUTINES.find((r) => r.kind === hit[0])!;
  const day = DAYS.findIndex((d) => t.includes(d));
  let hour = info.hour;
  const at = t.match(/\bat (\d{1,2})(?::\d{2})?\s*(am|pm)?|\b(\d{1,2})\s*(am|pm)\b/);
  if (at) {
    const n = Number(at[1] ?? at[3]);
    const half = at[2] ?? at[4];
    const evening = !half && /evening|night/.test(t);
    hour = ((half === 'pm' || evening) && n < 12 ? n + 12 : half === 'am' && n === 12 ? 0 : n) % 24;
  } else if (/morning/.test(t)) hour = 8;
  else if (/night/.test(t)) hour = 20;
  else if (/evening/.test(t)) hour = 18;
  return { kind: hit[0], weekday: info.cadence === 'weekly' ? (day >= 0 ? day : info.weekday) : null, hour };
}
