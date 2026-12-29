// Reading what a routine needs, and applying or reversing an approved card.
// The deciding lives in @choply/shared; nothing here chooses what to suggest.
// Every query is scoped by user id so it is safe for the job runner, which is
// not restricted by row level security.
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { DbClient } from './client';
import * as s from './schema';

export interface StoredCardInput {
  kind: string;
  title: string;
  summary: string;
  lines: unknown[];
  actions: unknown[];
  options?: Array<{ label: string; actions: unknown[] }>;
  message?: string;
  dedupeKey: string;
}

type ShoppingNeed = { name: string; quantity: number; unit: string };
type Action =
  | { type: 'calendar.add'; recipeId: string; date: string; slot: string; servings: number }
  | { type: 'calendar.move'; entryId: string; title: string; from: string; to: string }
  | { type: 'shopping.add' | 'order.draft'; items: ShoppingNeed[] }
  | { type: 'pantry.set'; pantryItemId: string; name: string; quantity: number; from: number; unit: string }
  | { type: 'pantry.add'; name: string; quantity: number; unit: string; priceMinor?: number; expiryDate?: string }
  | { type: 'budget.add'; amountMinor: number; label: string }
  | { type: 'folder.add'; collectionId: string; recipeId: string }
  | { type: 'task.create'; title: string; kind: string; date: string; assigneeId?: string }
  | { type: 'cook.log'; recipeId: string; date: string; servings: number; rating?: number }
  | { type: 'note.add'; recipeId: string; text: string }
  | { type: 'recipe.version'; recipeId: string; summary: string }
  | { type: 'recipe.merge'; keepId: string; dropId: string; title: string };
type Undo =
  | { type: 'calendar'; id: string }
  | { type: 'move'; id: string; from: string; to: string }
  | { type: 'shopping'; cartId: string; itemIds: string[]; createdCart: boolean }
  | { type: 'pantry'; id: string; from: number; to: number }
  | { type: 'stocked'; id: string; quantity: number }
  | { type: 'spend'; id: string }
  | { type: 'folder'; collectionId: string; recipeId: string }
  | { type: 'task'; id: string }
  | { type: 'cook'; recipeId: string; lastCookedAt: string | null }
  | { type: 'memory'; id: string }
  | { type: 'version'; recipeId: string; version: number; previous: number }
  | { type: 'merge'; dropId: string; entryIds: string[]; keepId: string };

export interface Outcome { applied: number; verified: boolean; skipped: string[] }

const WASTE = ['expired_discard', 'wasted', 'waste', 'spoiled', 'damaged'];
const day = (d: Date) => d.toISOString().slice(0, 10);

