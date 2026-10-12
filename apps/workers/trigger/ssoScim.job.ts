// SCIM 2.0 reconciliation (M6 — Enterprise). Periodic sweep that ensures
// every enterprise-subscription user is a member of at least one workspace
// and has the right plan tier. The actual SCIM endpoint lives in the API
// at POST /sso/scim; this job handles periodic reconcile for any drift.

import { schedules, logger } from '@trigger.dev/sdk/v3';
import { eq, sql } from 'drizzle-orm';
import { workspaceMembers } from '@choply/db';
import { db } from './_db';

export interface SsoScimOutput {
  reconciled: number;
  finishedAt: string;
}

export const ssoScim = schedules.task({
  id: 'sso-scim',
  cron: '*/30 * * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 1 },
  run: async (): Promise<SsoScimOutput> => {
    const d = db();
    const ent = await d.execute(sql`
      select s.user_id::text as user_id, p.email, p.home_workspace_id::text as ws
      from subscriptions s
      join profiles p on p.id = s.user_id
      where s.plan_tier = 'enterprise' and s.status = 'active'
    `);
    const rows = ((ent as unknown as { rows?: Array<{ user_id: string; email: string; ws: string | null }> }).rows ?? []);
    let reconciled = 0;
    for (const r of rows) {
      const membership = await d
        .select({ workspaceId: workspaceMembers.workspaceId })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, r.user_id))
        .limit(1);
      if (membership.length === 0 && r.ws) {
        await d.execute(sql`
          insert into workspace_members (workspace_id, user_id, role_key, joined_via)
          values (${r.ws}::uuid, ${r.user_id}::uuid, 'owner', 'sso')
          on conflict do nothing
        `);
        reconciled++;
      }
    }
    logger.info('sso-scim: reconciled', { reconciled, total: rows.length });
    return { reconciled, finishedAt: new Date().toISOString() };
  },
});

export default ssoScim;
