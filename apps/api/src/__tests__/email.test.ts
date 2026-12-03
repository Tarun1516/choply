import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../env';
import { sendEmail, workspaceInviteEmail } from '../services/email';

const env = (overrides: Partial<Env> = {}) => ({ R2_PUBLIC_BASE: 'https://cdn.example', ...overrides }) as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sendEmail (FR-7.3)', () => {
  it('reports not configured instead of throwing when RESEND_API_KEY is missing', async () => {
    const result = await sendEmail(env(), { to: 'a@example.com', subject: 'Hi', html: '<p>Hi</p>' });
    expect(result).toEqual({ sent: false, reason: 'EMAIL_NOT_CONFIGURED' });
  });

  it('posts to Resend and reports success', async () => {
    const fetchMock = vi.fn(async () => new Response('{"id":"em_1"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await sendEmail(env({ RESEND_API_KEY: 're_test', EMAIL_FROM: 'Choply <hi@choply.app>' }), {
      to: 'a@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
    expect(result).toEqual({ sent: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test');
    expect(JSON.parse(String(init.body))).toMatchObject({ to: ['a@example.com'], subject: 'Hi', text: 'Hi' });
  });

  it('soft-fails on a provider error and on network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 429 })));
    expect(await sendEmail(env({ RESEND_API_KEY: 're_test' }), { to: 'a@example.com', subject: 'Hi', html: 'x' }))
      .toEqual({ sent: false, reason: 'EMAIL_PROVIDER_429' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await sendEmail(env({ RESEND_API_KEY: 're_test' }), { to: 'a@example.com', subject: 'Hi', html: 'x' }))
      .toEqual({ sent: false, reason: 'EMAIL_PROVIDER_UNREACHABLE' });
  });

  it('builds an escaped invite email with a deep link', () => {
    const message = workspaceInviteEmail({
      to: 'a@example.com',
      workspaceName: 'Family <Kitchen>',
      inviterName: 'Asha & Co',
      role: 'member',
      inviteId: 'inv-1',
      appBaseUrl: 'https://app.choply.app/',
    });
    expect(message.subject).toContain('Asha & Co');
    expect(message.html).toContain('Family &lt;Kitchen&gt;');
    expect(message.html).toContain('Asha &amp; Co');
    expect(message.html).toContain('https://app.choply.app/invite/inv-1');
  });
});
