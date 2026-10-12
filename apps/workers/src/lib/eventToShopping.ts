// Event Planning → Shopping Agent handoff (FR-4.7, plain-requirement #4).
// When the Event Planning agent produces a `shoppingSummary` (a list of
// ingredient lines needed for the menu), this helper creates a draft
// shopping cart so the user can review + check out from one place. The cart
// stays in 'draft' state — checkout is never auto-triggered.
import { shoppingCarts, shoppingCartItems } from '@choply/db';
import type { DbClient } from '@choply/db';

export interface HandoffInput {
  ownerId: string;
  workspaceId: string | null;
  runId: string;
  summary: string[];
}

export interface HandoffOutput {
  cartId: string;
  itemCount: number;
}

/** Parse one summary line. We accept forms like:
 *    "2 kg onions"
 *    "500g paneer"
 *    "1 dozen eggs"
 *    "olive oil 200 ml"
 *  Returns null when the line has no recognizable quantity. */
function parseLine(line: string): { name: string; quantity: number; unit: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  // Match: <number>[.<number>] [unit] <name>
  const m = trimmed.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?\s+(.+)$/);
  if (!m) {
    // No leading quantity — just a name, default 1 unit.
    return { name: trimmed.slice(0, 200), quantity: 1, unit: 'pc' };
  }
  const qty = Number(m[1]);
  const unit = (m[2] ?? 'pc').toLowerCase();
  const name = (m[3] ?? '').trim().slice(0, 200);
  if (!name) return null;
  return { quantity: qty, unit, name };
}

export async function handoffEventToShopping(db: DbClient, input: HandoffInput): Promise<HANDSHAKE> {
  const items = input.summary.map(parseLine).filter((x): x is { name: string; quantity: number; unit: string } => x !== null);
  if (items.length === 0) return null;

  const [cart] = await db
    .insert(shoppingCarts)
    .values({
      ownerId: input.ownerId,
      workspaceId: input.workspaceId,
      title: 'Event Planning auto-draft',
      source: 'event_planning_handoff',
      sourceRunId: input.runId,
      state: 'draft',
    } as never)
    .returning({ id: shoppingCarts.id });

  await db.insert(shoppingCartItems).values(
    items.map((it) => ({
      cartId: cart!.id,
      name: it.name,
      quantity: it.quantity as never,
      unit: it.unit,
    } as never)),
  );

  return { cartId: cart!.id, itemCount: items.length };
}

// Type-only export to keep the import site clean.
type HANDSHAKE = HandoffOutput | null;
