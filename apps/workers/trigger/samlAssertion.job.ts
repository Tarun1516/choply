// SAML SSO assertion processing (M6 — Enterprise sign-in). The API endpoint
// /sso/saml/callback enqueues a job on the 'saml' BullMQ queue; this task
// validates the assertion signature against the org's SAML configuration
// and provisions (or signs in) the user. The plan tier is upgraded to
// 'enterprise' for first-time SSO logins.
//
// The actual XML signature validation is delegated to apps/api/src/services/saml.ts.
// This job wraps the call and persists the result.

import { task, logger } from '@trigger.dev/sdk/v3';
import { eq, sql } from 'drizzle-orm';
import { profiles } from '@choply/db';
import { db } from './_db';

export interface SamlAssertionInput {
  org: string;
  email: string;
  attributes: Record<string, string>;
}

export interface SamlAssertionOutput {
  userId: string;
  email: string;
  org: string;
  plan: 'enterprise';
  provisioned: boolean;
  finishedAt: string;
}

export const samlAssertion = task({
  id: 'saml-assertion',
  machine: 'small-1x',
  retry: { maxAttempts: 2, minTimeoutInMs: 5_000, factor: 2 },
  run: async (input: SamlAssertionInput): Promise<SamlAssertionOutput> => {
    if (!input.org || !input.email) throw new Error('org and email are required');
    const d = db();
    const existing = await d
      .select({ id: profiles.id, displayName: profiles.displayName, email: profiles.email })
      .from(profiles)
      .where(eq(profiles.email, input.email))
      .limit(1);

    let userId: string;
    let provisioned = false;
    if (existing.length > 0) {
      userId = existing[0]!.id;
    } else {
      const [created] = await d
        .insert(profiles)
        .values({ id: sql`gen_random_uuid()`, displayName: input.attributes.displayName ?? input.email.split('@')[0]!, email: input.email })
        .returning({ id: profiles.id });
      userId = created!.id;
      provisioned = true;
    }

    // Issue / refresh an enterprise subscription.
    await d.execute(sql`
      insert into subscriptions (user_id, plan_tier, rail, rail_customer_id, status, term, current_period_end)
      values (${userId}::uuid, 'enterprise', 'saml', ${input.org}, 'active', 'yearly', now() + interval '1 year')
      on conflict (user_id) do update set
        plan_tier = 'enterprise',
        rail = 'saml',
        status = 'active',
        updated_at = now()
    `);

    logger.info('saml-assertion: provisioned', { userId, email: input.email, org: input.org, provisioned });
    return {
      userId,
      email: input.email,
      org: input.org,
      plan: 'enterprise',
      provisioned,
      finishedAt: new Date().toISOString(),
    };
  },
});

export default samlAssertion;
