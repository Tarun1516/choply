// How one plan limit reads, shared by the pricing page and the upgrade sheet.
import { t } from '@/lib/i18n';
import type { MatrixCell } from '@/lib/plans';

/** "30 days" needs a word, and 1 of them does not take an S. */
function unitLabel(unit: 'days' | 'years', n: number): string {
  if (unit === 'days') return t(n === 1 ? 'billing.unit.day' : 'billing.unit.days');
  return t(n === 1 ? 'billing.unit.year' : 'billing.unit.years');
}

/** A cell as the two pieces a narrow column can hold: the value, then the
 *  qualifier beneath it ("30" over "days", "100" over "per seat"). */
export function cellDisplay(cell: MatrixCell): { main: string; sub?: string } {
  switch (cell.kind) {
    case 'yes': return { main: t('settings.included') };
    case 'no': return { main: '—' };
    case 'unlimited': return { main: t('usage.unlimited') };
    case 'text': return { main: t(cell.text) };
    case 'num': {
      const sub = cell.perSeat
        ? t('billing.perSeat')
        : cell.unit ? unitLabel(cell.unit, cell.n) : undefined;
      return { main: cell.n.toLocaleString('en-IN'), sub };
    }
  }
}