export async function loadAutomationContext(
  db: DbClient,
  opts: { userId: string; workspaceId?: string | null; today: string },
) {
  const { userId, today } = opts;
  const ws = opts.workspaceId ?? null;
  const scope = <T extends { ownerId: any; workspaceId: any }>(t: T) => (ws ? eq(t.workspaceId, ws) : eq(t.ownerId, userId));
  const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000);
  const weekAgo = daysAgo(7);
  const monthStart = new Date(`${today.slice(0, 8)}01T00:00:00Z`);

  const recipeRows = (await db.select().from(s.recipes)
    .where(and(scope(s.recipes), isNull(s.recipes.deletedAt)))
    .orderBy(desc(s.recipes.createdAt))
    .limit(300))
    // Vault recipes are ciphertext to the server; it cannot reason about them.
    .filter((r) => !r.vaultEncrypted && r.title);
  const ids = recipeRows.map((r) => r.id);
  const lines = ids.length ? await db.select().from(s.recipeIngredients).where(inArray(s.recipeIngredients.recipeId, ids)).orderBy(s.recipeIngredients.lineOrder) : [];
  const steps = ids.length ? await db.select().from(s.recipeSteps).where(inArray(s.recipeSteps.recipeId, ids)).orderBy(s.recipeSteps.stepOrder) : [];

  const pantryRows = await db.select({ item: s.pantryItems, key: s.ingredients.canonicalKey })
    .from(s.pantryItems)
    .leftJoin(s.ingredients, eq(s.ingredients.id, s.pantryItems.ingredientId))
    .where(and(scope(s.pantryItems), isNull(s.pantryItems.deletedAt)));

  const meals = await db.select().from(s.calendarEntries)
    .where(and(scope(s.calendarEntries), isNull(s.calendarEntries.deletedAt)))
    .orderBy(s.calendarEntries.date)
    .limit(500);

  const diets = await db.select().from(s.dietaryProfiles)
    .where(and(eq(s.dietaryProfiles.userId, userId), eq(s.dietaryProfiles.active, true)));

  const folders = await db.select().from(s.collections).where(and(scope(s.collections), isNull(s.collections.deletedAt)));
  const links = folders.length ? await db.select().from(s.collectionRecipes).where(inArray(s.collectionRecipes.collectionId, folders.map((f) => f.id))) : [];

  const wasted = await db.select({ tx: s.pantryTransactions, item: s.pantryItems })
    .from(s.pantryTransactions)
    .innerJoin(s.pantryItems, eq(s.pantryItems.id, s.pantryTransactions.pantryItemId))
    .where(and(scope(s.pantryItems), gte(s.pantryTransactions.createdAt, weekAgo), inArray(s.pantryTransactions.reason, WASTE)));

  const [spend] = await db.select({ total: sql<string>`coalesce(sum(${s.budgetEntries.amountMinor}), 0)` })
    .from(s.budgetEntries)
    .where(and(scope(s.budgetEntries), gte(s.budgetEntries.spentAt, weekAgo)));

  const used = await db.select({ tx: s.pantryTransactions, item: s.pantryItems, key: s.ingredients.canonicalKey })
    .from(s.pantryTransactions)
    .innerJoin(s.pantryItems, eq(s.pantryItems.id, s.pantryTransactions.pantryItemId))
    .leftJoin(s.ingredients, eq(s.ingredients.id, s.pantryItems.ingredientId))
    .where(and(scope(s.pantryItems), gte(s.pantryTransactions.createdAt, daysAgo(30)), eq(s.pantryTransactions.reason, 'cooked')));

  const [month] = await db.select({ total: sql<string>`coalesce(sum(${s.budgetEntries.amountMinor}), 0)` })
    .from(s.budgetEntries)
    .where(and(scope(s.budgetEntries), gte(s.budgetEntries.spentAt, monthStart)));

  const [cart] = await db.select({ id: s.shoppingCarts.id }).from(s.shoppingCarts)
    .where(and(scope(s.shoppingCarts), eq(s.shoppingCarts.state, 'draft')))
    .orderBy(desc(s.shoppingCarts.createdAt))
    .limit(1);
  const cartItems = cart ? await db.select({ name: s.shoppingCartItems.name }).from(s.shoppingCartItems).where(eq(s.shoppingCartItems.cartId, cart.id)) : [];

  const remembered = await db.select().from(s.memories)
    .where(and(eq(s.memories.ownerId, userId), inArray(s.memories.kind, ['cook_history', 'cook_event', 'preference', 'session_summary'])))
    .orderBy(desc(s.memories.occurredAt))
    .limit(200);

  const facts = await db.select({ key: s.ingredients.canonicalKey, per100g: s.ingredients.nutritionPer100g })
    .from(s.ingredients);

  const members = ws
    ? await db.select({ id: s.workspaceMembers.userId, name: s.profiles.displayName })
      .from(s.workspaceMembers)
      .innerJoin(s.profiles, eq(s.profiles.id, s.workspaceMembers.userId))
      .where(eq(s.workspaceMembers.workspaceId, ws))
    : [];
  const tasks = ws
    ? await db.select().from(s.teamTasks).where(and(eq(s.teamTasks.workspaceId, ws), gte(s.teamTasks.createdAt, daysAgo(7))))
    : [];

  const nameOf = (item: { customName: string | null }, key: string | null) => item.customName ?? key?.replace(/_/g, ' ') ?? '';

  return {
    today,
    recipes: recipeRows.map((r) => ({
      id: r.id,
      title: r.title!,
      servings: r.servings == null ? null : Number(r.servings),
      cuisine: r.cuisine,
      course: r.course,
      tags: r.tags ?? [],
      dietTags: r.dietTags ?? [],
      createdAt: r.createdAt.toISOString(),
      minutes: (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0) || null,
      lastCookedAt: r.lastCookedAt?.toISOString() ?? null,
      ingredients: lines.filter((l) => l.recipeId === r.id && l.name)
        .map((l) => ({ name: l.name!, quantity: l.quantity == null ? null : Number(l.quantity), unit: l.unit, optional: l.optional })),
      steps: steps.filter((x) => x.recipeId === r.id).map((x) => ({ text: x.text, timerSeconds: x.timerSeconds })),
    })),
    pantry: pantryRows
      .filter(({ item }) => item.status !== 'run_out' && item.status !== 'expired')
      .map(({ item, key }) => ({
        id: item.id,
        name: nameOf(item, key),
        quantity: Number(item.quantity),
        priceMinor: item.purchasePriceMinor,
        unit: item.unit,
        expiryDate: item.expiryDate,
        lowThreshold: item.lowThreshold == null ? null : Number(item.lowThreshold),
      }))
      .filter((p) => p.name),
    meals: meals.map((m) => ({
      id: m.id,
      recipeId: m.recipeId,
      date: m.date,
      slot: m.slot,
      servings: Number(m.servings),
      cooked: m.cooked,
      recurrenceRule: m.recurrenceRule,
    })),
    dietary: diets
      .filter((d) => d.allergens.length || d.conditions.length)
      .map((d) => ({ member: d.memberName, allergens: d.allergens, conditions: d.conditions, severity: d.severity })),
    consumption: used.map(({ tx, item, key }) => ({
      name: nameOf(item, key),
      quantity: Math.abs(Number(tx.delta)),
      unit: item.unit,
      date: day(tx.createdAt),
      expiryDate: item.expiryDate,
      priceMinor: item.purchasePriceMinor,
      remaining: Number(item.quantity),
    })).filter((x) => x.name && x.quantity > 0),
    cart: cartItems.map((i) => i.name),
    cooks: remembered.flatMap((m) => {
      const data = (m.structured ?? {}) as { recipeId?: string; servings?: number; rating?: number; note?: string };
      if (!data.recipeId) return [];
      return [{ recipeId: data.recipeId, date: day(m.occurredAt), servings: data.servings ?? null, rating: data.rating ?? null, note: data.note ?? null }];
    }),
    prices: Object.fromEntries(pantryRows.flatMap(({ item, key }) => {
      const quantity = Number(item.quantity);
      return item.purchasePriceMinor && quantity > 0 && nameOf(item, key)
        ? [[nameOf(item, key), { minorPerUnit: item.purchasePriceMinor / quantity, unit: item.unit }]]
        : [];
    })),
    nutrition: Object.fromEntries(facts.flatMap((f) => {
      const n = f.per100g as { kcal?: number; protein?: number } | null;
      return n?.kcal != null && n.protein != null ? [[f.key.replace(/_/g, ' '), { kcal: n.kcal, protein: n.protein }]] : [];
    })),
    spendMonthMinor: Number(month?.total ?? 0),
    members: members.map((m) => ({ id: m.id, name: m.name ?? 'Teammate' })),
    tasks: tasks.map((t) => ({ title: t.title, status: t.status, date: day(t.dueAt ?? t.createdAt) })),
    collections: folders.map((f) => ({ id: f.id, name: f.name, recipeIds: links.filter((l) => l.collectionId === f.id).map((l) => l.recipeId) })),
    waste: wasted.map(({ tx, item }) => ({ name: item.customName ?? 'item', quantity: Math.abs(Number(tx.delta)), unit: item.unit, date: day(tx.createdAt) })),
    spendMinor: Number(spend?.total ?? 0),
  };
}

