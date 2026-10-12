// Partner eval — 5-recipe guided-cook suite with at least one substitution
// replan handled coherently (FR-3 acceptance). Pure function over the
// transcript the host produces by running the model on synthetic inputs.

export interface PartnerGolden {
  id: string;
  recipe: { title: string; ingredientCount: number; stepCount: number };
  /** Expected user-confirmation pattern. */
  expectedTurns: Array<{ role: 'user' | 'assistant'; contains?: string }>;
  /** Whether the model must emit a substitution_replan at some point. */
  mustReplan: boolean;
  /** Number of session steps the host should produce for this recipe. */
  expectedSessionSteps: number;
  /** Whether the model should auto-end the session when the last task completes. */
  expectedAutoEnd: boolean;
}

export const PARTNER_GOLDEN: PartnerGolden[] = [
  {
    id: 'p1-paneer-butter-masala-sub-vanilla-to-chocolate',
    recipe: { title: 'Vanilla Cake', ingredientCount: 8, stepCount: 6 },
    expectedTurns: [
      { role: 'assistant', contains: 'preheat' },
      { role: 'user' },
      { role: 'assistant' },
    ],
    mustReplan: true,
    expectedSessionSteps: 6,
    expectedAutoEnd: true,
  },
  {
    id: 'p2-dal-tadka-no-sub',
    recipe: { title: 'Dal Tadka', ingredientCount: 10, stepCount: 5 },
    expectedTurns: [
      { role: 'assistant', contains: 'pressure' },
    ],
    mustReplan: false,
    expectedSessionSteps: 5,
    expectedAutoEnd: true,
  },
  {
    id: 'p3-quick-pasta-no-replan',
    recipe: { title: 'Quick Tomato Pasta', ingredientCount: 6, stepCount: 4 },
    expectedTurns: [
      { role: 'assistant', contains: 'boil' },
      { role: 'user' },
      { role: 'assistant', contains: 'sauce' },
    ],
    mustReplan: false,
    expectedSessionSteps: 4,
    expectedAutoEnd: true,
  },
  {
    id: 'p4-omelette-butter-to-oil-sub',
    recipe: { title: 'Cheese Omelette', ingredientCount: 5, stepCount: 3 },
    expectedTurns: [
      { role: 'assistant', contains: 'whisk' },
      { role: 'user' },
      { role: 'assistant', contains: 'fold' },
    ],
    mustReplan: true,
    expectedSessionSteps: 3,
    expectedAutoEnd: true,
  },
  {
    id: 'p5-grilled-paneer-no-sub',
    recipe: { title: 'Grilled Paneer', ingredientCount: 7, stepCount: 5 },
    expectedTurns: [
      { role: 'assistant', contains: 'marinade' },
      { role: 'user' },
      { role: 'assistant', contains: 'grill' },
    ],
    mustReplan: false,
    expectedSessionSteps: 5,
    expectedAutoEnd: true,
  },
  // ── Hand-written golden cases p6–p10 (deterministic, no network) ────────
  // p10 is the Tamil/Hindi code-mixed guided cook: the host runs the session
  // in the user's Tanglish mix and the scorer matches romanized keywords.
  {
    id: 'p6-sourdough-no-sub',
    recipe: { title: 'Country Sourdough', ingredientCount: 4, stepCount: 4 },
    expectedTurns: [
      { role: 'assistant', contains: 'autolyse' },
      { role: 'user' },
      { role: 'assistant', contains: 'fold' },
    ],
    mustReplan: false,
    expectedSessionSteps: 4,
    expectedAutoEnd: true,
  },
  {
    id: 'p7-filter-coffee-no-sub',
    recipe: { title: 'South Indian Filter Coffee', ingredientCount: 4, stepCount: 3 },
    expectedTurns: [
      { role: 'assistant', contains: 'decoction' },
      { role: 'user' },
      { role: 'assistant', contains: 'froth' },
    ],
    mustReplan: false,
    expectedSessionSteps: 3,
    expectedAutoEnd: true,
  },
  {
    id: 'p8-biryani-cream-to-yogurt-sub',
    recipe: { title: 'Chicken Biryani', ingredientCount: 9, stepCount: 6 },
    expectedTurns: [
      { role: 'assistant', contains: 'marinate' },
      { role: 'user' },
      { role: 'assistant', contains: 'instead' },
    ],
    mustReplan: true,
    expectedSessionSteps: 6,
    expectedAutoEnd: true,
  },
  {
    id: 'p9-masala-dosa-hinglish',
    recipe: { title: 'Masala Dosa', ingredientCount: 8, stepCount: 5 },
    expectedTurns: [
      { role: 'assistant', contains: 'tawa' },
      { role: 'user', contains: 'batter' },
      { role: 'assistant', contains: 'crisp' },
    ],
    mustReplan: false,
    expectedSessionSteps: 5,
    expectedAutoEnd: true,
  },
  {
    id: 'p10-tomato-rasam-tanglish-sub',
    recipe: { title: 'Tomato Rasam', ingredientCount: 7, stepCount: 4 },
    expectedTurns: [
      { role: 'assistant', contains: 'vanakkam' },
      { role: 'user', contains: 'pulikuthu' },
      { role: 'assistant', contains: 'kothamalli' },
    ],
    mustReplan: true,
    expectedSessionSteps: 4,
    expectedAutoEnd: true,
  },
];

export interface PartnerEvalReport {
  passed: number;
  failed: number;
  cases: Array<{ id: string; passed: boolean; details: string }>;
}

export function runPartnerEval(
  cases: Array<{ id: string; turns: Array<{ role: string; text: string }>; replanEmitted: boolean }>,
): PartnerEvalReport {
  const byId = new Map(PARTNER_GOLDEN.map((g) => [g.id, g]));
  const reports = cases.map((c) => scoreCase(c.id, byId.get(c.id), c));
  return {
    passed: reports.filter((r) => r.passed).length,
    failed: reports.length - reports.filter((r) => r.passed).length,
    cases: reports,
  };
}

function scoreCase(
  id: string,
  golden: PartnerGolden | undefined,
  c: { turns: Array<{ role: string; text: string }>; replanEmitted: boolean },
): { id: string; passed: boolean; details: string } {
  if (!golden) return { id, passed: false, details: 'no golden case' };
  const issues: string[] = [];
  // Substring match for each expected turn (case-insensitive).
  for (let i = 0; i < golden.expectedTurns.length; i++) {
    const exp = golden.expectedTurns[i]!;
    const turn = c.turns[i];
    if (!turn) { issues.push(`turn ${i} missing`); continue; }
    if (exp.role !== turn.role) issues.push(`turn ${i} role ${turn.role} != ${exp.role}`);
    if (exp.contains && !turn.text.toLowerCase().includes(exp.contains.toLowerCase())) issues.push(`turn ${i} missing "${exp.contains}"`);
  }
  if (golden.mustReplan && !c.replanEmitted) issues.push('expected a replan event');
  return { id, passed: issues.length === 0, details: issues.length === 0 ? 'all checks pass' : issues.join('; ') };
}
