// "What should Choply do?" → the capability and its limits. The cook never has
// to know which agent to pick.
import type { Constraints } from './planner';
import { addDays } from './stock';
import type { AutomationKind } from './types';

export interface Goal { capability: Exclude<AutomationKind, 'debrief' | 'receipt'> | null; constraints: Constraints }

const CAPABILITIES: Array<[NonNullable<Goal['capability']>, RegExp]> = [
  ['host_helper', /\b(guests?|party|people (are )?coming)\b|for \d+ (people|persons|of us)/],
  ['recall', /\bthat (thing|dish|recipe)\b|\bremember\b|last (summer|winter|monsoon|year)/],
  ['replanner', /\b(re-?plan|rework|ate out|eating out|skip(ped)?|missed|didn'?t cook|ran out)\b/],
  ['week_planner', /plan.*(week|dinners?|meals?)|meal plan|weekly plan/],
  ['shopping_agent', /\b(buy|shopping|cart|grocer(y|ies)|order)\b/],
  ['use_it_first', /expir|use (it |them )?(up|first)|go(ing)? (bad|off)|spoil/],
  ['cook_from_pantry', /what (can|should) (i|we) (cook|make)|from (my |the )?pantry|what'?s for dinner/],
  ['money_nutrition', /\b(spen[dt]|budget|nutrition|protein|calories|cost)\b/],
  ['skill_coach', /\b(learn|improve|skills?|practi[cs]e)\b/],
  ['kitchen_shift', /\b(prep list|shift|handover)\b/],
];
const DIET_WORDS: Array<[string, RegExp]> = [
  ['vegetarian', /(?<!non[- ])\b(veg|vegetarian)\b/],
  ['vegan', /\bvegan\b/],
  ['jain', /\bjain\b/],
  ['satvik', /\bs[a]?t?tvik\b|\bsatvik\b/],
  ['vrat', /\b(vrat|fasting|upvas)\b/],
  ['halal', /\bhalal\b/],
  ['no onion garlic', /\b(no|without) onion[\s,-]*(and |or )?garlic\b/],
];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function parseGoal(text: string, today: string): Goal {
  const t = text.toLowerCase();
  const c: Constraints = {};

  const diets = DIET_WORDS.filter(([, re]) => re.test(t)).map(([name]) => name);
  if (diets.length) c.diets = diets;
  const minutes = t.match(/(\d+)\s*(min|mins|minutes)\b/);
  if (minutes) c.maxMinutes = Number(minutes[1]);
  if (/week(day|night)s?/.test(t)) c.weekdaysOnly = true;
  const money = t.match(/(?:₹|rs\.?\s*|inr\s*)([\d,]+)/) ?? t.match(/([\d,]+)\s*(?:rupees|budget)/);
  if (money) c.budgetMinor = Number(money[1]!.replace(/,/g, '')) * 100;
  if (/\bprotein\b/.test(t)) c.highProtein = true;
  const use = t.match(/\buse (?:up )?(?:the |my |our )?([a-z][a-z ]*?)(?:\s+(?:that|which|before)\b|[,.]|$)/);
  if (use && !['it', 'them', 'first', 'up'].includes(use[1]!)) c.use = use[1]!.trim();
  const guests = t.match(/(\d+)\s*(?:people|guests?|persons|of us)\b/);
  if (guests) c.guests = Number(guests[1]);
  const burners = t.match(/(\d+)\s*burners?/);
  if (burners) c.burners = Number(burners[1]);
  const at = t.match(/\bat (\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (at) c.serveAt = ((Number(at[1]) % 12) + (at[3] === 'pm' ? 12 : 0)) * 60 + Number(at[2] ?? 0);
  const iso = t.match(/\b\d{4}-\d{2}-\d{2}\b/);
  const weekday = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (iso) c.date = iso[0];
  else if (/\btomorrow\b/.test(t)) c.date = addDays(today, 1);
  else if (/\b(today|tonight)\b/.test(t)) c.date = today;
  else if (weekday >= 0) c.date = addDays(today, ((weekday - new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);

  return { capability: CAPABILITIES.find(([, re]) => re.test(t))?.[0] ?? null, constraints: c };
}
