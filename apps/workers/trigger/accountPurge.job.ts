// DPDP/GDPR account purge (PRD §10, docs/10 §4): DELETE /me stamps
// profiles.purge_at = now()+30d; this daily sweep hard-deletes everything the
// user owns once the window elapses, anonymizes residual references, and
// Clerk owns the identity record; this job deletes application data only.
// DB: Neon via DATABASE_URL (workers are RLS-exempt service paths).
import { schedules } from '@trigger.dev/sdk/v3';
import { eq, lte, sql } from 'drizzle-orm';
import {
  profiles, userSettings, notificationPreferences, devices, autobuySettings,
  recipes, recipeIngredients, recipeSteps, recipeMedia, recipeVersions,
  collections, collectionRecipes, imports, importJobs, voiceNotes,
  aiChats, aiChatMessages, aiProposals, partnerSessions, sessionTasks,
  sessionTimers, sessionEvents, agentRuns, shoppingCarts, shoppingCartItems,
  pantryItems, pantryTransactions, calendarEntries, calendarReminders,
  shareLinks, memories, inboxItems, userPublicKeys, userKeyBackups,
  recipeKeyEnvelopes, subscriptions, usageCounters, addonPurchases,
  workspaceMembers, workspaceJoinRequests, channelMembers, posts, comments,
  likes, reports,
} from '@choply/db';
import { db } from './_db';

export const accountPurge = schedules.task({
  id: 'account-purge',
  cron: '0 4 * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 3, minTimeoutInMs: 60_000, factor: 2 },
  run: async () => {
    const d = db();
    const due = await d.select({ id: profiles.id }).from(profiles).where(lte(profiles.purgeAt, new Date())).limit(20);
    const purged: string[] = [];

    for (const { id } of due) {
      await purgeUser(d as never, id);
      purged.push(id);
    }
    return { purged };
  },
});

async function purgeUser(d: ReturnType<typeof db>, userId: string) {
  // Identity is owned by Clerk. Delete it first, idempotently, so a retry
  // after a partial DB purge cannot leave an orphaned login. A 404 means the
  // identity is already gone.
  const identity = await d
    .select({ clerkId: profiles.clerkId })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1);
  const clerkId = identity[0]?.clerkId;
  const clerkSecret = process.env.CLERK_SECRET_KEY;
  if (clerkId && clerkSecret) {
    const res = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${clerkSecret}` },
    }).catch((e) => {
      console.error('clerk user delete failed', e);
      return null;
    });
    if (!res || (!res.ok && res.status !== 404)) {
      throw new Error(`clerk user delete failed for ${clerkId}: HTTP ${res?.status ?? 'network'}`);
    }
  } else if (clerkId) {
    console.error('CLERK_SECRET_KEY is unset; Clerk identity', clerkId, 'was not deleted');
  }

  // Children first (FK order), scoped by owner. Soft-deleted rows included.
  const ownedRecipes = d.select({ id: recipes.id }).from(recipes).where(eq(recipes.ownerId, userId));

  await d.delete(likes).where(eq(likes.userId, userId));
  await d.delete(comments).where(eq(comments.authorId, userId));
  await d.delete(posts).where(eq(posts.authorId, userId));
  await d.delete(channelMembers).where(eq(channelMembers.userId, userId));
  await d.delete(reports).where(eq(reports.reporterId, userId));
  await d.delete(workspaceJoinRequests).where(eq(workspaceJoinRequests.requesterId, userId));
  await d.delete(workspaceMembers).where(eq(workspaceMembers.userId, userId));

  await d.delete(recipeKeyEnvelopes).where(sql`${recipeKeyEnvelopes.recipeId} in (${ownedRecipes})`);
  await d.delete(recipeMedia).where(sql`${recipeMedia.recipeId} in (${ownedRecipes})`);
  await d.delete(recipeVersions).where(sql`${recipeVersions.recipeId} in (${ownedRecipes})`);
  await d.delete(recipeSteps).where(sql`${recipeSteps.recipeId} in (${ownedRecipes})`);
  await d.delete(recipeIngredients).where(sql`${recipeIngredients.recipeId} in (${ownedRecipes})`);
  await d.delete(collectionRecipes).where(
    sql`${collectionRecipes.collectionId} in (select id from collections where owner_id = ${userId}::uuid)`,
  );
  await d.delete(collections).where(eq(collections.ownerId, userId));
  await d.delete(recipes).where(eq(recipes.ownerId, userId));

  await d.delete(importJobs).where(sql`${importJobs.importId} in (select id from imports where owner_id = ${userId}::uuid)`);
  await d.delete(imports).where(eq(imports.ownerId, userId));
  await d.delete(voiceNotes).where(eq(voiceNotes.ownerId, userId));
  await d.delete(aiProposals).where(sql`${aiProposals.chatId} in (select id from ai_chats where owner_id = ${userId}::uuid)`);
  await d.delete(aiChatMessages).where(sql`${aiChatMessages.chatId} in (select id from ai_chats where owner_id = ${userId}::uuid)`);
  await d.delete(aiChats).where(eq(aiChats.ownerId, userId));

  await d.delete(sessionEvents).where(sql`${sessionEvents.sessionId} in (select id from partner_sessions where owner_id = ${userId}::uuid)`);
  await d.delete(sessionTimers).where(sql`${sessionTimers.sessionId} in (select id from partner_sessions where owner_id = ${userId}::uuid)`);
  await d.delete(sessionTasks).where(sql`${sessionTasks.sessionId} in (select id from partner_sessions where owner_id = ${userId}::uuid)`);
  await d.delete(partnerSessions).where(eq(partnerSessions.ownerId, userId));
  await d.delete(agentRuns).where(eq(agentRuns.ownerId, userId));
  await d.delete(shoppingCartItems).where(sql`${shoppingCartItems.cartId} in (select id from shopping_carts where owner_id = ${userId}::uuid)`);
  await d.delete(shoppingCarts).where(eq(shoppingCarts.ownerId, userId));

  await d.delete(pantryTransactions).where(sql`${pantryTransactions.pantryItemId} in (select id from pantry_items where owner_id = ${userId}::uuid)`);
  await d.delete(pantryItems).where(eq(pantryItems.ownerId, userId));
  await d.delete(calendarReminders).where(sql`${calendarReminders.entryId} in (select id from calendar_entries where owner_id = ${userId}::uuid)`);
  await d.delete(calendarEntries).where(eq(calendarEntries.ownerId, userId));
  await d.delete(shareLinks).where(eq(shareLinks.createdBy, userId));
  await d.delete(memories).where(eq(memories.ownerId, userId));
  await d.delete(inboxItems).where(eq(inboxItems.userId, userId));

  await d.delete(userPublicKeys).where(eq(userPublicKeys.userId, userId));
  await d.delete(userKeyBackups).where(eq(userKeyBackups.userId, userId));
  await d.delete(subscriptions).where(eq(subscriptions.userId, userId));
  await d.delete(usageCounters).where(eq(usageCounters.userId, userId));
  await d.delete(addonPurchases).where(eq(addonPurchases.userId, userId));
  await d.delete(devices).where(eq(devices.userId, userId));
  await d.delete(autobuySettings).where(eq(autobuySettings.userId, userId));
  await d.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId));
  await d.delete(userSettings).where(eq(userSettings.userId, userId));

  await d.delete(profiles).where(eq(profiles.id, userId));

}