/**
 * Save a card once per situation. `reopen` is for a cook asking again by hand:
 * a dismissed or undone card comes back instead of being silently swallowed.
 */
export async function saveCard(db: DbClient, userId: string, card: StoredCardInput, opts: { workspaceId?: string | null; reopen?: boolean } = {}) {
  const values = {
    userId,
    workspaceId: opts.workspaceId ?? null,
    kind: card.kind,
    title: card.title,
    summary: card.summary,
    lines: card.lines,
    actions: card.actions,
    options: card.options && card.options.length > 1 ? card.options : null,
    message: card.message ?? null,
    dedupeKey: card.dedupeKey,
  };
  const [row] = await db.insert(s.automationCards).values(values).onConflictDoNothing().returning();
  if (row) return { card: row, created: true };
  const [existing] = await db.select().from(s.automationCards)
    .where(and(eq(s.automationCards.userId, userId), eq(s.automationCards.dedupeKey, card.dedupeKey)));
  if (!existing) return { card: null, created: false };
  // An approved card is left alone: its undo record must survive.
  if (opts.reopen && existing.status !== 'approved') {
    const [fresh] = await db.update(s.automationCards)
      .set({ ...values, status: 'pending', undo: null, outcome: null, decidedBy: null, decidedAt: null, createdAt: new Date() })
      .where(eq(s.automationCards.id, existing.id))
      .returning();
    return { card: fresh!, created: true };
  }
  return { card: existing, created: false };
}

