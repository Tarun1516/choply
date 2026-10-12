// FR-11.4 / PRD §9.6 memory retention: Free 30d, Pro 2yr, AI Pro+ unlimited*.
// Nightly hard delete of memories past the owner's plan cutoff — embeddings go
// with the rows (regenerable from remaining triples per CONTEXT §Memory).
// Runs after retentionSweep (chat history) so both retention bounds stay fresh.
import { schedules } from '@trigger.dev/sdk/v3';
import { sql } from 'drizzle-orm';
import { memories, profiles } from '@choply/db';
import { db } from './_db';

const MEMORY_TIERS = [
  { tier: 'free' as const, days: 30 },
  { tier: 'pro' as const, days: 730 },
];

export const memoryRetentionSweep = schedules.task({
  id: 'memory-retention-sweep',
  machine: 'small-1x',
  cron: '30 3 * * *',
  run: async (_payload) => {
    const d = db();
    let deletedMemories = 0;

    for (const { tier, days } of MEMORY_TIERS) {
      const cutoff = new Date(Date.now() - days * 86_400_000);
      // Owners whose newest active subscription is exactly this tier (mirror
      // of retentionSweep's owner resolution — no cross-tier deletion).
      const owners = await d
        .select({ id: profiles.id })
        .from(profiles)
        .where(
          sql`not exists (
            select 1 from subscriptions sub
            where sub.user_id = ${profiles.id} and sub.status in ('active','trialing') and sub.plan_tier <> ${tier}
          )`,
        )
        .limit(5000);

      if (owners.length === 0) continue;
      const result = await d
        .delete(memories)
        .where(
          sql`${memories.ownerId} in (${sql.join(owners.map((o) => sql`${o.id}::uuid`), sql`, `)})
            and ${memories.occurredAt} < ${cutoff.toISOString()}`,
        )
        .returning({ id: memories.id });
      deletedMemories += result.length;
    }

    return { deletedMemories };
  },
});
