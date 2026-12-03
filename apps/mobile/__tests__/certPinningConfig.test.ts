// Guards the committed Android pinning configuration. This is a static check:
// the live SPKI match is exercised by scripts/check-cert-pins.mjs before a
// release, and the prebuild output is inspected in CI.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as {
  expo: { plugins: string[]; extra?: { certPinning?: { enabled?: boolean; hosts?: string[]; pins?: string[]; expiration?: string } } };
};

describe('Android certificate pinning config', () => {
  it('is wired into the Expo plugin list', () => {
    expect(app.expo.plugins).toContain('./plugins/withCertPinning');
  });

  it('stays disabled until the API DNS points at the Worker certificate', () => {
    const cfg = app.expo.extra?.certPinning;
    expect(cfg?.enabled).toBe(false);
    expect(cfg?.expiration).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(cfg?.pins).toEqual([]);
  });

  it('keeps the plugin wired so enabling is a reviewed config change', () => {
    expect(app.expo.plugins).toContain('./plugins/withCertPinning');
  });
});
