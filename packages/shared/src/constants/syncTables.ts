// Offline-first table vocabulary (docs/05 §19 PowerSync sync rules).
//
// SERVER_ONLY_TABLES must NEVER appear in PowerSync bucket definitions or any
// device cache: keys (public/backups/envelopes), money (usage_counters,
// billing_events, subscriptions), commerce credentials (linked_accounts),
// pipeline internals (import_jobs, session_events), moderation (reports),
// audit trail, and chat bodies (server-fetched under plan retention).
// Guarded by packages/shared tests; the mobile write queue enforces at runtime.

export const SERVER_ONLY_TABLES = [
  'user_public_keys',
  'user_key_backups',
  'recipe_key_envelopes',
  'usage_counters',
  'billing_events',
  'subscriptions',
  'linked_accounts',
  'import_jobs',
  'session_events',
  'workspace_audit_log',
  'ai_chat_messages',
  'reports',
] as const;

export type ServerOnlyTable = (typeof SERVER_ONLY_TABLES)[number];

/** Tables materialized in bucket_definitions (docs/05 §19) — safe for device SQLite. */
export const OFFLINE_SYNCED_TABLES = [
  // user_data
  'profiles',
  'user_settings',
  'recipes',
  'recipe_ingredients',
  'recipe_steps',
  'collections',
  'collection_recipes',
  'pantry_items',
  'calendar_entries',
  'calendar_reminders',
  'ingredients',
  'ingredient_names',
  'memories',
  'notification_preferences',
  // §9.8 (new_features.md): NF7 household guardian profiles are enforcement
  // context the offline app reads (session start, cart drafts).
  'dietary_profiles',
  // workspace_data
  'workspace_members',
] as const;

export type OfflineSyncedTable = (typeof OFFLINE_SYNCED_TABLES)[number];

export function isServerOnlyTable(table: string): boolean {
  return (SERVER_ONLY_TABLES as readonly string[]).includes(table);
}
