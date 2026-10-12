// MCP pantry tools — proxies + descriptions.
import { pantryCheckSchema, pantryAddSchema, pantryConsumeSchema, pantryGetExpiringSchema } from '@choply/ai';

export { pantryCheckSchema, pantryAddSchema, pantryConsumeSchema, pantryGetExpiringSchema };
export const PANTRY_TOOL_DOCS = {
  'pantry.check': 'Check whether the user has the given ingredients (with quantity + expiry aware).',
  'pantry.add': 'Add an item to pantry inventory (manual, voice, or receipt-parsed).',
  'pantry.consume': 'Consume (decrement) pantry items after a cook. Audited via pantry_transactions.',
  'pantry.getExpiring': 'List pantry items expiring within N days (default 7).',
} as const;
