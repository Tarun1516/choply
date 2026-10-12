import { describe, it, expect } from 'vitest';
import { encodeCursor, decodeCursor, pageEnvelope } from '../cursor';

describe('cursor (docs/06 §1.6)', () => {
  it('round-trips a payload', () => {
    const payload = { id: 'abc-123', createdAt: '2026-07-26T14:03:11Z' };
    expect(decodeCursor(encodeCursor(payload))).toEqual(payload);
  });

  it('returns null for garbage', () => {
    expect(decodeCursor('not-a-cursor')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(Buffer.from('{"id":123}', 'utf8').toString('base64url'))).toBeNull();
  });

  it('produces opaque urlsafe output', () => {
    const encoded = encodeCursor({ id: 'x', createdAt: '2026-01-01T00:00:00Z' });
    expect(encoded).not.toContain('=');
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
  });

  it('envelope hasMore is consistent with nextCursor', () => {
    expect(pageEnvelope([1, 2], null)).toEqual({ data: [1, 2], page: { nextCursor: null, hasMore: false } });
    expect(pageEnvelope([1], 'xyz').page.hasMore).toBe(true);
  });
});
