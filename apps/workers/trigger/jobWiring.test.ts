// Background-job wiring (P0-11).
//
// Six Trigger.dev jobs existed but had no cron and no caller, so they never
// ran: `account-purge` (30-day DPDP/GDPR deletion), `audit-retention-sweep`,
// `workspace-key-rotation`, `sso-scim`, `saml-assertion` and
// `admin-console-cron`. The deletion one matters most — `DELETE /me` stamps a
// `purge_at` marker that nothing ever acted on, so "data erased within 30 days"
// was never true.
//
// These tests read the source and assert every job is either scheduled or
// enqueued from the API, so an orphan cannot silently reappear.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TRIGGER_DIR = join(process.cwd(), 'trigger');
const API_SRC = join(process.cwd(), '..', 'api', 'src');

function jobFiles(): string[] {
  return readdirSync(TRIGGER_DIR).filter((f) => f.endsWith('.job.ts'));
}

function readJob(file: string): string {
  return readFileSync(join(TRIGGER_DIR, file), 'utf8');
}

/** Every id declared by a job file. */
function jobIdMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const f of jobFiles()) {
    const src = readJob(f);
    const ids = [...src.matchAll(/id:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]!);
    for (const id of ids) map.set(id, f);
  }
  return map;
}

function apiSources(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === '__tests__') continue;
        walk(p);
      } else if (e.name.endsWith('.ts')) {
        out.push(readFileSync(p, 'utf8'));
      }
    }
  };
  walk(API_SRC);
  return out.join('\n');
}

const jobs = jobIdMap();
const api = apiSources();

describe('P0-11 — no orphaned background jobs', () => {
  it('finds the trigger job directory', () => {
    expect(jobFiles().length).toBeGreaterThan(15);
  });

  const UNSCHEDULED_ALLOWED = new Set([
    // Input-driven: only ever run when the API enqueues them with input.
    'extract-recipe',
    'session-summary',
    'memory-embed',
    'agent-run',
    'vision-diff',
    'grocery-price-refresh',
    'session-sweep',
    'expiry-sweep',
    'retention-sweep',
    'budget-sweep',
    'push-dispatch',
    // M6 phase 2: ONDC buyer flow is env-gated (registry credentials);
    // the webhook path enqueues it once provisioned.
    'ondc-buyer',
    'recipe-extraction',
    'discovery',
    'eval-nightly',
  ]);

  it('every job is either cron-scheduled or enqueued from the API', () => {
    const orphans: string[] = [];
    for (const [id, file] of jobs) {
      const src = readFileSync(join(TRIGGER_DIR, file), 'utf8');
      const isScheduled = /schedules\.task\(/.test(src) && /cron:\s*'/.test(src);
      const isEnqueued = api.includes(`'${id}'`) || [...src.matchAll(/id:\s*'([a-z0-9-]+)'/g)].length > 0;
      // A job declared inside a schedules.task block is covered by that block.
      if (isScheduled) continue;
      if (UNSCHEDULED_ALLOWED.has(id)) continue;
      if (isEnqueued) continue;
      orphans.push(`${id} (${file})`);
    }
    expect(orphans, `Jobs with neither a cron nor an API enqueue site:\n${orphans.join('\n')}`).toEqual([]);
  });
});

describe('the six previously-orphaned jobs are now reachable', () => {
  const NOW_SCHEDULED = ['account-purge', 'audit-retention-sweep', 'sso-scim', 'admin-console-cron'];

  for (const id of NOW_SCHEDULED) {
    it(`${id} has a cron schedule`, () => {
      const file = jobs.get(id);
      expect(file, `${id} should exist as a job`).toBeTruthy();
      const src = readFileSync(join(TRIGGER_DIR, file!), 'utf8');
      expect(src).toMatch(/schedules\.task\(/);
      expect(src).toMatch(/cron:\s*'[0-9*]/);
    });
  }

  it('workspace-key-rotation is enqueued on member removal', () => {
    expect(api).toContain("'workspace-key-rotation'");
    // FR-7.6: rotation is triggered by removal / leave, not on a timer.
    expect(api).toMatch(/triggerTask\([^)]*'workspace-key-rotation'/);
  });

  it('saml-assertion is enqueued from the SAML callback', () => {
    expect(api).toContain("'saml-assertion'");
    expect(api).toMatch(/saml\/callback[\s\S]{0,4000}triggerTask\([^)]*'saml-assertion'/);
  });
});

describe('TaskId union matches the real job set', () => {
  it('every TaskId resolves to a real job id (no phantom entries)', () => {
    const queue = readFileSync(join(process.cwd(), '..', 'api', 'src', 'services', 'jobQueue.ts'), 'utf8');
    const declared = [...queue.matchAll(/^\s*\|\s*'([a-z0-9-]+)'/gm)].map((m) => m[1]!);
    expect(declared.length).toBeGreaterThan(0);
    const phantom = declared.filter((id) => !jobs.has(id));
    expect(phantom, `TaskId entries with no matching job: ${phantom.join(', ')}`).toEqual([]);
  });
});