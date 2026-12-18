// The error a cook sees when the backend is unreachable.
//
// "You are offline" was wrong whenever the device had network but the app
// pointed at a port nothing served (the local stack defaults to :8790, and
// apps/mobile/.env had :8791) — it read as "the app is not connected to the
// backend" with no way to tell which address was dead. The message now names
// the configured base URL.
import { afterEach, describe, expect, it } from 'vitest';
import { errorMessage } from '../lib/errorMessage';

const original = process.env.EXPO_PUBLIC_API_BASE_URL;

afterEach(() => {
  if (original === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = original;
});

describe('errorMessage', () => {
  it('names the backend address when the network fails', () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:8790/v1';
    const msg = errorMessage(new TypeError('Network request failed'));
    expect(msg).toContain('http://localhost:8790/v1');
    expect(msg).toMatch(/backend/i);
  });

  it('keeps the plain offline copy when no address is configured', () => {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    expect(errorMessage(new TypeError('Network request failed'))).toMatch(/offline/i);
  });

  it('still surfaces a real server-side message unchanged', () => {
    const err = Object.assign(new Error('Chat quota reached'), { code: 'ENTITLEMENT_LIMIT' });
    expect(errorMessage(err)).toBe('Chat quota reached');
  });
});
