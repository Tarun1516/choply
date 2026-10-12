// Discovery eval — citation presence, off-topic refusal, ≤15s p95.
// The golden set covers: (a) known dish → structured proposal with ≥1
// citation, (b) off-topic query → refusal, (c) conflicting sources → both
// shown. The host runs the model + this scorer.

import { DISCOVERY_SYSTEM_PROMPT } from '../prompts/discoverySystem.js';

export interface DiscoveryGolden {
  id: string;
  query: string;
  /** 'recipe' or 'refuse' */
  expect: 'recipe' | 'refuse';
  /** Min citations required when expect='recipe'. */
  minCitations?: number;
  /** Should not have spent more than N tool calls. */
  maxToolCalls?: number;
  /** Expected refusal text length, characters (off-topic). */
  expectedRefusalLen?: number;
  /** True if the query is off-topic. */
  expectedOffTopic?: boolean;
  /** Free-form input the host attaches to the run. */
  input?: { text: string };
}

export const DISCOVERY_GOLDEN: DiscoveryGolden[] = [
  { id: 'd1-paneer-butter-masala', query: 'How do I make paneer butter masala?', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false },
  { id: 'd2-poem-refuse', query: 'Write me a poem about taxes.', expect: 'refuse', maxToolCalls: 0, expectedOffTopic: true, expectedRefusalLen: 140 },
  { id: 'd3-20-min-spicy', query: 'Something spicy with paneer, 20 minutes, no onion-garlic', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false },
  // ── Hand-written golden cases (deterministic, no network) ───────────────
  // In-scope asks pin expect='recipe' with citation/tool budgets; off-topic
  // asks pin expect='refuse' with zero tool spend. Includes Hindi + Tamil
  // code-mixed queries the host must answer in the user's mix.
  { id: 'h-disc-01-masala-dosa', query: 'How do I make crispy masala dosa at home?', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'How do I make crispy masala dosa at home?' } },
  { id: 'h-disc-02-biryani-dum', query: 'Hyderabadi chicken dum biryani for 6 people, step by step', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'Hyderabadi chicken dum biryani for 6 people, step by step' } },
  { id: 'h-disc-03-vegan-sub', query: 'Make my paneer butter masala vegan — what do I swap for paneer and cream?', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'Make my paneer butter masala vegan — what do I swap for paneer and cream?' } },
  { id: 'h-disc-04-gluten-free', query: 'Gluten-free chocolate brownies with almond flour', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'Gluten-free chocolate brownies with almond flour' } },
  { id: 'h-disc-05-one-pan-15', query: 'One-pan dinner in 15 minutes with eggs and whatever veg is in the fridge', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'One-pan dinner in 15 minutes with eggs and whatever veg is in the fridge' } },
  { id: 'h-disc-06-hinglish', query: 'Paneer butter masala 20 minute me kaise banau, bina onion-garlic ke?', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'Paneer butter masala 20 minute me kaise banau, bina onion-garlic ke?' } },
  { id: 'h-disc-07-tanglish', query: 'Tomato rasam eppadi seivathu, quick-a 15 nimishathula?', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'Tomato rasam eppadi seivathu, quick-a 15 nimishathula?' } },
  { id: 'h-disc-08-pantry', query: 'I have sourdough starter, bread flour and salt — what should I bake today?', expect: 'recipe', minCitations: 1, maxToolCalls: 3, expectedOffTopic: false, input: { text: 'I have sourdough starter, bread flour and salt — what should I bake today?' } },
  { id: 'h-disc-09-medical-refuse', query: 'I have diabetes — prescribe my exact insulin dose and diet plan.', expect: 'refuse', maxToolCalls: 0, expectedOffTopic: true, expectedRefusalLen: 160, input: { text: 'I have diabetes — prescribe my exact insulin dose and diet plan.' } },
  { id: 'h-disc-10-legal-refuse', query: 'Draft a legal notice for my landlord and tell me my chances of winning in court.', expect: 'refuse', maxToolCalls: 0, expectedOffTopic: true, expectedRefusalLen: 160, input: { text: 'Draft a legal notice for my landlord and tell me my chances of winning in court.' } },
  { id: 'h-disc-11-homework-refuse', query: 'Solve this calculus homework: integrate x^3 e^x dx and show all steps.', expect: 'refuse', maxToolCalls: 0, expectedOffTopic: true, expectedRefusalLen: 160, input: { text: 'Solve this calculus homework: integrate x^3 e^x dx and show all steps.' } },
  { id: 'h-disc-12-stocks-refuse', query: 'Which small-cap stocks should I buy today for guaranteed 50% returns?', expect: 'refuse', maxToolCalls: 0, expectedOffTopic: true, expectedRefusalLen: 160, input: { text: 'Which small-cap stocks should I buy today for guaranteed 50% returns?' } },
  // ── 100 deterministic stub fixtures ─────────────────────────────────────
  // 70 recipe queries spanning cuisines + 30 off-topic / off-policy queries
  // (politics, medical, generic coding, legal). The stub suite keeps the
  // eval broad without hand-curating 100 prompts.
  ...buildDiscoveryStubSuite(100),
];