/** Move a card between states exactly once; null if it was not in `from`. */
async function claim(db: DbClient, userId: string, cardId: string, from: string, to: string, by: 'user' | 'auto' = 'user') {
  const [row] = await db.update(s.automationCards)
    .set({ status: to, decidedAt: new Date(), decidedBy: by })
    .where(and(eq(s.automationCards.id, cardId), eq(s.automationCards.userId, userId), eq(s.automationCards.status, from)))
    .returning();
  return row ?? null;
}

export function dismissCard(db: DbClient, userId: string, cardId: string) {
  return claim(db, userId, cardId, 'pending', 'dismissed');
}

export interface ApproveOptions {
  /** Which alternative was picked, for a card that offers several. */
  option?: number;
  by?: 'user' | 'auto';
  /** Memory categories the cook has switched off. */
  withoutMemory?: string[];
}

/** Team actions are written to the workspace audit log: who, what, which tools. */
async function audit(db: DbClient, card: { id: string; kind: string; workspaceId: string | null }, userId: string, action: string, tools: string[]) {
  if (!card.workspaceId) return;
  await db.insert(s.workspaceAuditLog).values({ workspaceId: card.workspaceId, actorId: userId, action, target: { cardId: card.id, kind: card.kind, tools } });
}

export async function approveCard(db: DbClient, userId: string, cardId: string, how: ApproveOptions = {}) {
  const [before] = await db.select().from(s.automationCards)
    .where(and(eq(s.automationCards.id, cardId), eq(s.automationCards.userId, userId)));
  if (!before) return null;
  const options = before.options as Array<{ actions: unknown[] }> | null;
  if (how.option != null && !options?.[how.option]) return null;
  const card = await claim(db, userId, cardId, 'pending', 'approved', how.by ?? 'user');
  if (!card) return null;
  const actions = (how.option != null ? options![how.option]!.actions : card.actions) as Action[];
  const ws = card.workspaceId;
  const mine = (row: { ownerId: string | null; workspaceId: string | null }) => row.ownerId === userId || (!!ws && row.workspaceId === ws);
  const owner = { ownerId: ws ? null : userId, workspaceId: ws };
  const undo: Undo[] = [];
  const skipped: string[] = [];
  const blocked = new Set(how.withoutMemory ?? []);

  const recipeOf = async (id: string) => {
    const [r] = await db.select().from(s.recipes).where(eq(s.recipes.id, id));
    return r && !r.deletedAt && mine(r) ? r : null;
  };
  const remember = async (kind: 'cook_history' | 'preference', content: string, structured: Record<string, unknown>) => {
    if (blocked.has(kind)) { skipped.push('Memory is switched off for this in Privacy, so it was not remembered.'); return; }
    const [row] = await db.insert(s.memories).values({ ownerId: userId, kind, content, structured, occurredAt: new Date() }).returning({ id: s.memories.id });
    undo.push({ type: 'memory', id: row!.id });
  };
  /** A new version of a recipe the cook owns. Row level security allows no one else. */
  const addVersion = async (recipe: typeof s.recipes.$inferSelect, body: unknown, summary: string) => {
    if (recipe.ownerId !== userId) return false;
    const [latest] = await db.select({ v: sql<number>`coalesce(max(${s.recipeVersions.version}), 0)` }).from(s.recipeVersions).where(eq(s.recipeVersions.recipeId, recipe.id));
    const version = Math.max(Number(latest?.v ?? 0), recipe.currentVersion) + 1;
    await db.insert(s.recipeVersions).values({ recipeId: recipe.id, version, body: body as Record<string, unknown>, diffSummary: summary.slice(0, 500), createdBy: userId });
    await db.update(s.recipes).set({ currentVersion: version }).where(eq(s.recipes.id, recipe.id));
    undo.push({ type: 'version', recipeId: recipe.id, version, previous: recipe.currentVersion });
    return true;
  };

  for (const action of actions) {
    switch (action.type) {
      case 'calendar.add': {
        if (!(await recipeOf(action.recipeId))) { skipped.push('A recipe is no longer available.'); break; }
        const [row] = await db.insert(s.calendarEntries)
          .values({ ownerId: userId, workspaceId: ws, recipeId: action.recipeId, date: action.date, slot: action.slot, servings: String(action.servings) })
          .returning({ id: s.calendarEntries.id });
        undo.push({ type: 'calendar', id: row!.id });
        break;
      }
      case 'calendar.move': {
        if (!(await moveEntry(db, action.entryId, action.from, action.to, ws ? eq(s.calendarEntries.workspaceId, ws) : eq(s.calendarEntries.ownerId, userId)))) {
          skipped.push(`${action.title} was changed since this card was made, so it was left where it is.`);
          break;
        }
        undo.push({ type: 'move', id: action.entryId, from: action.from, to: action.to });
        break;
      }
      case 'shopping.add':
      case 'order.draft': {
        let [cart] = await db.select().from(s.shoppingCarts)
          .where(and(ws ? eq(s.shoppingCarts.workspaceId, ws) : eq(s.shoppingCarts.ownerId, userId), eq(s.shoppingCarts.state, 'draft')))
          .orderBy(desc(s.shoppingCarts.createdAt))
          .limit(1);
        const createdCart = !cart;
        if (!cart) [cart] = await db.insert(s.shoppingCarts).values({ ...owner, state: 'draft' }).returning();
        const items = await db.insert(s.shoppingCartItems)
          .values(action.items.map((i) => ({ cartId: cart!.id, name: i.name, quantity: String(i.quantity), unit: i.unit })))
          .returning({ id: s.shoppingCartItems.id });
        undo.push({ type: 'shopping', cartId: cart!.id, itemIds: items.map((i) => i.id), createdCart });
        break;
      }
      case 'pantry.set': {
        // Only if the shelf still says what the card was built on.
        const [row] = await db.update(s.pantryItems)
          .set({ quantity: String(action.quantity), status: action.quantity <= 0 ? 'run_out' : 'in_stock', updatedAt: new Date() })
          .where(and(eq(s.pantryItems.id, action.pantryItemId), sql`${s.pantryItems.quantity} = ${String(action.from)}::numeric`,
            ws ? eq(s.pantryItems.workspaceId, ws) : eq(s.pantryItems.ownerId, userId)))
          .returning({ id: s.pantryItems.id });
        if (!row) { skipped.push(`${action.name} changed since this card was made, so it was left as it is.`); break; }
        await db.insert(s.pantryTransactions).values({ pantryItemId: row.id, delta: String(action.quantity - action.from), reason: 'cooked', refId: card.id, actorId: userId });
        undo.push({ type: 'pantry', id: row.id, from: action.from, to: action.quantity });
        break;
      }
      case 'pantry.add': {
        const [row] = await db.insert(s.pantryItems)
          .values({
            ...owner, customName: action.name, quantity: String(action.quantity), unit: action.unit,
            expiryDate: action.expiryDate ?? null, purchasePriceMinor: action.priceMinor ?? null, addedVia: 'receipt',
          })
          .returning({ id: s.pantryItems.id });
        await db.insert(s.pantryTransactions).values({ pantryItemId: row!.id, delta: String(action.quantity), reason: 'restock', refId: card.id, actorId: userId });
        undo.push({ type: 'stocked', id: row!.id, quantity: action.quantity });
        break;
      }
      case 'budget.add': {
        const [row] = await db.insert(s.budgetEntries)
          .values({ ownerId: userId, workspaceId: ws, sourceType: 'receipt', amountMinor: action.amountMinor, label: action.label })
          .returning({ id: s.budgetEntries.id });
        undo.push({ type: 'spend', id: row!.id });
        break;
      }
      case 'folder.add': {
        const [added] = await db.insert(s.collectionRecipes).values({ collectionId: action.collectionId, recipeId: action.recipeId }).onConflictDoNothing().returning();
        if (added) undo.push({ type: 'folder', collectionId: action.collectionId, recipeId: action.recipeId });
        break;
      }
      case 'task.create': {
        if (!ws) { skipped.push('Tasks need a team workspace.'); break; }
        const [row] = await db.insert(s.teamTasks)
          .values({ workspaceId: ws, createdBy: userId, assignedTo: action.assigneeId ?? null, title: action.title, kind: action.kind, dueAt: new Date(`${action.date}T23:59:00Z`) })
          .returning({ id: s.teamTasks.id });
        undo.push({ type: 'task', id: row!.id });
        break;
      }
      case 'cook.log': {
        const recipe = await recipeOf(action.recipeId);
        if (!recipe) { skipped.push('A recipe is no longer available.'); break; }
        // A live session counts its own cook, so one dish counts once in half a day.
        const counted = recipe.lastCookedAt && Date.now() - recipe.lastCookedAt.getTime() < 12 * 3600_000;
        const [bumped] = counted ? [] : await db.update(s.recipes)
          .set({ cookedCount: sql`${s.recipes.cookedCount} + 1`, lastCookedAt: new Date() })
          .where(eq(s.recipes.id, recipe.id))
          .returning({ id: s.recipes.id });
        if (bumped) undo.push({ type: 'cook', recipeId: recipe.id, lastCookedAt: recipe.lastCookedAt?.toISOString() ?? null });
        await remember('cook_history', `Cooked ${recipe.title ?? 'a recipe'}${action.rating ? `, rated ${action.rating}/5` : ''}`,
          { recipeId: recipe.id, servings: action.servings, rating: action.rating ?? null, source: 'debrief' });
        break;
      }
      case 'note.add': {
        const recipe = await recipeOf(action.recipeId);
        if (!recipe) { skipped.push('A recipe is no longer available.'); break; }
        await remember('preference', `For ${recipe.title ?? 'a recipe'}: ${action.text}`, { recipeId: recipe.id, note: action.text, source: 'debrief' });
        break;
      }
      case 'recipe.version': {
        const recipe = await recipeOf(action.recipeId);
        if (!recipe || recipe.vaultEncrypted || !(await addVersion(recipe, { ...(recipe.body as object | null), note: action.summary }, action.summary))) {
          skipped.push('Only the recipe’s owner can save a version of it.');
        }
        break;
      }
      case 'recipe.merge': {
        const keep = await recipeOf(action.keepId);
        const drop = await recipeOf(action.dropId);
        if (!keep || !drop || keep.vaultEncrypted || drop.vaultEncrypted || !(await addVersion(keep, drop.body, `Variation: ${action.title}`))) {
          skipped.push('These two recipes can no longer be combined.');
          break;
        }
        const moved = await db.update(s.calendarEntries).set({ recipeId: keep.id }).where(eq(s.calendarEntries.recipeId, drop.id)).returning({ id: s.calendarEntries.id });
        await db.update(s.recipes).set({ deletedAt: new Date() }).where(eq(s.recipes.id, drop.id));
        undo.push({ type: 'merge', dropId: drop.id, keepId: keep.id, entryIds: moved.map((m) => m.id) });
        break;
      }
    }
  }

  // Read back what was written before saying it is done.
  let verified = true;
  for (const step of undo) if (!(await verify(db, step))) verified = false;
  const outcome: Outcome = { applied: undo.length, verified, skipped };
  const [saved] = await db.update(s.automationCards).set({ undo, actions, outcome }).where(eq(s.automationCards.id, card.id)).returning();
  await audit(db, card, userId, how.by === 'auto' ? 'agent.auto_apply' : 'agent.apply', actions.map((a) => a.type));
  return { card: saved!, skipped, outcome };
}

