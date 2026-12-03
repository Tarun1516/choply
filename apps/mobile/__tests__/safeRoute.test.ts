import { describe, expect, it } from 'vitest';
import { safeNotificationRoute } from '../lib/safeRoute';

describe('push deep-link allowlist', () => {
  it('accepts known in-app routes', () => {
    expect(safeNotificationRoute('/recipe/123e4567-e89b-42d3-a456-426614174000')).toBe(
      '/recipe/123e4567-e89b-42d3-a456-426614174000',
    );
    expect(safeNotificationRoute('/settings/billing')).toBe('/settings/billing');
    expect(safeNotificationRoute('/inbox')).toBe('/inbox');
  });

  it('rejects external, scheme-relative and unknown routes', () => {
    expect(safeNotificationRoute('https://evil.example')).toBeNull();
    expect(safeNotificationRoute('//evil.example/inbox')).toBeNull();
    expect(safeNotificationRoute('javascript:alert(1)')).toBeNull();
    expect(safeNotificationRoute('/admin')).toBeNull();
    expect(safeNotificationRoute('/recipe/../admin')).toBeNull();
    expect(safeNotificationRoute(null)).toBeNull();
    expect(safeNotificationRoute('x'.repeat(201))).toBeNull();
  });

  it('falls back to the inbox for unknown kinds without an explicit route', () => {
    expect(safeNotificationRoute(undefined)).toBeNull();
  });
});
