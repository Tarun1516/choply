// Analytics coverage (P2-31).
//
// `ANALYTICS_EVENTS` declares 28 events; 15 of them were never emitted, so
// every KPI tile in docs/12 that depended on them was permanently unmeasurable
// — the D30 AI-retention tile, the workspace invite-accept rate, the join-request
// approve rate, the share->processed ingestion p95, and the F2 proposal funnel.
//
// `settings_open` was also emitted as a raw string, bypassing the catalogue, so
// it was not typechecked against its payload contract.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANALYTICS_EVENTS } from '@choply/shared';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const mobileRoot = join(repoRoot, 'apps/mobile');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e.startsWith('.')) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (e.endsWith('.tsx') || e.endsWith('.ts')) out.push(p);
  }
  return out;
}

const sources = walk(mobileRoot)
  .filter((f) => !f.includes(`${sep}__tests__${sep}`))
  .map((f) => ({ f, src: readFileSync(f, 'utf8') }));

/**
 * Events with no client emission point. These are not oversights — each needs
 * something the app does not have yet, and pretending otherwise would make this
 * test lie.
 */
const SERVER_SIDE_OR_MISSING_UI: Record<string, string> = {
  [ANALYTICS_EVENTS.reminderFired]: 'fires on the server at reminder time; the app has no server-side analytics pipeline',
  [ANALYTICS_EVENTS.cookTogetherJoined]: 'the mobile cook-together screen has no join flow yet (its own comment says the join flow is out of scope); a guest joining via link never reaches mobile code',
  [ANALYTICS_EVENTS.cartDraftCreated]: 'cart drafts are created server-side from a booked meal; the client only lists them',
  [ANALYTICS_EVENTS.recipeCreated]: 'emitted for voice capture only; the manual editor does not emit it (see below)',
  // ── new_features.md §9.8 (NF1–NF8, B1–B2) — the NF surfaces shipped with
  // their screens (savings/, dietary/, substitutions/, heirloom/, cooking-iq/,
  // creator/, ops/, calendar optimizer block, session video-sync card). The
  // only entry that remains here is genuinely server-side.
  [ANALYTICS_EVENTS.substitutionGraphHit]: 'substitution graph hits resolve server-side during replan',
};

describe('analytics events are emitted, not just declared', () => {
  // Match the catalogue KEY (`ANALYTICS_EVENTS.shareReceived`) as well as the
  // raw string value, since the latter bypasses typechecking.
  const entries = Object.entries(ANALYTICS_EVENTS) as Array<[string, string]>;

  it.each(entries.filter(([, v]) => !SERVER_SIDE_OR_MISSING_UI[v]))('%s is emitted somewhere', (_key, event) => {
    const byKey = new RegExp(`ANALYTICS_EVENTS\\.${_key}\\b`);
    const byValue = new RegExp(`['"\`]${event}['"\`]`);
    const hits = sources.filter(({ src }) => byKey.test(src) || byValue.test(src));
    expect(
      hits.length,
      `${event} is declared in ANALYTICS_EVENTS but never emitted in apps/mobile — ` +
        `emit it or move it to the documented missing list`,
    ).toBeGreaterThan(0);
  });
});

