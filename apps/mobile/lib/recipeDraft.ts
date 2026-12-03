// FR-1.5 ingredient groups. The editor is a plain textarea, so a line like
// [For the sauce] is a group header for every ingredient that follows.
export interface ParsedIngredientLine {
  name: string;
  group?: string;
}

export function parseIngredientLines(text: string): ParsedIngredientLine[] {
  let group: string | undefined;
  const out: ParsedIngredientLine[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const header = line.match(/^\[(.*)\]$/);
    if (header) {
      const next = header[1]?.trim();
      if (next) group = next;
      continue;
    }
    out.push({ name: line, ...(group ? { group } : {}) });
  }
  return out;
}

/** Inverse of parseIngredientLines, used when loading a saved recipe. */
export function serializeIngredientLines(
  items: Array<{ name: string; quantity?: number | null; unit?: string | null; group?: string | null }>,
): string {
  const lines: string[] = [];
  let current: string | null = null;
  for (const item of items) {
    const group = item.group?.trim() || null;
    if (group && group !== current) lines.push(`[${group}]`);
    current = group;
    const amount = item.quantity != null ? `${item.quantity}${item.unit ? ` ${item.unit}` : ''}` : null;
    lines.push([item.name, amount].filter(Boolean).join(' — '));
  }
  return lines.join('\n');
}
