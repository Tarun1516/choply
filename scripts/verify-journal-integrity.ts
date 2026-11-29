// Verify the Drizzle journal is complete and correctly ordered, and that every
// journaled migration has a backing SQL file. (Full `drizzle-kit migrate`
// against stock embedded PG is not possible here: the baseline 0000 references
// pgvector's `vector` type, which embedded PG does not ship — a pre-existing
// environment constraint unrelated to the journal. The journal SQL application
// order is exercised by the vaultRecovery integration suite's own 14-file runner.)
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const journal = JSON.parse(readFileSync(resolve('packages/db/drizzle/meta/_journal.json'), 'utf8'));
const entries = journal.entries;
const files = new Set(readdirSync(resolve('packages/db/drizzle')).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)));
const expected = [
  '0000_fluffy_vertigo', '0001_vault_rotation_ingredient_idx', '0002_enterprise_m6',
  '0003_cook_together_messages', '0004_user_blocks', '0005_minutes_budget',
  '0006_audit_log_partitions', '0007_neon_rls_session_var', '0008_profiles_clerk_id',
  '0009_verified_identity_provisioning', '0010_recipes_current_version',
  '0011_recipe_children_write_policies', '0012_schema_drift_columns', '0013_vault_dek_backup',
  '0014_vault_archives', '0015_audit_retention_policy',
  '0016_webhook_principal_lookup', '0017_platform_audit_bucket',
    '0018_submit_report', '0019_rbac_hardening',
  '0020_rls_definer_role',
  '0021_addon_purchase_crediting',
  '0022_recipe_tags',
  '0023_cart_item_quotes',
  '0024_calendar_exception_slot',
  '0025_hardening_objects',
  '0026_subscription_cancel_at_period_end',
  '0027_recipe_title_source_partner_burn',
  '0028_subscription_dunning_grace',
  '0029_profile_vault_enabled_at',
  '0030_daily_night_thrasher',
  '0031_share_viewer_definer',
  '0032_new_features',
  '0033_stormy_marrow',
  '0034_rls_update_policies',
];
const tags = entries.map((e) => e.tag);
const idxSeq = entries.map((e) => e.idx);
const okContiguous = idxSeq.every((v, i) => v === i); // 0..13
const okOrder = JSON.stringify(tags) === JSON.stringify(expected);
const okFiles = tags.every((t) => files.has(t));
const okWhen = entries.every((e, i) => i === 0 || e.when > entries[i - 1].when);
console.log('entries:', entries.length);
console.log('contiguous idx (0..N):', okContiguous);
console.log('exact expected order:', okOrder);
console.log('every tag has a backing SQL:', okFiles);
console.log('when timestamps ascending:', okWhen);
if (!(okContiguous && okOrder && okFiles && okWhen)) process.exit(1);
console.log('JOURNAL INTEGRITY OK');
