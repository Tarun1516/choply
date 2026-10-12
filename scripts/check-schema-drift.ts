// Introspects the running local database and compares every Drizzle table's
// columns against information_schema, so schema drift is found in one pass
// instead of one 500 error per column. Run while local-stack is up:
//   pnpm exec tsx scripts/check-schema-drift.ts
import { Pool } from 'pg';
import { getTableName, getTableColumns } from 'drizzle-orm';
import * as schema from '../packages/db/src/schema';

async function main() {
  const pool = new Pool({ connectionString: process.env.DRIFT_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:55435/postgres' });
  const known = new Set<string>();
  const missing: Record<string, string[]> = {};
  for (const exported of Object.values(schema)) {
    if (typeof exportCheck(exported) !== 'object' || exported === null) continue;
    const columns = safeColumns(exported);
    if (!columns) continue;
    const table = getTableName(exported);
    if (known.has(table)) continue;
    known.add(table);
    const db = await pool.query<{ column_name: string }>(
      'select column_name from information_schema.columns where table_schema = $1 and table_name = $2',
      ['public', table],
    );
    if (db.rowCount === 0) {
      missing[table] = ['<whole table missing>'];
      continue;
    }
    const dbCols = new Set(db.rows.map((r) => r.column_name));
    const absent = Object.values(columns)
      .map((c) => (c as { name: string }).name)
      .filter((name) => !dbCols.has(name));
    if (absent.length > 0) missing[table] = absent;
  }
  const tables = Object.keys(missing);
  if (tables.length === 0) {
    console.log('NO DRIFT: every Drizzle column exists in the database.');
  } else {
    for (const t of tables) console.log(`${t}: missing ${missing[t]!.join(', ')}`);
    process.exitCode = 1;
  }
  await pool.end();
}

function exportCheck(value: unknown): object | null {
  return value as object | null;
}

function safeColumns(table: unknown): Record<string, unknown> | null {
  try {
    return getTableColumns(table as never) as unknown as Record<string, unknown>;
  } catch {
    return null;
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
