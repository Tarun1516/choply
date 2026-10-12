// C3 — schema barrel. The ops.ts file used to hold every non-user/recipe/
// workspace/partner/memory/community/sharing/billing/inbox table. It has been
// split into per-domain files (`pantry.ts`, `calendar.ts`, `agents.ts`) per
// docs/07's 15-file file-structure expectation. This file now re-exports from
// those domain files so existing imports (`from '@choply/db'`) keep working.
export * from './pantry';
export * from './calendar';
export * from './agents';