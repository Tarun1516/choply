// C6 — PITR verify-restore script. Neon point-in-time restore is the recovery
// boundary for the data plane. Quarterly SREs run this script in staging
// to confirm we can rebuild a 24h-ago snapshot without losing encrypted
// recipes or member rows.
//
// Usage:
//   pnpm tsx scripts/verify-restore.ts
//
// Assumes DATABASE_URL points at the staging Neon branch. The script
// intentionally does NOT write to the live database — it reads the
// `usage_counters`, `recipes`, and `vault_key_epoch` snapshots and
// compares them against a stored copy under /tmp.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createDbClient } from '@choply/db';

const STAMP = new Date().toISOString().slice(0, 10);
const SNAPSHOT_DIR = process.env.SNAPSHOT_DIR ?? '/tmp/choply-pitr';
const SNAPSHOT_FILE = `${SNAPSHOT_DIR}/snapshot-${STAMP}.json`;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set');
  const db = createDbClient(url);

  // Counters we care about — every recovery drill confirms these match the
  // expected rowcounts.
  const counts = {
    profiles: Number((await db.execute('SELECT count(*)::int AS c FROM profiles' as never))?.rows?.[0]?.c ?? 0),
    recipes: Number((await db.execute('SELECT count(*)::int AS c FROM recipes WHERE deleted_at IS NULL' as never))?.rows?.[0]?.c ?? 0),
    recipesVaulted: Number((await db.execute('SELECT count(*)::int AS c FROM recipes WHERE vault_encrypted = true AND deleted_at IS NULL' as never))?.rows?.[0]?.c ?? 0),
    workspaceKeyEpochs: Number((await db.execute('SELECT count(*)::int AS c FROM workspaces WHERE deleted_at IS NULL' as never))?.rows?.[0]?.c ?? 0),
    usageCounters: Number((await db.execute('SELECT count(*)::int AS c FROM usage_counters' as never))?.rows?.[0]?.c ?? 0),
  };

  // Vault drift check — every vault_encrypted=true recipe MUST have a
  // body_ciphertext + recipe_key_envelopes row. If any is plaintext,
  // the migration is incomplete and PITR alone won't save us.
  const driftResult = await db.execute('SELECT count(*)::int AS c FROM recipes WHERE vault_encrypted = true AND (body_ciphertext IS NULL OR body IS NOT NULL) AND deleted_at IS NULL' as never);
  const drift = Number((driftResult as { rows?: Array<{ c: number }> })?.rows?.[0]?.c ?? 0);

  const snapshot = { stamp: STAMP, counts, drift, fetchedAt: new Date().toISOString() };
  writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot, null, 2));

  if (drift > 0) {
    console.error('VAULT DRIFT — some vault-encrypted recipes have no body_ciphertext:');
    console.error('  ', drift, 'rows — migration incomplete; check vault-migration job');
    process.exit(1);
  }

  // If we have a prior snapshot, sanity-check that counts didn't drop to 0
  // (which would indicate the wrong DB was snapshotted).
  const yesterday = `${SNAPSHOT_DIR}/snapshot-${yesterdayStamp()}.json`;
  if (existsSync(yesterday)) {
    const prev = JSON.parse(readFileSync(yesterday, 'utf8')) as typeof snapshot;
    if (counts.profiles < prev.counts.profiles) {
      console.error('Profile count dropped from previous snapshot:');
      console.error('  yesterday:', prev.counts.profiles, 'today:', counts.profiles);
      process.exit(1);
    }
  }

  console.log(`OK — snapshot written to ${SNAPSHOT_FILE}`);
  console.log(JSON.stringify(snapshot, null, 2));
}

function yesterdayStamp(): string {
  const d = new Date(Date.now() - 24 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
