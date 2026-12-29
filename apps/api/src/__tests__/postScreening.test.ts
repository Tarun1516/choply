import { describe, expect, it, vi } from 'vitest';
import { screenText } from '../services/postScreening';

const reply = (unsafe: boolean) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ unsafe }) }] } }] }));

describe('community post screening', () => {
  it('passes and blocks on a clear answer', async () => {
    expect(await screenText('k', 'dal recipe', vi.fn(async () => reply(false)))).toBe('safe');
    expect(await screenText('k', 'bad', vi.fn(async () => reply(true)))).toBe('unsafe');
  });
  it('does not pass a post it could not check', async () => {
    expect(await screenText('k', 'x', vi.fn(async () => new Response('gone', { status: 404 })))).toBe('unchecked');
    expect(await screenText('k', 'x', vi.fn(async () => { throw new Error('offline'); }))).toBe('unchecked');
    expect(await screenText('k', 'x', vi.fn(async () => new Response('{"candidates":[]}')))).toBe('unchecked');
  });
  it('tries the fallback model before giving up', async () => {
    const fetcher = vi.fn(async () => reply(false)).mockResolvedValueOnce(new Response('busy', { status: 503 }));
    expect(await screenText('k', 'x', fetcher)).toBe('safe');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('has nothing to check in an empty post', async () => {
    const fetcher = vi.fn();
    expect(await screenText('k', '  ', fetcher)).toBe('safe');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
