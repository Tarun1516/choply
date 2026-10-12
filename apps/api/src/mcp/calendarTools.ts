// MCP calendar tools — proxies + descriptions.
import { calendarBookSchema, calendarCheckInventorySchema } from '@choply/ai';

export { calendarBookSchema, calendarCheckInventorySchema };
export const CALENDAR_TOOL_DOCS = {
  'calendar.book': 'Book a recipe onto a meal slot. Triggers inventory flag check (F5.3).',
  'calendar.check_inventory': 'Recheck a calendar entry against pantry (quantity + quality + expiry).',
} as const;
