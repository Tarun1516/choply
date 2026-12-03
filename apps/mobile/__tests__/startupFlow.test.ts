import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getStartupDestination } from '../lib/startupNavigation';

describe('startup navigation', () => {
  it('always requires a language choice before authentication or the main app', () => {
    expect(getStartupDestination({ isSignedIn: false, hasChosenLanguage: false })).toBe('/language');
    expect(getStartupDestination({ isSignedIn: true, hasChosenLanguage: false })).toBe('/language');
  });

  it('requires authentication after language selection before opening the main app', () => {
    expect(getStartupDestination({ isSignedIn: false, hasChosenLanguage: true })).toBe('/(auth)/welcome');
  });

  it('opens the main app only after both language selection and authentication', () => {
    expect(getStartupDestination({ isSignedIn: true, hasChosenLanguage: true })).toBe('/(tabs)/home');
  });

  it('wires the root, gate, and language chooser to the same startup policy', () => {
    const index = readFileSync(resolve(__dirname, '../app/index.tsx'), 'utf8');
    const gate = readFileSync(resolve(__dirname, '../app/_layout.tsx'), 'utf8');
    const language = readFileSync(resolve(__dirname, '../app/language.tsx'), 'utf8');
    expect(index).not.toContain('<Redirect');
    expect(gate).toContain('getStartupDestination({ isSignedIn: Boolean(user), hasChosenLanguage: chosen })');
    expect(gate).not.toContain('if (onChooser) return;');
    expect(language).toContain('getStartupDestination({ isSignedIn: Boolean(user), hasChosenLanguage: true })');
  });
});
