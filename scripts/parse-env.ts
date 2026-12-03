// Dependency-free .env parser shared by scripts/local-stack.ts and
// packages/db/drizzle.config.ts -- both read the same repo-root `.env`.
//
// The one rule that matters: a trailing `# comment` after a value is NOT part
// of the value. dotenv, drizzle-kit and Expo's loader all strip it. A parser
// that keeps it turns a documented template line
//
//   DATABASE_URL=   # Neon pooled string: postgres://USER:PASS@host/db
//
// into a 275-character "connection string" starting with `#`, and every
// consumer dies with `TypeError: Invalid URL` from the postgres driver.
//
// A `#` starts a comment only at the start of the value or after whitespace,
// so an unquoted password like `pa#ss` survives. If a value genuinely contains
// a space followed by `#`, wrap it in quotes.

/** Parse KEY=VALUE lines: optional `export` prefix, optional quotes,
 *  trailing `# comments`. Blank values are omitted (so `KEY=` falls through
 *  to a default / a missing variable, which is what the templates intend). */
export function parseEnv(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!;
    const rawValue = m[2]!;

    let value: string;
    const quoted = rawValue.match(/^\s*(["'])(.*?)\1\s*(?:#.*)?$/);
    if (quoted) {
      value = quoted[2]!;
    } else {
      const hash = rawValue.search(/(^|\s)#/);
      value = (hash >= 0 ? rawValue.slice(0, hash) : rawValue).trim();
    }

    if (value === '') continue;
    out[key] = value;
  }
  return out;
}
