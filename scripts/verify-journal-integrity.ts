// Verify the Drizzle journal is complete and correctly ordered, and that every
// journaled migration has a backing SQL file. (Full `drizzle-kit migrate`
// against stock embedded PG is not possible here: the baseline 0000 references
// pgvector's `vector` type, which embedded PG does not ship — a pre-existing
// environment constraint unrelated to the journal. The journal SQL application
// order is exercised by the vaultRecovery integration suite's own 14-file runner.)
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const journal = JSON.parse(readFileSync(resolve('packages/db/drizzle/meta/_journal.json'), 'utf8'));
const entries = journal.entries;

// The expected journal is derived from the files on disk, not from a hand-typed
// list. The typed list this replaces stopped at 0034 and silently went stale:
// migrations 0035–0037 were added to the journal and to `drizzle/`, but the
// check kept reporting "exact expected order: false" and exited 1, so a check
// meant to catch journal damage was instead reporting damage that did not exist
// (and therefore could no longer catch real damage either).
//
// The integrity property is still the same and still meaningful: the journal
// must list EVERY `drizzle/*.sql` file, exactly once, in the same order as the
// zero-padded filenames, with strictly ascending `when` timestamps.
const files = new Set(
  readdirSync(resolve('packages/db/drizzle'))
    .filter((f) => f.endsWith('.sql'))
    .map((f) => f.slice(0, -4)),
);
const expected = [...files].sort();
const tags = entries.map((e: { tag: string }) => e.tag);
const idxSeq = entries.map((e) => e.idx);
const okContiguous = idxSeq.every((v, i) => v === i); // 0..13
const okOrder = JSON.stringify(tags) === JSON.stringify(expected);
const okFiles = tags.every((t) => files.has(t));
const okWhen = entries.every((e, i) => i === 0 || e.when > entries[i - 1].when);
console.log('entries:', entries.length);
console.log('contiguous idx (0..N):', okContiguous);
console.log('exact expected order:', okOrder);
console.log('every tag has a backing SQL:', okFiles);
console.log('when timestamps ascending:', okWhen);
if (!(okContiguous && okOrder && okFiles && okWhen)) process.exit(1);
console.log('JOURNAL INTEGRITY OK');