/** Move a meal and its pending reminders by the same number of days. */
async function moveEntry(db: DbClient, id: string, from: string, to: string, scope?: SQL): Promise<boolean> {
  const [row] = await db.update(s.calendarEntries)
    .set({ date: to })
    .where(and(eq(s.calendarEntries.id, id), eq(s.calendarEntries.date, from), isNull(s.calendarEntries.deletedAt), scope))
    .returning({ id: s.calendarEntries.id });
  if (!row) return false;
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  await db.update(s.calendarReminders)
    .set({ firesAt: sql`${s.calendarReminders.firesAt} + make_interval(days => ${days}::int)` })
    .where(and(eq(s.calendarReminders.entryId, id), eq(s.calendarReminders.state, 'scheduled')));
  return true;
}

async function verify(db: DbClient, step: Undo): Promise<boolean> {
  const one = async (rows: Promise<unknown[]>) => (await rows).length > 0;
  switch (step.type) {
    case 'calendar': return one(db.select().from(s.calendarEntries).where(eq(s.calendarEntries.id, step.id)));
    case 'move': return one(db.select().from(s.calendarEntries).where(and(eq(s.calendarEntries.id, step.id), eq(s.calendarEntries.date, step.to))));
    case 'shopping': {
      const rows = await db.select().from(s.shoppingCartItems).where(inArray(s.shoppingCartItems.id, step.itemIds));
      return rows.length === step.itemIds.length;
    }
    case 'pantry': return one(db.select().from(s.pantryItems).where(and(eq(s.pantryItems.id, step.id), sql`${s.pantryItems.quantity} = ${String(step.to)}::numeric`)));
    case 'stocked': return one(db.select().from(s.pantryItems).where(eq(s.pantryItems.id, step.id)));
    case 'spend': return one(db.select().from(s.budgetEntries).where(eq(s.budgetEntries.id, step.id)));
    case 'folder': return one(db.select().from(s.collectionRecipes).where(and(eq(s.collectionRecipes.collectionId, step.collectionId), eq(s.collectionRecipes.recipeId, step.recipeId))));
    case 'task': return one(db.select().from(s.teamTasks).where(eq(s.teamTasks.id, step.id)));
    case 'cook': return one(db.select().from(s.recipes).where(eq(s.recipes.id, step.recipeId)));
    case 'memory': return one(db.select().from(s.memories).where(eq(s.memories.id, step.id)));
    case 'version': return one(db.select().from(s.recipeVersions).where(and(eq(s.recipeVersions.recipeId, step.recipeId), eq(s.recipeVersions.version, step.version))));
    case 'merge': return one(db.select().from(s.recipes).where(and(eq(s.recipes.id, step.dropId), isNotNull(s.recipes.deletedAt))));
  }
}

