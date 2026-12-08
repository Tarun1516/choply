// Typed client for the kitchen agents (NF9–NF20).
//
// Every response here is the agent's own contract: the arithmetic ones
// (/scale, /convert, /pantry-reconcile, /shopping-plan) return the numbers AND
// the maths string that produced them, so the screen can show the working
// instead of asking the cook to trust a total.
import { api } from './client';

export type Aisle = 'produce' | 'dairy' | 'bakery' | 'meat' | 'frozen' | 'pantry' | 'spices' | 'beverages' | 'other';

export interface ShoppingItem {
  name: string;
  quantity: number;
  unit: string;
  aisle: Aisle;
  have: number;
  math: string;
}

export interface ShoppingPlanResult {
  aisles: Array<{ aisle: Aisle; items: ShoppingItem[] }>;
  totalItems: number;
  coveredByPantry: number;
  notes: string[];
  cartId?: string | null;
}

export interface MealPlanDay {
  day: number;
  date: string;
  recipeId: string;
  title: string;
  prepMinutes: number;
  servings: number;
  leftoverOf?: string;
}

export interface MealPlanResult {
  weekStart: string;
  days: MealPlanDay[];
  totalPrepMinutes: number;
  withinBudget: boolean;
  notes: string[];
  shopping: ShoppingPlanResult;
  candidatesConsidered: number;
}

export interface Substitute {
  name: string;
  ratio: string;
  tasteImpact: string;
  confidence: number;
  source: 'graph' | 'rules' | 'model';
}

export interface ScaledLine {
  name: string;
  unit?: string | null;
  baseQuantity: number | null;
  scaledQuantity: number | null;
  math: string;
  unquantified: boolean;
}

export interface ScaledRecipeResult {
  recipeId: string;
  title: string;
  fromServings: number;
  toServings: number;
  factor: number;
  lines: ScaledLine[];
  notes: string[];
}

export interface PlanStep {
  id: string;
  kind: string;
  title: string;
  detail: string;
  requiresApproval: boolean;
  status: 'pending' | 'approved' | 'applied' | 'rejected';
}

export interface PlanResult {
  planId: string;
  goal: string;
  steps: PlanStep[];
}

export interface AgentSchedule {
  weeklyDigest: boolean;
  expiryAlerts: boolean;
  priceWatch: boolean;
  digestWeekday: number;
  lastRunAt: string | null;
}

export function pantryReconcile(body: { recipeId: string; servings?: number; apply: boolean }) {
  return api.post<{
    recipeTitle: string;
    servings: number;
    applied: boolean;
    deductions: Array<{ pantryItemId: string; name: string; before: number; after: number; unit: string; math: string }>;
    runOuts: Array<{ name: string; after: number; unit: string }>;
    unmatched: Array<{ name: string }>;
    needsReview: Array<{ name: string; recipeUnit: string; pantryUnit: string }>;
  }>('/agents/pantry-reconcile', body);
}

export function shoppingPlanAgent(body: { recipeIds: string[]; createCart: boolean }) {
  return api.post<ShoppingPlanResult>('/agents/shopping-plan', body);
}

export function mealPlanAgent(body: {
  weekStart: string;
  days?: number;
  prepTimeBudgetMin?: number;
  householdServings?: number;
  dietTags?: string[];
}) {
  return api.post<MealPlanResult>('/agents/meal-plan', body);
}

export function applyMealPlan(body: { weekStart: string; days: MealPlanDay[] }) {
  return api.post<{ created: number; entryIds: string[] }>('/agents/meal-plan/apply', body);
}

export function substitutionAgent(body: { ingredient: string; recipeId?: string }) {
  return api.post<{ ingredient: string; swaps: Substitute[] }>('/agents/substitutions', body);
}

export function scaleAgent(body: { recipeId: string; targetServings: number }) {
  return api.post<ScaledRecipeResult>('/agents/scale', body);
}

export function proposePlan(body: { goal: string; recipes?: string[] }) {
  return api.post<PlanResult>('/agents/plans', body);
}

export function decidePlanStep(planId: string, stepId: string, approve: boolean) {
  return api.post<{ planId: string; steps: PlanStep[] }>('/agents/plans/' + planId + '/steps/' + stepId, { approve });
}

export function applyPlan(planId: string) {
  return api.post<{ planId: string; applied: number; failed: number; steps: PlanStep[] }>('/agents/plans/' + planId + '/apply', {});
}

export function fetchSchedule() {
  return api.get<AgentSchedule>('/agents/scheduled');
}

export function saveSchedule(body: AgentSchedule) {
  return api.put<AgentSchedule>('/agents/scheduled', {
    weeklyDigest: body.weeklyDigest,
    expiryAlerts: body.expiryAlerts,
    priceWatch: body.priceWatch,
    digestWeekday: body.digestWeekday,
  });
}
