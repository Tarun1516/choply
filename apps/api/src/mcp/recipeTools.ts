// MCP recipe tools — thin proxies that re-export the schema + descriptions.
// The actual handlers live in apps/api/src/mcp/server.ts; the per-domain
// files here are documentation surfaces for the model and humans.
import { recipeReadSchema, recipeSearchSchema, recipeScaleSchema, recipeVersionDiffSchema } from '@choply/ai';

export { recipeReadSchema, recipeSearchSchema, recipeScaleSchema, recipeVersionDiffSchema };
export const RECIPE_TOOL_DOCS = {
  'recipe.read': 'Read a single recipe by id. Use when the user references a specific recipe by name in their library.',
  'recipe.search': "Search the user's recipe library by free-text query (matches title, ingredients, tags).",
  'recipe.scale': 'Scale a recipe to a target serving count. Returns rescaled ingredient quantities and any pan/time notes.',
  'recipe.version_diff': 'Diff two versions of a recipe. Returns a structured list of added/removed/changed lines.',
} as const;