describe('the newly wired events land where the KPI tiles read them', () => {
  const at = (p: string) => {
    const file = join(repoRoot, p);
    return readFileSync(file, 'utf8');
  };

  it('discovery_message and proposal_shown/proposal_added (F2 funnel, D30 AI retention)', () => {
    const s = at('apps/mobile/app/ai/chat/[id].tsx');
    expect(s).toMatch(/ANALYTICS_EVENTS\.discoveryMessage/);
    expect(s).toMatch(/ANALYTICS_EVENTS\.proposalShown/);
    expect(s).toMatch(/ANALYTICS_EVENTS\.proposalAdded/);
  });

  it('import_completed pairs with share_received (ingestion health p95)', () => {
    const s = at('apps/mobile/app/share-intent.tsx');
    expect(s).toMatch(/ANALYTICS_EVENTS\.shareReceived/);
    expect(s).toMatch(/ANALYTICS_EVENTS\.importCompleted/);
  });

  it('partner_barge_in is distinct from partner_mic_toggled (session quality)', () => {
    const s = at('apps/mobile/app/partner/session/[id].tsx');
    expect(s).toMatch(/ANALYTICS_EVENTS\.partnerMicToggled/);
    expect(s).toMatch(/ANALYTICS_EVENTS\.partnerBargeIn/);
  });

  it('agent_run fires once per run, not once per 3s poll', () => {
    const s = at('apps/mobile/app/agents/run/[id].tsx');
    expect(s).toMatch(/ANALYTICS_EVENTS\.agentRun/);
    expect(s).toMatch(/trackedRun\.current/);
  });

  it('ws_invite_sent and the two resolve events (workspace health tiles)', () => {
    expect(at('apps/mobile/app/workspaces/[id]/members.tsx')).toMatch(
      /ANALYTICS_EVENTS\.wsInviteSent/,
    );
    const inbox = at('apps/mobile/app/inbox/index.tsx');
    expect(inbox).toMatch(/ANALYTICS_EVENTS\.wsInviteResolved/);
    expect(inbox).toMatch(/ANALYTICS_EVENTS\.wsJoinRequestResolved/);
  });

  it('channel_created and channel_post_added (F12)', () => {
    expect(at('apps/mobile/app/community/channels/create.tsx')).toMatch(
      /ANALYTICS_EVENTS\.channelCreated/,
    );
  });

  it('autobuy_confirmed (commerce conversion)', () => {
    expect(at('apps/mobile/app/settings/billing.tsx')).toMatch(/ANALYTICS_EVENTS\.autobuyConfirmed/);
  });
});

describe('no event is emitted as a bare string outside the catalogue', () => {
  it('settings_open goes through ANALYTICS_EVENTS', () => {
    const s = readFileSync(join(mobileRoot, 'app/settings/index.tsx'), 'utf8');
    expect(s).toMatch(/ANALYTICS_EVENTS\.settingsOpen/);
    expect(s).not.toMatch(/track\(\s*'settings_open'/);
  });

  it('settings_open is a declared event', () => {
    expect(ANALYTICS_EVENTS.settingsOpen).toBe('settings_open');
  });
});

describe('the model actually called is recorded, not the routed model', () => {
  it('generateJson takes a routing task instead of always using the extraction model', () => {
    const s = readFileSync(join(repoRoot, 'apps/workers/src/lib/gemini.ts'), 'utf8');
    const gen = s.slice(s.indexOf('export async function generateJson'));
    expect(gen).toMatch(/task\?: 'agent_cheap' \| 'agent_complex'/);
    // The default is the extraction model; agent callers must opt in. The task
    // drives the model-fallback chain (routeModelChain), not a single model.
    expect(gen).toMatch(/routeModelChain\(opts\.task\)/);
  });

  it('agent call sites pass their task and report the model back', () => {
    const s = readFileSync(join(repoRoot, 'apps/workers/trigger/agentRun.job.ts'), 'utf8');
    expect(s).toMatch(/task: agentTaskFor\(type\)/);
    expect(s).toMatch(/onModel: \(m\) => recordModel\(m\)/);
  });

  it('model_chain records the models actually used', () => {
    const s = readFileSync(join(repoRoot, 'apps/workers/trigger/agentRun.job.ts'), 'utf8');
    // The final write must use the collected list, not a re-derived route.
    expect(s).toMatch(/modelChain: modelsUsed\.length \? modelsUsed : \[routeModel\(agentTaskFor\(type\)\)\]/);
  });

  it('usageCostUsd is model-aware so a Pro call is not priced at Flash rates', () => {
    const s = readFileSync(join(repoRoot, 'apps/workers/src/lib/gemini.ts'), 'utf8');
    expect(s).toMatch(/export function usageCostUsd\(u: TokenUsage, model = 'flash'\)/);
    expect(s).toMatch(/GEMINI_PRO_IN_PER_1M/);
  });
});