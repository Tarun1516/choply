import { describe, expect, it } from 'vitest';
import { humanize, isFinished, readableOutput } from '../lib/agentRunView';

describe('agent run view', () => {
  it('turns keys and tool names into words', () => {
    expect(humanize('pantry.getExpiring')).toBe('Pantry get expiring');
    expect(humanize('nutrition')).toBe('Nutrition');
    expect(humanize('awaiting_confirm')).toBe('Awaiting confirm');
    expect(humanize('shoppingSummary')).toBe('Shopping summary');
  });
  it('knows the statuses the worker writes', () => {
    expect(['completed', 'failed', 'cancelled'].every(isFinished)).toBe(true);
    expect(isFinished('running')).toBe(false);
  });
  it('shows an answer as headed lines, not JSON', () => {
    expect(readableOutput({
      summary: 'High in protein.',
      macros: { protein: 30, carbs: 12 },
      swaps: [{ name: 'Curd', reason: 'less fat' }, 'Use less oil'],
    })).toEqual([
      { title: 'Summary', lines: ['High in protein.'] },
      { title: 'Macros', lines: ['Protein: 30', 'Carbs: 12'] },
      { title: 'Swaps', lines: ['Curd, reason: less fat', 'Use less oil'] },
    ]);
  });
  it('leaves out bookkeeping and ids', () => {
    expect(readableOutput({
      usage: { inTokens: 1 }, cartId: 'x', awaiting: 'cart_draft_approval',
      recipeId: '8f14e45f-ceea-467a-9af1-1f2b3c4d5e6f', items: [{ title: 'Dal', recipeId: '8f14e45f-ceea-467a-9af1-1f2b3c4d5e6f' }],
    })).toEqual([{ title: 'Items', lines: ['Dal'] }]);
  });
  it('says when a run stopped early', () => {
    expect(readableOutput({ note: 'Run stopped.', capNotes: ['model_errors'] })).toEqual([
      { title: 'Note', lines: ['Run stopped.'] },
      { title: 'Stopped early', lines: ['Model errors'] },
    ]);
  });
  it('accepts a plain string or nothing', () => {
    expect(readableOutput('Done')).toEqual([{ title: 'Answer', lines: ['Done'] }]);
    expect(readableOutput(null)).toEqual([]);
  });
});
