// Regression contracts for the app-wide language fix and the new community
// creation surface.
//
// Two bugs drove this file:
//  1. `t()` read a module-level value with no React subscription, so changing
//     the language in Settings updated storage and nothing else on screen.
//  2. channel creation was routed to a separate page, and the creator's own
//     owner-membership insert was denied by the channel_members RLS policy.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { values.set(key, value); },
    deleteItemAsync: async (key: string) => { values.delete(key); },
  };
});

import { SUPPORTED_LANGUAGES } from '../lib/i18n/languages';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('language picker order', () => {
  it('puts English first and Tamizh second, spelled Tamizh', () => {
    expect(SUPPORTED_LANGUAGES[0]?.code).toBe('en');
    expect(SUPPORTED_LANGUAGES[1]?.code).toBe('ta');
    expect(SUPPORTED_LANGUAGES[1]?.label).toBe('Tamizh');
  });

  it('keeps Hindi and Telugu at the end, in that order', () => {
    const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
    expect(codes[codes.length - 2]).toBe('hi');
    expect(codes[codes.length - 1]).toBe('te');
  });

  it('contains every locale exactly once', () => {
    const codes = SUPPORTED_LANGUAGES.map((l) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toHaveLength(36);
  });

  it('uses the same ordered list on both pickers', () => {
    expect(read('app/language.tsx')).toContain('SUPPORTED_LANGUAGES.map');
    expect(read('app/settings/language.tsx')).toContain('SUPPORTED_LANGUAGES.map');
    // The settings screen must apply on tap, not only after Save.
    const settings = read('app/settings/language.tsx');
    expect(settings).toContain('void setLanguage(code');
    expect(settings).not.toMatch(/onPress=\{\(\) => setLang\(/);
  });
});

describe('language reactivity', () => {
  const src = read('lib/i18n/index.ts');

  it('provides an app-wide provider and hook', () => {
    expect(src).toContain('export function I18nProvider');
    expect(src).toContain('export function useAppLanguage');
    // The provider must be mounted above the router.
    const layout = read('app/_layout.tsx');
    expect(layout).toContain('<I18nProvider>');
    // And the shell re-keys on locale so every screen re-reads t().
    expect(layout).toContain('key={locale}');
  });
});

describe('community creation lives on the channels page', () => {
  const hub = read('app/(tabs)/community.tsx');

  it('renders communities, channels, groups and direct messages inline', () => {
    expect(hub).toContain('listCommunities');
    expect(hub).toContain('ComposerSheet');
    expect(hub).toContain("setSheet('community')");
    expect(hub).toContain("setSheet('channel')");
    expect(hub).toContain("setSheet('dm')");
    // The conversation list moved into the sidebar drawer, and creation
    // follows the list: the drawer's section "+" hands off to the hub's one
    // composer with a sheet param, which the hub consumes on focus.
    const sidebar = read('components/CommunitySidebar.tsx');
    expect(sidebar).toContain('listDirectConversations');
    for (const kind of ['community', 'channel', 'group', 'dm']) {
      expect(sidebar).toContain(`create('${kind}')`);
      expect(hub).toContain(`sheetParam === '${kind}'`);
    }
  });

  it('exposes all four creation calls through the API client', () => {
    const endpoints = read('lib/endpoints.ts');
    for (const fn of ['createCommunity', 'createCommunityChannel', 'createGroup', 'openDirectMessage']) {
      expect(endpoints).toContain(`export function ${fn}`);
    }
  });

  it('wires the backend routes for the new surfaces', () => {
    const spaces = readFileSync(resolve(root, '../api/src/routes/communitySpaces.ts'), 'utf8');
    for (const path of ["'/communities'", "'/communities/:id/join'", "'/communities/:id/channels'", "'/channels/group'", "'/channels/dm'", "'/users/search'"]) {
      expect(spaces).toContain(path);
    }
    const index = readFileSync(resolve(root, '../api/src/index.ts'), 'utf8');
    expect(index).toContain('communitySpaceRoutes');
  });
});

describe('illustration family', () => {
  it('drops the legacy ILL set and uses the new semantic map', () => {
    // The old hand-drawn set was removed and replaced by the 20-piece family
    // in assets/illustrations/new/ (product owner, 2026-12). The map is
    // semantic, so screens never reference a file number.
    expect(read('lib/illustrations.ts')).not.toContain('ILL-01');
    expect(read('lib/illustrations.ts')).toContain('export const Illustrations');
    // At least the main empty states carry art from the new family.
    for (const f of ['app/(tabs)/library.tsx', 'app/(tabs)/ai.tsx', 'app/(tabs)/pantry.tsx']) {
      expect(read(f), f).toContain('Illustrations.');
    }
  });
});
