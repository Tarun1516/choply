// zod recipeSchema — schema.org/Recipe compatible (import target shape).
// Drives middleware/validate.ts and the Gemini structured-output extraction.
import { z } from 'zod';

export const recipeIngredientSchema = z.object({
  name: z.string().min(1).max(200),
  quantity: z.number().positive().optional(),
  unit: z.string().max(50).optional(),
  group: z.string().max(100).optional(),
  ingredientId: z.string().uuid().optional(),
  optional: z.boolean().optional(),
});

export const recipeStepSchema = z.object({
  position: z.number().int().positive(),
  text: z.string().min(1).max(2000),
  timerMinutes: z.number().int().positive().optional(),
  mediaUrl: z.string().url().optional(),
  expectedState: z.string().max(200).optional(),
  referenceTimestampS: z.number().nonnegative().optional(),
});

// changes.md §7 — per-field import confidence (0-1 per section). The review
// UI uses it to point at WHAT to check; absent sections fall back to the
// recipe-level confidence.
export const fieldConfidenceSchema = z.object({
  title: z.number().min(0).max(1).optional(),
  ingredients: z.number().min(0).max(1).optional(),
  steps: z.number().min(0).max(1).optional(),
  servings: z.number().min(0).max(1).optional(),
  timing: z.number().min(0).max(1).optional(),
});
export type FieldConfidence = z.infer<typeof fieldConfidenceSchema>;

export const recipeSourceSchema = z.object({
  type: z.enum(['manual', 'voice', 'import', 'ai_discovery', 'community']),
  platform: z.string().optional(),
  author: z.string().optional(),
  url: z.string().url().optional(),
  // changes.md §7 — set by the import pipeline (worker sourceAttribution).
  extractedViaVideo: z.boolean().optional(),
  fieldConfidence: fieldConfidenceSchema.optional(),
});

export const recipeSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
  servings: z.number().positive(),
  prepMinutes: z.number().int().positive().optional(),
  cookMinutes: z.number().int().positive().optional(),
  ingredients: z.array(recipeIngredientSchema).min(1),
  steps: z.array(recipeStepSchema).min(1),
  cuisine: z.string().max(100).optional(),
  course: z.string().max(100).optional(),
  dietTags: z.array(z.string()).default([]),
  notes: z.string().max(5000).optional(),
  tags: z.array(z.string()).default([]),
  coverUrl: z.string().url().optional(),
  source: recipeSourceSchema,
  version: z.number().int().positive().optional(),
  vaultEncrypted: z.boolean().default(false),
});

export type RecipeInput = z.infer<typeof recipeSchema>;

/** Gemini structured-output extraction schema (09-AI-System-Design.md §5.1). */
export const extractionOutputSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  servings: z.number().int().positive().optional(),
  prepTimeMin: z.number().int().positive().optional(),
  cookTimeMin: z.number().int().positive().optional(),
  cuisine: z.string().optional(),
  course: z.enum(['breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'drink', 'other']).optional(),
  dietTags: z.array(z.string()).default([]),
  ingredients: z.array(z.object({
    name: z.string(),
    qty: z.number().nullable(),
    unit: z.string().nullable(),
    prep: z.string().optional(),
    group: z.string().optional(),
  })),
  steps: z.array(z.object({
    index: z.number().int(),
    text: z.string(),
    timerSec: z.number().int().optional(),
    expectedState: z.string().optional(),
    startSec: z.number().optional(),
    endSec: z.number().optional(),
  })),
  isRecipe: z.boolean(),
  confidence: z.number().min(0).max(1),
  // changes.md §7 — per-field import confidence so the review UI can point at
  // WHAT to check ("check the steps") instead of one blob score. Optional so
  // outputs that predate it stay valid; callers fall back to `confidence`.
  fieldConfidence: fieldConfidenceSchema.optional(),
  sourceAttribution: z.object({
    platform: z.string().optional(),
    author: z.string().optional(),
    originalUrl: z.string().optional(),
    thumbnailUrl: z.string().optional(),
  }).optional(),
});

export type ExtractionOutput = z.infer<typeof extractionOutputSchema>;