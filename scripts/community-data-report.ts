#!/usr/bin/env -S npx tsx
/**
 * community-data-report.ts — READ-ONLY inspection of the community data that
 * decides three of the open issues. It never writes, updates or deletes.
 *
 * WHY THIS EXISTS
 * ---------------
 * Three complaints could each be a code bug or leftover data, and the code
 * cannot tell them apart:
 *
 *   1. "mock channels" in the community page
 *      The hub and drawer only list channels that belong to a community, so a
 *      channel you still see is either a real community channel with a
 *      leftover name, or a standalone channel (community_id IS NULL) that
 *      another surface still lists. This reports both.
 *
 *   3. "encryption key" message when posting
 *      Posting needs a conversation key on this device. The server can be
 *      checked: does a key exist for the channel, are member devices
 *      registered, and how many sealed envelopes exist per cook? A channel
 *      with envelopes only for one cook cannot be read by the others.
 *
 *   4. your own name shows as "cook"
 *      profiles.display_name is what every community surface shows. If it is
 *      empty or the provisioning placeholder (the email local-part), the
 *      public_cook lookup renders "Cook". This lists each profile's stored
 *      name beside its username so a placeholder is visible.
 *
 * USAGE
 *   npx tsx scripts/community-data-report.ts              # against DATABASE_URL_OWNER (else DATABASE_URL)
 *   npx tsx scripts/community-data-report.ts --url postgres://…   # explicit connection string
 *
 * It connects as the database owner (read-only queries) because profiles and
 * the key tables are RLS-protected: as app_user with no bound identity they
 * would read as empty and every finding would be a false negative.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { parseEnv } from './parse-env';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

function envValue(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const parsed = parseEnv(readFileSync(resolve(ROOT, '.env'), 'utf8'));
    return parsed[key];
  } catch {
    return undefined;
  }
}

function argURL(): string | undefined {
  const i = process.argv.indexOf('--url');
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const PLACEHOLDERS = new Set(['', 'cook', 'uneats cook', 'dev cook']);

async function main(): Promise<void> {
  const url = argURL() ?? envValue('DATABASE_URL_OWNER') ?? envValue('DATABASE_URL');
  if (!url) {
    console.error('No database URL: pass --url, or set DATABASE_URL_OWNER / DATABASE_URL.');
    process.exit(1);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const q = async (text: string): Promise<Array<Record<string, unknown>>> =>
    (await client.query(text)).rows as Array<Record<string, unknown>>;
  const host = (() => { try { return new URL(url).host; } catch { return '(unparsed url)'; } })();
  console.log(`[report] ${host}\n`);

  // ── 1. channels: real community channels vs. standalone leftovers ─────────
  console.log('── channels by kind and community ──');
  for (const r of await q(`
    select kind,
           case when community_id is null then 'standalone' else 'in community' end as scope,
           count(*)::int as count
    from channels where deleted_at is null
    group by 1, 2 order by 1, 2`)) {
    console.log(`  ${String(r.kind).padEnd(8)} ${String(r.scope).padEnd(13)} ${r.count}`);
  }
  console.log('\n── standalone channels (community_id is null) ──');
  const standalone = await q(`
    select c.id, c.name, c.kind, c.visibility, c.created_at::date as created,
           (select count(*)::int from posts p where p.channel_id = c.id) as posts
    from channels c
    where c.community_id is null and c.deleted_at is null
    order by c.created_at`);
  if (standalone.length === 0) console.log('  none');
  for (const r of standalone) {
    console.log(`  [${r.kind}] ${String(r.name)} (${r.visibility}, ${r.posts} posts, created ${r.created})  id=${r.id}`);
  }
  console.log('  (kind dm/group are private conversations; kind channel with no community is a leftover)');

  // ── 3. E2E key coverage per channel ────────────────────────────────────────
  console.log('\n── encryption key coverage (channels with messages) ──');
  const coverage = await q(`
    select c.id, c.name, c.kind,
           (select count(*)::int from channel_members m where m.channel_id = c.id and m.role <> 'pending') as members,
           (select count(*)::int from e2e_conversation_keys k where k.channel_id = c.id) as sealed,
           (select count(distinct k.user_id)::int from e2e_conversation_keys k where k.channel_id = c.id) as sealed_cooks,
           (select count(*)::int from posts p where p.channel_id = c.id and p.ciphertext is not null) as enc_posts
    from channels c
    where c.deleted_at is null
      and exists (select 1 from posts p where p.channel_id = c.id)
    order by c.created_at`);
  if (coverage.length === 0) console.log('  no channels with messages');
  for (const r of coverage) {
    const members = Number(r.members);
    const sealedCooks = Number(r.sealed_cooks);
    const flag = members > 0 && sealedCooks < members ? '  ← some members have NO key' : '';
    console.log(`  [${r.kind}] ${String(r.name)}: ${members} members, ${sealedCooks} cook(s) hold a sealed key (${r.sealed} envelope(s)), ${r.enc_posts} encrypted posts${flag}`);
  }
  const devices = await q('select count(*)::int as n from e2e_keys');
  console.log(`  registered device keys: ${devices[0]?.n ?? 0}`);

  // ── 4. profiles whose stored name is a placeholder ────────────────────────
  console.log('\n── profile names ──');
  const profiles = await q(`
    select id, coalesce(username, '') as username, coalesce(display_name, '') as display_name
    from profiles order by created_at limit 100`);
  let placeholderCount = 0;
  for (const r of profiles) {
    const name = String(r.display_name).trim();
    const isPlaceholder = PLACEHOLDERS.has(name.toLowerCase());
    if (isPlaceholder) placeholderCount++;
    console.log(`  ${isPlaceholder ? '⚠' : ' '} ${name || '<empty>'}  @${String(r.username) || '<no handle>'}  id=${r.id}`);
  }
  console.log(placeholderCount === 0
    ? '  every profile has a real name'
    : `  ${placeholderCount} profile(s) show a placeholder name (provisioning used the email local-part)`);

  await client.end();
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
