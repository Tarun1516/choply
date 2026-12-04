import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('authenticated profile avatar', () => {
  it('uses the session avatar in the shared top bar and keeps a fallback', () => {
    const topBar = readFileSync(resolve(__dirname, '../components/ChoplyTopBar.tsx'), 'utf8');
    const avatar = readFileSync(resolve(__dirname, '../components/ProfileAvatar.tsx'), 'utf8');
    const session = readFileSync(resolve(__dirname, '../lib/session.tsx'), 'utf8');
    expect(topBar).toContain('<ProfileAvatar uri={user?.avatarUrl}');
    expect(avatar).toContain('source={{ uri }}');
    expect(avatar).toContain('onError={() => setFailed(true)');
    // The stored Choply avatar wins, but the provider (social) photo is used
    // whenever the cook has not uploaded one — alongside the name and email,
    // which is what makes the settings page show the real account.
    expect(session).toContain('avatarUrl: me.avatarUrl || p?.avatarUrl || null');
    expect(session).toContain('displayName: me.displayName || p?.displayName || null');
    expect(session).toContain('provider: providerLabel(u)');
  });
});
