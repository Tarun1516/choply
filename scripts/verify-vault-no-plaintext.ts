// CI: verify that every recipe with vault_encrypted=true has body=null.
// This is a hard guard against the regression where plaintext bodies leak
// into a vault-encrypted library row. Run after every migration that touches
// recipes. Exits 0 on pass, 1 on any leaked plaintext.

import { createDbClient } from '../packages/db/src/client';
import { parseEnv } from './parse-env';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

async function main(): Promise<void> {
  const fromFile = (() => {
    try {
      return parseEnv(readFileSync(resolve(process.cwd(), '.env'), 'utf8')).DATABASE_URL ?? '';
    } catch {
      return '';
    }
  })();
  const url = process.env.DATABASE_URL?.trim() || fromFile.trim();
  if (!url) {
    console.error('DATABASE_URL is empty: set it in the repo-root .env so this guard can reach the database.');
    process.exit(2);
  }
  const d = createDbClient(url);
  const rows = await d.execute(
    'select id, owner_id, vault_encrypted, body is not null as has_plaintext from recipes where vault_encrypted = true and body is not null limit 100',
  );
  const leaked = (rows as unknown as { rows: Array<{ id: string; has_plaintext: boolean }> }).rows ?? [];
  if (leaked.length > 0) {
    console.error(`FAIL: ${leaked.length} vault-encrypted recipes still have plaintext body columns.`);
    for (const r of leaked.slice(0, 10)) console.error(`  - ${r.id}`);
    process.exit(1);
  }
  const { rows: [{ count }] } = (await d.execute(
    'select count(*)::int as count from recipes where vault_encrypted = true',
  )) as unknown as { rows: Array<{ count: number }> };
  console.log(`OK: ${count} vault-encrypted recipes, all ciphertext only.`);
  process.exit(0);
}

main().catch((e) => {
  console.error('verify-vault-no-plaintext crashed:', e);
  process.exit(2);
});