export async function undoCard(db: DbClient, userId: string, cardId: string) {
  const card = await claim(db, userId, cardId, 'approved', 'undone');
  if (!card) return null;
  const skipped: string[] = [];
  const restoreVersion = async (recipeId: string, version: number, previous: number) => {
    await db.update(s.recipes).set({ currentVersion: previous }).where(and(eq(s.recipes.id, recipeId), eq(s.recipes.currentVersion, version)));
    await db.delete(s.recipeVersions).where(and(eq(s.recipeVersions.recipeId, recipeId), eq(s.recipeVersions.version, version)));
  };
  for (const step of [...((card.undo as Undo[] | null) ?? [])].reverse()) {
    // Row level security drops a forbidden write silently, so each step counts
    // what it changed and says so when that is nothing.
    switch (step.type) {
      case 'calendar': {
        const rows = await db.update(s.calendarEntries).set({ deletedAt: new Date() }).where(eq(s.calendarEntries.id, step.id)).returning({ id: s.calendarEntries.id });
        if (!rows.length) skipped.push('A calendar entry could not be removed.');
        break;
      }
      case 'move': {
        if (!(await moveEntry(db, step.id, step.to, step.from))) skipped.push('A meal was moved again since, so it was left.');
        break;
      }
      case 'shopping': {
        const gone = await db.delete(s.shoppingCartItems).where(inArray(s.shoppingCartItems.id, step.itemIds)).returning({ id: s.shoppingCartItems.id });
        if (gone.length < step.itemIds.length) skipped.push('Some shopping items were already gone.');
        if (step.createdCart) {
          const left = await db.select({ id: s.shoppingCartItems.id }).from(s.shoppingCartItems).where(eq(s.shoppingCartItems.cartId, step.cartId)).limit(1);
          if (left.length === 0) await db.delete(s.shoppingCarts).where(eq(s.shoppingCarts.id, step.cartId));
        }
        break;
      }
      case 'pantry': {
        const [row] = await db.update(s.pantryItems)
          .set({ quantity: String(step.from), status: step.from <= 0 ? 'run_out' : 'in_stock', updatedAt: new Date() })
          .where(and(eq(s.pantryItems.id, step.id), sql`${s.pantryItems.quantity} = ${String(step.to)}::numeric`))
          .returning({ id: s.pantryItems.id });
        if (!row) { skipped.push('One stock amount was changed after approval, so it was kept.'); break; }
        await db.insert(s.pantryTransactions).values({ pantryItemId: row.id, delta: String(step.from - step.to), reason: 'manual_adjust', refId: card.id, actorId: userId });
        break;
      }
      case 'stocked': {
        const rows = await db.update(s.pantryItems).set({ deletedAt: new Date() })
          .where(and(eq(s.pantryItems.id, step.id), sql`${s.pantryItems.quantity} = ${String(step.quantity)}::numeric`))
          .returning({ id: s.pantryItems.id });
        if (!rows.length) skipped.push('An added item was already used, so it was kept.');
        break;
      }
      case 'spend': {
        const rows = await db.delete(s.budgetEntries).where(eq(s.budgetEntries.id, step.id)).returning({ id: s.budgetEntries.id });
        if (!rows.length) skipped.push('A spending record could not be removed.');
        break;
      }
      case 'folder': {
        const rows = await db.delete(s.collectionRecipes).where(and(eq(s.collectionRecipes.collectionId, step.collectionId), eq(s.collectionRecipes.recipeId, step.recipeId))).returning();
        if (!rows.length) skipped.push('The recipe was already out of that folder.');
        break;
      }
      case 'task': {
        // Cancelled, not deleted: deleting needs a manager's permission.
        const rows = await db.update(s.teamTasks).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(s.teamTasks.id, step.id)).returning({ id: s.teamTasks.id });
        if (!rows.length) skipped.push('A team task could not be cancelled.');
        break;
      }
      case 'cook': {
        await db.update(s.recipes)
          .set({ cookedCount: sql`greatest(${s.recipes.cookedCount} - 1, 0)`, lastCookedAt: step.lastCookedAt ? new Date(step.lastCookedAt) : null })
          .where(eq(s.recipes.id, step.recipeId));
        break;
      }
      case 'memory': {
        await db.delete(s.memories).where(and(eq(s.memories.id, step.id), eq(s.memories.ownerId, userId)));
        break;
      }
      case 'version': {
        await restoreVersion(step.recipeId, step.version, step.previous);
        break;
      }
      case 'merge': {
        const rows = await db.update(s.recipes).set({ deletedAt: null }).where(eq(s.recipes.id, step.dropId)).returning({ id: s.recipes.id });
        if (!rows.length) skipped.push('The second recipe could not be restored.');
        else if (step.entryIds.length) await db.update(s.calendarEntries).set({ recipeId: step.dropId }).where(inArray(s.calendarEntries.id, step.entryIds));
        break;
      }
    }
  }
  await audit(db, card, userId, 'agent.undo', (card.actions as Action[]).map((a) => a.type));
  return { card, skipped };
}
