import { describe, it, expect } from 'vitest';
import { redactTokens, scrubEvent } from '../utils/scrub';

describe('what a crash report may carry', () => {
  it('redacts the token in every kind of capability link', () => {
    for (const url of [
      'https://api.example.com/v1/public/r/abc123XYZ/view',
      '/v1/share-links/abc123XYZ',
      '/v1/channels/join/abc123XYZ',
      'choply://community/join/abc123XYZ',
      'choply://community/join-channel/abc123XYZ',
      '/v1/channel-invites/preview/abc123XYZ',
      '/v1/public/voice/9/audio?token=abc123XYZ&x=1',
    ]) {
      expect(redactTokens(url)).not.toContain('abc123XYZ');
      expect(redactTokens(url)).toContain('[redacted]');
    }
    expect(redactTokens('/v1/recipes/42?cursor=next')).toBe('/v1/recipes/42?cursor=next');
  });

  it('drops the values a database error carries', () => {
    const message = 'Failed query: insert into recipes values ($1)\nparams: Gran\'s secret\nsauce';
    expect(redactTokens(message)).toBe('Failed query: insert into recipes values ($1)\nparams: [redacted]');
  });

  it('drops request bodies and headers and leaves the original alone', () => {
    const data: Record<string, unknown> = { url: '/v1/channels/join/secretToken' };
    data.self = data; // breadcrumbs can hold cyclic objects
    const event = {
      request: { url: '/v1/r/secretToken', data: 'my recipe', headers: { authorization: 'Bearer x' }, cookies: {} },
      breadcrumbs: [{ data }],
    };
    const clean = scrubEvent(event);
    expect(clean.request).toEqual({ url: '/v1/r/[redacted]' });
    expect(clean.breadcrumbs[0]?.data.url).toBe('/v1/channels/join/[redacted]');
    expect(event.request.data).toBe('my recipe');
    expect(data.url).toBe('/v1/channels/join/secretToken');
  });
});
