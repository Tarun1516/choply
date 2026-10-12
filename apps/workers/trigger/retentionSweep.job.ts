// FR-2.4 chat history retention (docs/05 §20): Free 7 days, Pro 1 year,
// AI Pro+ unlimited. Runs nightly; resolves each owner's plan tier and
// hard-deletes messages past their cutoff. Chats themselves survive as shells
// (messageCount resets) so thread identity and proposals inbox stay browsable.
import { schedules } from '@trigger.dev/sdk/v3';
import { sql } from 'drizzle-orm';
import { aiChatMessages, profiles } from '@choply/db';
import { chatRetentionCutoff } from '@choply/shared';
import { db } from './_db';

const RETENTION_TIERS = [
  { tier: 'free' as const, days: 7 },
  { tier: 'pro' as const, days: 365 },
];

export const retentionSweep = schedules.task({
  id: 'retention-sweep',
  machine: 'small-1x',
  cron: '0 3 * * *',
  run: async (_payload) => {
    const d = db();
    let deletedMessages = 0;

    for (const { tier } of RETENTION_TIERS) {
      const cutoff = chatRetentionCutoff(tier);
      if (!cutoff) continue;
      // Owners whose *effective* tier is exactly this tier: the newest
      // active/trialing subscription wins, otherwise the user is Free.
      // (Previous predicate matched subscription-less users under every
      // tier; scoping by effective tier makes each owner match exactly one.)
      const owners = await d
        .select({ id: profiles.id })
        .from(profiles)
        .where(
          sql`coalesce((
            select sub.plan_tier from subscriptions sub
            where sub.user_id = ${profiles.id} and sub.status in ('active','trialing')
            order by sub.created_at desc limit 1
          ), 'free') = ${tier}`,
        )
        .limit(5000);

      if (owners.length === 0) continue;
      const result = await d
        .delete(aiChatMessages)
        .where(
          sql`exists (
            select 1 from ai_chats ch
            where ch.id = ${aiChatMessages.chatId} and ch.owner_id in (${sql.join(owners.map((o) => sql`${o.id}::uuid`), sql`, `)})
          ) and ${aiChatMessages.createdAt} < ${cutoff.toISOString()}`,
        )
        .returning({ id: aiChatMessages.id });
      deletedMessages += result.length;
    }

    // Recount message counts on affected chats (cheap enough nightly).
    await d.execute(sql`
      update ai_chats ch set message_count = (
        select count(*)::int from ai_chat_messages m where m.chat_id = ch.id
      )
    `);

    return { deletedMessages };
  },
});
