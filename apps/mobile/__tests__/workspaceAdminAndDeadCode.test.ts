// P2-28 / P2-32 / dead-component cleanup.
//
// Three separate things are pinned here:
//
//  1. The Free reminder cap leaked through meal booking. `remindersActiveMax` is
//     only enforced on PUT /entries/:id/reminders, so booking two meals on Free
//     created four reminders against a cap of three. Both paths now share one
//     global counter, and the booking path clamps instead of rejecting.
//  2. The partner camera defaulted off for every plan, including AI Pro+ where
//     vision is `full`; and End Recipe sat in destructive red at a shifting
//     position in the control row.
//  3. Twelve components had zero importers. Rather than leave a component that
//     claims behaviour we do not run (ThemeToggle inferred "system" wrongly),
//     they were removed.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const calendar = read('apps/api/src/routes/calendar.ts');
const setup = read('apps/mobile/app/partner/setup.tsx');
const session = read('apps/mobile/app/partner/session/[id].tsx');
const workspaces = read('apps/mobile/app/workspaces/index.tsx');

describe('P2-28 — the Free reminder cap cannot be bypassed by booking', () => {
  it('there is one global active-reminder counter', () => {
    expect(calendar).toMatch(/async function activeReminderCount\(/);
  });

  it('the booking path consults it', () => {
    // This is the actual leak: booking created reminders without any cap check.
    expect(calendar).toMatch(/const alreadyActive = reminderCap === -1 \? Infinity : await activeReminderCount\(db, user\.id\)/);
  });

  it('it clamps rather than rejecting the meal', () => {
    // The meal is valid; only the extra reminder is dropped.
    expect(calendar).toMatch(/const allowed = reminderCap === -1 \? due\.length : Math\.max\(0, Math\.min\(due\.length, reminderCap - alreadyActive\)\)/);
  });

  it('it reports the clamp to the client', () => {
    expect(calendar).toMatch(/reminderCapReached: true, reminderCap/);
  });

  it('the PUT path uses the same counter, so the two cannot disagree', () => {
    expect(calendar).toMatch(/const activeElsewhere = await activeReminderCount\(db, user\.id, entry\.id\)/);
  });

  it('unlimited plans are untouched', () => {
    expect(calendar).toMatch(/reminderCap === -1 \? due\.length/);
  });
});

describe('P2-32 — partner camera defaults on where vision is full', () => {
  it('resolves the entitlement and turns the camera on for visionMode full', () => {
    expect(setup).toMatch(/fetchEntitlements\(\)/);
    expect(setup).toMatch(/mode === 'full'\) setCamera\(true\)/);
  });

  it('does not force it on for trial/limited plans', () => {
    // Free is 'trial' and Pro is 'limited' — they keep the conservative default.
    expect(setup).not.toMatch(/setCamera\(true\)[^;]*mode !== 'full'/);
  });

  it('keeps the user in control — the switch is still rendered', () => {
    expect(setup).toMatch(/setCamera/);
  });
});

describe('P2-32 — End Recipe is in saffron at a fixed position', () => {
  it('no longer uses the destructive error colour', () => {
    expect(session).not.toMatch(/onPress=\{endSession\}[^}]*backgroundColor: theme\.error/);
  });

  it('uses the brand primary (saffron) in an absolutely-positioned slot', () => {
    // Anchor on the accessible label, not `onPress={endSession}` — there is a
    // second, green "all done" button that also calls endSession.
    const i = session.indexOf("accessibilityLabel={t('partner.endRecipe')}");
    expect(i).toBeGreaterThan(-1);
    const block = session.slice(i, i + 1200);
    expect(block).toMatch(/backgroundColor: theme\.primary/);
  });

  it('is pinned above the composer/control bar, not on top of it', () => {
    // The composer sits at bottom: 16, so an End Recipe button at bottom: 12
    // would overlap it. This asserts the offset clears it.
    const i = session.indexOf("accessibilityLabel={t('partner.endRecipe')}");
    expect(i).toBeGreaterThan(-1);
    const block = session.slice(i, i + 1200);
    expect(block).toMatch(/position: 'absolute'/);
    // Match the STYLE value, not the one mentioned in the explanatory comment
    // above it, which also says "bottom: 16".
    const styleStart = block.indexOf('position:');
    const bottom = Number(/bottom: (\d+)/.exec(block.slice(styleStart))?.[1]);
    expect(bottom).toBeGreaterThan(16);
  });
});

describe('the admin console is reachable, gated on the plan', () => {
  it('links to /workspaces/admin', () => {
    expect(workspaces).toMatch(/router\.push\('\/workspaces\/admin'\)/);
  });

  it('only shows the link on Team/Enterprise', () => {
    // /admin/workspaces is Team+ server-side, so a Free user must not be
    // offered a dead end.
    expect(workspaces).toMatch(/me\.plan === 'team' \|\| me\.plan === 'enterprise'/);
    expect(workspaces).toMatch(/\{isAdminPlan \? \(/);
  });
});

describe('dead components are gone', () => {
  const removed = [
    'MemberRow', 'AuditEntry', 'RoleEditor', 'InviteDialog', 'JoinRequestRow',
    'ThemeToggle', 'QuotaBar', 'UsageMeter', 'ShareSheet', 'ColorSwatch', 'PlanBadge',
  ];

  it.each(removed)('%s.tsx no longer exists', (name) => {
    expect(existsSync(join(repoRoot, `apps/mobile/components/${name}.tsx`))).toBe(false);
  });

  it('no file still imports one of them', () => {
    const files = [
      'apps/mobile/components/WorkspaceCard.tsx',
      'apps/mobile/app/settings/appearance.tsx',
    ];
    for (const f of files) {
      const src = read(f);
      for (const name of removed) {
        expect(src.includes(`from './${name}'`), `${f} still imports ${name}`).toBe(false);
        expect(src.includes(`from '@/components/${name}'`), `${f} still imports ${name}`).toBe(false);
      }
    }
  });

  it('the MemberRole type survived its owning component', () => {
    // WorkspaceCard consumed MemberRow's type; deleting the file without
    // preserving it would have broken the build.
    expect(read('apps/mobile/components/WorkspaceCard.tsx')).toMatch(
      /export type MemberRole = 'owner' \| 'admin' \| 'editor' \| 'member'/,
    );
  });
});
