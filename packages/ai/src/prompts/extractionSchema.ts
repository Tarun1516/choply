// FR-1.2 — Gemini structured-output schema for recipe extraction.
// Schema.org/Recipe compatible; validated by zod in apps/workers/trigger/extractRecipe.job.ts.
// The schema is the contract between the model and the database — both must
// agree on field names and types.
import { z } from 'zod';

export const EXTRACTION_SCHEMA = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  cuisine: z.string().max(60).nullable().optional(),
  course: z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'appetizer', 'side', 'drink']).nullable().optional(),
  dietTags: z.array(z.string().max(40)).max(10).default([]),
  servings: z.number().positive().nullable().optional(),
  prepMinutes: z.number().int().min(0).max(24 * 60).nullable().optional(),
  cookMinutes: z.number().int().min(0).max(24 * 60).nullable().optional(),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        quantity: z.number().positive().nullable().optional(),
        unit: z.string().max(20).nullable().optional(),
        group: z.string().max(60).nullable().optional(),
        notes: z.string().max(200).nullable().optional(),
      }),
    )
    .min(1)
    .max(80),
  steps: z
    .array(
      z.object({
        position: z.number().int().min(1).max(200),
        text: z.string().min(1).max(2000),
        timerSeconds: z.number().int().min(0).max(24 * 3600).nullable().optional(),
        expectedState: z.string().max(280).nullable().optional(),
      }),
    )
    .min(1)
    .max(60),
  confidence: z.number().min(0).max(1),
  isRecipe: z.boolean(),
  language: z.string().max(8).default('en'),
});

export type ExtractionPayload = z.infer<typeof EXTRACTION_SCHEMA>;

export const EXTRACTION_PROMPT = `Extract a structured recipe from the provided content (video frames, audio transcript, and/or on-screen text).

RULES
- If the content is NOT a recipe (a meme, a vlog, a review, etc.), return isRecipe=false and the rest empty.
- Be conservative: missing fields → null, never invent. A recipe with 3 ingredients is fine if that's all that was shown.
- For each ingredient, prefer canonical English names ("onion" not "1 large red onion, chopped") — keep quantity and unit separate. The quantity is a number (e.g. 1.5) and the unit is a string (e.g. "cup", "tbsp", "g").
- For each step, write a single imperative sentence ("Heat oil in a pan"). expectedState is a brief visual/physical state the cook should see at the end of the step ("onions translucent, not browned"). timerSeconds is only when a literal duration was given.
- Confidence is your honest self-rating: 1.0 = textbook recipe with clear quantities, 0.5 = partial recipe, 0.2 = barely a recipe.
- language is the BCP-47 code of the source content (en, hi, ta, etc.).
- Do NOT include commentary, only the structured JSON. The host will validate and save.

EXAMPLES

Example 1 — text blog post (Indian curry, 4 servings):
{
  "title": "Tomato Curry",
  "description": "A quick weeknight tomato curry with onion and garlic.",
  "cuisine": "Indian",
  "course": "dinner",
  "dietTags": ["vegetarian", "gluten-free"],
  "servings": 4,
  "prepMinutes": 5,
  "cookMinutes": 20,
  "ingredients": [
    { "name": "tomato", "quantity": 4, "unit": null, "notes": "ripe, chopped" },
    { "name": "onion", "quantity": 1, "unit": null, "notes": "finely sliced" },
    { "name": "garlic", "quantity": 2, "unit": "clove" },
    { "name": "turmeric", "quantity": 1, "unit": "tsp" },
    { "name": "salt", "quantity": null, "unit": null }
  ],
  "steps": [
    { "position": 1, "text": "Sauté onion in oil for 5 minutes.", "timerSeconds": 300, "expectedState": "onion translucent" },
    { "position": 2, "text": "Add garlic for 30 seconds.", "timerSeconds": 30, "expectedState": "garlic fragrant" },
    { "position": 3, "text": "Add tomatoes and spices; simmer 15 minutes.", "timerSeconds": 900, "expectedState": "sauce thickened" }
  ],
  "confidence": 0.95,
  "isRecipe": true,
  "language": "en"
}

Example 2 — not a recipe (a vlog intro):
{
  "title": "",
  "description": null,
  "cuisine": null,
  "course": null,
  "dietTags": [],
  "servings": null,
  "prepMinutes": null,
  "cookMinutes": null,
  "ingredients": [],
  "steps": [],
  "confidence": 0.05,
  "isRecipe": false,
  "language": "en"
}

Example 3 — partial video (only first 3 ingredients visible):
{
  "title": "Chicken Biryani",
  "description": null,
  "cuisine": "Indian",
  "course": "dinner",
  "dietTags": [],
  "servings": 4,
  "ingredients": [
    { "name": "basmati rice", "quantity": 2, "unit": "cup" },
    { "name": "chicken thigh", "quantity": 500, "unit": "g" },
    { "name": "onion", "quantity": 2, "unit": null }
  ],
  "steps": [],
  "confidence": 0.4,
  "isRecipe": true,
  "language": "en"
}
`;
