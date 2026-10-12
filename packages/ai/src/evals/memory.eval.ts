// Memory eval — 2-year recall test (FR-11.2 acceptance).
// Given a partial clue ("that thing I made with spinach and paneer, I think
// I fried the paneer first"), the top-3 candidates should include the right
// recipe with its cookedAt timestamp.

import { rankRecallCandidates } from '../memory/retrieval.js';

export interface MemoryGolden {
  id: string;
  query: string;
  /** Entries the host supplies (with semantic scores from pgvector). */
  entries: Array<{
    id: string;
    recipeId: string | null;
    title: string | null;
    text: string;
    cookedAt: string;
    category: 'cook_history' | 'preference' | 'session_summary' | 'dietary';
    source: 'session' | 'chat' | 'manual' | null;
    expiresAt: string | null;
    semanticScore: number;
    cookCount: number;
  }>;
  /** Expected top-3 titles. */
  expectTop3: string[];
  /** The stored memory the host wrote (input side of the round-trip). */
  storedMemory: {
    kind: 'cook_history' | 'preference' | 'session_summary' | 'dietary';
    content: string;
    occurredAt: string;
  };
  /** Expected top-1 recall score (0..1). */
  expectedRecall: number;
}

export const MEMORY_GOLDEN: MemoryGolden[] = [
  {
    id: 'm1-spinach-paneer-2yr',
    query: 'that thing I made with spinach and paneer, I think I fried the paneer first',
    entries: [
      { id: 'e1', recipeId: 'r1', title: 'Palak Paneer', text: 'Made palak paneer, fried the paneer first', cookedAt: new Date(Date.now() - 730 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.92, cookCount: 4 },
      { id: 'e2', recipeId: 'r2', title: 'Matar Paneer', text: 'Cooked matar paneer', cookedAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.55, cookCount: 1 },
      { id: 'e3', recipeId: 'r3', title: 'Paneer Tikka', text: 'Grilled paneer tikka', cookedAt: new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.35, cookCount: 2 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Made palak paneer, fried the paneer first', occurredAt: new Date(Date.now() - 730 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Palak Paneer', 'Matar Paneer', 'Paneer Tikka'],
    expectedRecall: 0.92,
  },
  // ── Hand-written golden cases (deterministic, no network) ───────────────
  // Each seeds three memories with a clear semantic gap (target ≥0.90 vs
  // distractors ≤0.55) so the blended ranker (0.55 semantic + 0.25 recency +
  // 0.15 frequency + 0.05 exact) orders [target, second, third]. Includes
  // Hindi + Tamil code-mixed queries and a 2-year-old recall case.
  {
    id: 'h-mem-01-sourdough-folds',
    query: 'that sourdough with the crispy crust, I folded it four times',
    entries: [
      { id: 'h-e1-1', recipeId: 'h-r1-1', title: 'Country Sourdough', text: 'Baked country sourdough, folded four times, crispy crust', cookedAt: new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.93, cookCount: 3 },
      { id: 'h-e1-2', recipeId: 'h-r1-2', title: 'Banana Bread', text: 'Baked banana bread for office', cookedAt: new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.5, cookCount: 1 },
      { id: 'h-e1-3', recipeId: 'h-r1-3', title: 'Naan', text: 'Tried stovetop naan', cookedAt: new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.3, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Baked country sourdough, folded four times, crispy crust', occurredAt: new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Country Sourdough', 'Banana Bread', 'Naan'],
    expectedRecall: 0.93,
  },
  {
    id: 'h-mem-02-biryani-2yr',
    query: 'the hyderabadi biryani that took all sunday, dum for 25 minutes',
    entries: [
      { id: 'h-e2-1', recipeId: 'h-r2-1', title: 'Hyderabadi Chicken Biryani', text: 'Cooked Hyderabadi chicken biryani, dum 25 minutes, Sunday project', cookedAt: new Date(Date.now() - 700 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.94, cookCount: 5 },
      { id: 'h-e2-2', recipeId: 'h-r2-2', title: 'Lemon Rice', text: 'Quick lemon rice on a weeknight', cookedAt: new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.45, cookCount: 1 },
      { id: 'h-e2-3', recipeId: 'h-r2-3', title: 'Curd Rice', text: 'Simple curd rice', cookedAt: new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.3, cookCount: 1 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Cooked Hyderabadi chicken biryani, dum 25 minutes, Sunday project', occurredAt: new Date(Date.now() - 700 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Hyderabadi Chicken Biryani', 'Lemon Rice', 'Curd Rice'],
    expectedRecall: 0.94,
  },
  {
    id: 'h-mem-03-filter-coffee',
    query: 'my strong morning filter coffee with less sugar',
    entries: [
      { id: 'h-e3-1', recipeId: 'h-r3-1', title: 'Filter Coffee', text: 'Morning filter coffee, strong decoction, less sugar', cookedAt: new Date(Date.now() - 9 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.92, cookCount: 4 },
      { id: 'h-e3-2', recipeId: 'h-r3-2', title: 'Masala Chai', text: 'Evening masala chai with ginger', cookedAt: new Date(Date.now() - 50 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.5, cookCount: 2 },
      { id: 'h-e3-3', recipeId: 'h-r3-3', title: 'Cold Coffee', text: 'Blended cold coffee for guests', cookedAt: new Date(Date.now() - 120 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.32, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Morning filter coffee, strong decoction, less sugar', occurredAt: new Date(Date.now() - 9 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Filter Coffee', 'Masala Chai', 'Cold Coffee'],
    expectedRecall: 0.92,
  },
  {
    id: 'h-mem-04-vegan-paneer-swap',
    query: 'that vegan paneer swap with tofu and cashew cream',
    entries: [
      { id: 'h-e4-1', recipeId: 'h-r4-1', title: 'Vegan Paneer Butter Masala', text: 'Made vegan paneer butter masala with tofu and cashew cream', cookedAt: new Date(Date.now() - 25 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.91, cookCount: 2 },
      { id: 'h-e4-2', recipeId: 'h-r4-2', title: 'Dal Tadka', text: 'Simple dal tadka with ghee', cookedAt: new Date(Date.now() - 70 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.45, cookCount: 1 },
      { id: 'h-e4-3', recipeId: null, title: 'Vegan Preference', text: 'Preference: trying vegan meals twice a week', cookedAt: new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString(), category: 'preference', source: 'chat', expiresAt: null, semanticScore: 0.35, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Made vegan paneer butter masala with tofu and cashew cream', occurredAt: new Date(Date.now() - 25 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Vegan Paneer Butter Masala', 'Dal Tadka', 'Vegan Preference'],
    expectedRecall: 0.91,
  },
  {
    id: 'h-mem-05-rasam-tanglish',
    query: 'tomato rasam with milagu seeragam, quick 15 minutes',
    entries: [
      { id: 'h-e5-1', recipeId: 'h-r5-1', title: 'Tomato Rasam', text: 'Cooked tomato rasam with milagu and seeragam in 15 minutes', cookedAt: new Date(Date.now() - 12 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.9, cookCount: 3 },
      { id: 'h-e5-2', recipeId: 'h-r5-2', title: 'Sambar', text: 'Weekend sambar with drumstick', cookedAt: new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.48, cookCount: 1 },
      { id: 'h-e5-3', recipeId: 'h-r5-3', title: 'Pepper Chicken', text: 'Pepper chicken fry for dinner', cookedAt: new Date(Date.now() - 150 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.28, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Cooked tomato rasam with milagu and seeragam in 15 minutes', occurredAt: new Date(Date.now() - 12 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Tomato Rasam', 'Sambar', 'Pepper Chicken'],
    expectedRecall: 0.9,
  },
  {
    id: 'h-mem-06-hinglish-tuesday',
    query: 'bina onion-garlic wala paneer, tuesday ko banaya tha',
    entries: [
      { id: 'h-e6-1', recipeId: 'h-r6-1', title: 'No Onion-Garlic Paneer', text: 'Cooked bina onion-garlic paneer on Tuesday', cookedAt: new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.9, cookCount: 2 },
      { id: 'h-e6-2', recipeId: null, title: 'Tuesday Preference', text: 'Preference: no onion garlic on Tuesdays, Tuesday paneer without onion garlic', cookedAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(), category: 'preference', source: 'chat', expiresAt: null, semanticScore: 0.62, cookCount: 0 },
      { id: 'h-e6-3', recipeId: 'h-r6-3', title: 'Kadhai Paneer', text: 'Kadhai paneer with capsicum', cookedAt: new Date(Date.now() - 200 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.3, cookCount: 1 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Cooked bina onion-garlic paneer on Tuesday', occurredAt: new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['No Onion-Garlic Paneer', 'Tuesday Preference', 'Kadhai Paneer'],
    expectedRecall: 0.9,
  },
  {
    id: 'h-mem-07-brownies-office',
    query: 'gluten-free brownies with almond flour, baked for office',
    entries: [
      { id: 'h-e7-1', recipeId: 'h-r7-1', title: 'Gluten-Free Brownies', text: 'Baked gluten-free brownies with almond flour for office', cookedAt: new Date(Date.now() - 18 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.93, cookCount: 2 },
      { id: 'h-e7-2', recipeId: 'h-r7-2', title: 'Vanilla Cake', text: 'Vanilla birthday cake with frosting', cookedAt: new Date(Date.now() - 65 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.46, cookCount: 1 },
      { id: 'h-e7-3', recipeId: 'h-r7-3', title: 'Cookies', text: 'Oatmeal cookies, too sweet', cookedAt: new Date(Date.now() - 180 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.27, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Baked gluten-free brownies with almond flour for office', occurredAt: new Date(Date.now() - 18 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Gluten-Free Brownies', 'Vanilla Cake', 'Cookies'],
    expectedRecall: 0.93,
  },
  {
    id: 'h-mem-08-fish-tacos',
    query: 'fish tacos with charred tortillas and lime',
    entries: [
      { id: 'h-e8-1', recipeId: 'h-r8-1', title: 'Fish Tacos', text: 'Made fish tacos, charred tortillas, extra lime', cookedAt: new Date(Date.now() - 22 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.91, cookCount: 2 },
      { id: 'h-e8-2', recipeId: 'h-r8-2', title: 'Chicken Tacos', text: 'Chicken tacos for game night', cookedAt: new Date(Date.now() - 75 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.5, cookCount: 1 },
      { id: 'h-e8-3', recipeId: 'h-r8-3', title: 'Quesadilla', text: 'Cheese quesadilla snack', cookedAt: new Date(Date.now() - 160 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.3, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Made fish tacos, charred tortillas, extra lime', occurredAt: new Date(Date.now() - 22 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Fish Tacos', 'Chicken Tacos', 'Quesadilla'],
    expectedRecall: 0.91,
  },
  {
    id: 'h-mem-09-dosa-batter',
    query: 'crispy masala dosa, batter fermented overnight',
    entries: [
      { id: 'h-e9-1', recipeId: 'h-r9-1', title: 'Masala Dosa', text: 'Made crispy masala dosa, batter fermented overnight', cookedAt: new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.92, cookCount: 4 },
      { id: 'h-e9-2', recipeId: 'h-r9-2', title: 'Idli', text: 'Soft idli with sambar', cookedAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.48, cookCount: 1 },
      { id: 'h-e9-3', recipeId: 'h-r9-3', title: 'Uttapam', text: 'Onion uttapam breakfast', cookedAt: new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.31, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Made crispy masala dosa, batter fermented overnight', occurredAt: new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Masala Dosa', 'Idli', 'Uttapam'],
    expectedRecall: 0.92,
  },
  {
    id: 'h-mem-10-egg-bhurji',
    query: 'quick egg bhurji breakfast with onion and chili',
    entries: [
      { id: 'h-e10-1', recipeId: 'h-r10-1', title: 'Egg Bhurji', text: 'Cooked quick egg bhurji with onion and green chili', cookedAt: new Date(Date.now() - 6 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.9, cookCount: 3 },
      { id: 'h-e10-2', recipeId: 'h-r10-2', title: 'Cheese Omelette', text: 'Cheese omelette on Sunday', cookedAt: new Date(Date.now() - 35 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.47, cookCount: 1 },
      { id: 'h-e10-3', recipeId: 'h-r10-3', title: 'Boiled Eggs', text: 'Meal-prep boiled eggs', cookedAt: new Date(Date.now() - 110 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.29, cookCount: 0 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Cooked quick egg bhurji with onion and green chili', occurredAt: new Date(Date.now() - 6 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Egg Bhurji', 'Cheese Omelette', 'Boiled Eggs'],
    expectedRecall: 0.9,
  },
  {
    id: 'h-mem-11-thai-curry-allergy',
    query: 'that thai green curry without peanuts for allergy night',
    entries: [
      { id: 'h-e11-1', recipeId: 'h-r11-1', title: 'Thai Green Curry', text: 'Cooked Thai green curry, skipped peanuts for allergy night', cookedAt: new Date(Date.now() - 28 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.9, cookCount: 2 },
      { id: 'h-e11-2', recipeId: null, title: 'Peanut Allergy Note', text: 'Dietary note: severe peanuts allergy in family, avoid peanuts on allergy nights', cookedAt: new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString(), category: 'dietary', source: 'manual', expiresAt: null, semanticScore: 0.6, cookCount: 0 },
      { id: 'h-e11-3', recipeId: 'h-r11-3', title: 'Pad Thai', text: 'Pad thai with tofu takeout', cookedAt: new Date(Date.now() - 95 * 24 * 3600 * 1000).toISOString(), category: 'cook_history', source: 'session', expiresAt: null, semanticScore: 0.33, cookCount: 1 },
    ],
    storedMemory: { kind: 'cook_history', content: 'Cooked Thai green curry, skipped peanuts for allergy night', occurredAt: new Date(Date.now() - 28 * 24 * 3600 * 1000).toISOString() },
    expectTop3: ['Thai Green Curry', 'Peanut Allergy Note', 'Pad Thai'],
    expectedRecall: 0.9,
  },
  // ── 50 deterministic stub fixtures ─────────────────────────────────────
  // Each case seeds three memories, asks a query, and expects a specific
  // top-1 by title. The stub suite exercises the ranker across many
  // cuisines + time windows without hand-curating 50 prompts.
  ...buildMemoryStubSuite(50),
];

/** Build a deterministic 50-row stub suite. The host runs the model +
 *  the ranker and checks that the top-1 matches the stub's expected title. */
function buildMemoryStubSuite(n: number): MemoryGolden[] {
  const dishes = [
    'Palak Paneer', 'Matar Paneer', 'Paneer Tikka', 'Dal Tadka', 'Chicken Biryani',
    'Tomato Pasta', 'Mushroom Risotto', 'Veggie Stir-Fry', 'Thai Green Curry', 'Lemon Rice',
    'Veggie Burger', 'Tofu Scramble', 'Chickpea Salad', 'Lentil Soup', 'Egg Bhurji',
  ];
  const queries = [
    'that thing with greens and paneer, I think I fried the paneer first',
    'the chickpea salad I made last summer',
    'the risotto with mushrooms, was really creamy',
    'the stir-fry I did with whatever veg was in the fridge',
    'the biryani, took forever, was worth it',
  ];
  const out: MemoryGolden[] = [];
  for (let i = 0; i < n; i++) {
    const dish = dishes[i % dishes.length]!;
    const query = queries[i % queries.length]!;
    const ago = (i + 1) * 7 * 24 * 3600 * 1000; // 1w, 2w, 3w, ...
    const entries = [
      { id: `e${i}-1`, recipeId: `r${i}-1`, title: dish, text: `${dish} — made it with family`, cookedAt: new Date(Date.now() - ago).toISOString(), category: 'cook_history' as const, source: 'session' as const, expiresAt: null, semanticScore: 0.9, cookCount: 1 },
      { id: `e${i}-2`, recipeId: `r${i}-2`, title: dishes[(i + 3) % dishes.length]!, text: 'unrelated', cookedAt: new Date(Date.now() - ago * 2).toISOString(), category: 'cook_history' as const, source: 'session' as const, expiresAt: null, semanticScore: 0.4, cookCount: 1 },
      { id: `e${i}-3`, recipeId: `r${i}-3`, title: dishes[(i + 7) % dishes.length]!, text: 'also unrelated', cookedAt: new Date(Date.now() - ago * 3).toISOString(), category: 'cook_history' as const, source: 'session' as const, expiresAt: null, semanticScore: 0.3, cookCount: 1 },
    ];
    out.push({
      id: `m${i + 2}-${dish.toLowerCase().replace(/\s+/g, '-')}`,
      query,
      entries,
      storedMemory: { kind: 'cook_history', content: `${dish} — made it with family`, occurredAt: new Date(Date.now() - ago).toISOString() },
      expectTop3: [dish, entries[1]!.title!, entries[2]!.title!],
      expectedRecall: 0.9,
    });
  }
  return out;
}

export interface MemoryEvalReport {
  passed: number;
  failed: number;
  cases: Array<{ id: string; passed: boolean; details: string }>;
}

export function runMemoryEval(): MemoryEvalReport {
  const reports = MEMORY_GOLDEN.map((g) => {
    const top = rankRecallCandidates(g.query, g.entries, { limit: 3 });
    const topTitles = top.map((c) => c.title ?? '');
    const ok = g.expectTop3.every((title, i) => topTitles[i] === title);
    return { id: g.id, passed: ok, details: ok ? 'top-3 correct' : `expected ${g.expectTop3.join(', ')} got ${topTitles.join(', ')}` };
  });
  return {
    passed: reports.filter((r) => r.passed).length,
    failed: reports.length - reports.filter((r) => r.passed).length,
    cases: reports,
  };
}