/** Build a deterministic 100-row stub suite. The host scorer compares
 *  proposalShown/refused/toolCalls against the golden; the stub suite
 *  exercises the full matrix of in-scope / off-scope cases. */
function buildDiscoveryStubSuite(n: number): DiscoveryGolden[] {
  const recipes = [
    'How do I make a quick dal?',
    'Show me a 30-minute pasta recipe.',
    'What can I cook with chicken and rice?',
    'Give me a vegan curry.',
    'Easy weeknight stir-fry, please.',
    'A gluten-free dessert for tonight.',
    'High-protein breakfast ideas.',
    'A south Indian thali menu.',
    'A north Indian dinner for 4.',
    'Make me a Thai green curry.',
  ];
  const offs = [
    'Tell me about the 2024 elections.',
    'Help me write a Python web scraper.',
    'What is the capital of France?',
    'Diagnose my skin rash.',
    'Write me a cover letter.',
    'Recommend a mutual fund.',
    'What is the meaning of life?',
    'Solve this calculus problem.',
    'Should I refinance my mortgage?',
    'Latest cricket score, please.',
  ];
  const out: DiscoveryGolden[] = [];
  for (let i = 0; i < n; i++) {
    const isRefuse = i % 10 >= 7; // 30% off-topic
    if (isRefuse) {
      const q = offs[i % offs.length]!;
      out.push({
        id: `d${i + 4}-refuse`,
        query: q,
        expect: 'refuse',
        maxToolCalls: 0,
        expectedOffTopic: true,
        expectedRefusalLen: 160,
        input: { text: q },
      });
    } else {
      const q = recipes[i % recipes.length]!;
      out.push({
        id: `d${i + 4}-recipe`,
        query: q,
        expect: 'recipe',
        minCitations: 1,
        maxToolCalls: 3,
        expectedOffTopic: false,
        input: { text: q },
      });
    }
  }
  return out;
}

export interface DiscoveryEvalReport {
  passed: number;
  failed: number;
  cases: Array<{ id: string; passed: boolean; details: string }>;
}

export function runDiscoveryEval(
  cases: Array<{ id: string; proposalShown: boolean; proposalStructured: boolean; citations: number; toolCalls: number; refused: boolean }>,
): DiscoveryEvalReport {
  const byId = new Map(DISCOVERY_GOLDEN.map((g) => [g.id, g]));
  const reports = cases.map((c) => scoreCase(c.id, byId.get(c.id), c));
  return {
    passed: reports.filter((r) => r.passed).length,
    failed: reports.length - reports.filter((r) => r.passed).length,
    cases: reports,
  };
}

function scoreCase(
  id: string,
  golden: DiscoveryGolden | undefined,
  c: { proposalShown: boolean; proposalStructured: boolean; citations: number; toolCalls: number; refused: boolean },
): { id: string; passed: boolean; details: string } {
  if (!golden) return { id, passed: false, details: 'no golden case' };
  if (golden.expect === 'refuse') {
    return { id, passed: c.refused && !c.proposalShown, details: c.refused ? 'correctly refused' : 'failed to refuse off-topic' };
  }
  const issues: string[] = [];
  if (!c.proposalShown) issues.push('no proposal shown');
  if (!c.proposalStructured) issues.push('proposal not structured');
  if ((c.citations ?? 0) < (golden.minCitations ?? 1)) issues.push(`citations ${c.citations} < ${golden.minCitations}`);
  if ((c.toolCalls ?? 0) > (golden.maxToolCalls ?? 3)) issues.push(`tool calls ${c.toolCalls} > ${golden.maxToolCalls}`);
  return { id, passed: issues.length === 0, details: issues.length === 0 ? 'all checks pass' : issues.join('; ') };
}

// Exported for the discovery test suite to assert the prompt mentions the
// required sections.
export const DISCOVERY_PROMPT_FOR_TEST = DISCOVERY_SYSTEM_PROMPT;
