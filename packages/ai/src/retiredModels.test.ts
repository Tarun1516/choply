import { describe, expect, it } from 'vitest';
import { MODEL_ROUTES } from './modelRouting';

describe('model table', () => {
  it('names no retired 2.x text model', () => {
    // Live voice stays on the 2.5 native-audio preview, which still connects.
    const retired = MODEL_ROUTES.flatMap((r) => [r.model, ...r.fallbacks])
      .filter((m) => /^gemini-2\./.test(m) && !m.includes('native-audio'));
    expect(retired).toEqual([]);
  });
});
