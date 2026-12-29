// What a person reads on the agent run screen: words instead of tool ids and
// headed lines instead of raw JSON.

const HIDDEN = new Set(['usage', 'awaiting', 'cartId', 'shoppingCartId', 'paymentMethodId', 'toolCallsUsed', 'capsHit']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const isFinished = (status: string) => status === 'completed' || status === 'failed' || status === 'cancelled';

const skip = (key: string, value: unknown) =>
  HIDDEN.has(key) || value === null || value === undefined || value === '' || (typeof value === 'string' && UUID.test(value));

function oneLine(value: unknown): string {
  if (typeof value !== 'object' || value === null) return String(value);
  if (Array.isArray(value)) return value.map(oneLine).filter(Boolean).join(', ');
  const entries = Object.entries(value).filter(([k, v]) => !skip(k, v));
  const lead = entries.find(([k]) => k === 'name' || k === 'title' || k === 'label');
  const rest = entries.filter((e) => e !== lead).map(([k, v]) => `${humanize(k).toLowerCase()}: ${oneLine(v)}`);
  return [...(lead ? [String(lead[1])] : []), ...rest].join(', ');
}

export function readableOutput(output: unknown): Array<{ title: string; lines: string[] }> {
  if (output === null || output === undefined) return [];
  if (typeof output !== 'object' || Array.isArray(output)) return [{ title: 'Answer', lines: [oneLine(output)] }];
  return Object.entries(output)
    .filter(([key, value]) => !skip(key, value))
    .map(([key, value]) => {
      const lines = Array.isArray(value)
        ? value.map((v) => (key === 'capNotes' ? humanize(String(v)) : oneLine(v)))
        : typeof value === 'object'
          ? Object.entries(value as object).filter(([k, v]) => !skip(k, v)).map(([k, v]) => `${humanize(k)}: ${oneLine(v)}`)
          : [String(value)];
      return { title: key === 'capNotes' ? 'Stopped early' : humanize(key), lines: lines.filter(Boolean) };
    })
    .filter((section) => section.lines.length > 0);
}
