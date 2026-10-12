// Audit only. Server-side vault migration and the duplicate raw-key rotation
// task are retired: neither may receive plaintext DEKs (docs/10 §§2.6–2.8).
// Workspace rotation bookkeeping lives in workspaceKeyRotation.job.ts.
import { schedules, logger } from '@trigger.dev/sdk/v3';
import { sql } from 'drizzle-orm';
import { db } from './_db';

export const vaultAudit = schedules.task({
  id: 'vault-audit-nightly',
  cron: '17 0 * * *',
  run: async () => {
    const result = await db().execute(sql`
      SELECT r.id FROM recipes r
      WHERE r.vault_encrypted = true AND (
        r.body IS NOT NULL
        OR EXISTS (SELECT 1 FROM recipe_ingredients i WHERE i.recipe_id = r.id AND i.name IS NOT NULL)
        OR EXISTS (SELECT 1 FROM recipe_steps st WHERE st.recipe_id = r.id)
        OR EXISTS (SELECT 1 FROM recipe_versions v WHERE v.recipe_id = r.id AND
          (v.body IS NOT NULL OR v.diff IS NOT NULL OR v.diff_summary IS NOT NULL))
      ) LIMIT 100
    `);
    const rows = Array.isArray(result) ? result : (result as unknown as { rows: unknown[] }).rows;
    if (rows.length) logger.warn('vault-audit: plaintext drift detected', { count: rows.length });
    return { driftCount: rows.length };
  },
});
