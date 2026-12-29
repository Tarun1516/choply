// Drizzle schema barrel — mirrors docs/05-Data-Model.md table names EXACTLY.
export * from './users';
export * from './recipes';
export * from './partner';
// ops.ts now re-exports pantry/calendar/agents for back-compat (C3 split).
export * from './pantry';
export * from './calendar';
export * from './agents';
// Consent-gated third-party delivery connections (Zepto/Blinkit/Instamart/
// Swiggy/Zomato) — distinct from the legacy `linked_accounts` table.
export * from './connections';
export * from './ops';
export * from './workspaces';
export * from './inbox';
export * from './memory';
export * from './community';
export * from './billing';
export * from './sharing';
// §9.8 — new_features.md domains (NF3/NF4, NF7, NF5, NF6, B1/B2, NF2).
export * from './growth';
export * from './wellness';
export * from './knowledge';
export * from './creator';
export * from './b2b';
export * from './heirloom';
export * from './automations';
