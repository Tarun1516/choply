// @choply/db — Drizzle schema + client. Mirrors docs/05-Data-Model.md.
// Used by apps/api and apps/workers ONLY (never apps/mobile — ESLint boundary).
export * from './schema';
export { createDbClient } from './client';
export type { DbClient } from './client';
export * from './automations';
