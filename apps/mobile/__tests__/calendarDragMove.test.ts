// P2-27 — FR-5.1 "drag to move".
//
// The gesture is deliberately additive, and that is the part worth pinning:
//
//   empty cell, tap            -> books (grid must NOT claim the responder)
//   occupied cell, tap         -> opens the move sheet (unchanged behaviour)
//   occupied cell, drag+drop   -> opens the move sheet pre-filled at the target
//   drop on the source cell    -> no-op, not a move onto itself
//
// The last property is the important one: a completed drag never commits a move
// by itself. The calendar screen opens its scope sheet instead, because a
// recurring series dragged one cell would otherwise silently rewrite every
// following occurrence.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const picker = read('apps/mobile/components/MealSlotPicker.tsx');
const screen = read('apps/mobile/app/(tabs)/calendar.tsx');
const route = read('apps/api/src/routes/calendar.ts');
const migration = read('packages/db/drizzle/0024_calendar_exception_slot.sql');

describe('the grid claims the gesture only from an occupied cell', () => {
  it('refuses to start on an empty cell, so booking still works', () => {
    expect(picker).toMatch(/if \(schedule\[cell\.date\]\?\.\[cell\.slot\] == null\) return false/);
  });

  it('refuses outside any cell (the label gutter and header)', () => {
    expect(picker).toMatch(/if \(bodyY < 0 \|\| rowH <= 0\) return null/);
    expect(picker).toMatch(/if \(x < LABEL_W\) return null/);
  });

  it('a drag past the threshold switches from tap to drag', () => {
    expect(picker).toMatch(/const DRAG_THRESHOLD = 6/);
    expect(picker).toMatch(/dragging\.current = true/);
  });
});

describe('a release does exactly one of two things', () => {
  it('a drag calls onDropMove with source and target', () => {
    expect(picker).toMatch(/if \(moved && to && \(to\.date !== from\.date \|\| to\.slot !== from\.slot\)\)/);
    expect(picker).toMatch(/onDropMove\?\.\(from, to\)/);
  });

  it('a tap replays onPick, so tap-to-move is unchanged', () => {
    expect(picker).toMatch(/else if \(!moved\) \{\s*onPick\?\.\(from\.date, from\.slot\)/);
  });

  it('dropping a cell onto itself is not a move', () => {
    // Guards against a no-op drop that still opens a sheet at the same place.
    expect(picker).toMatch(/to\.date !== from\.date \|\| to\.slot !== from\.slot/);
  });

  it('terminating a gesture clears the drag state', () => {
    expect(picker).toMatch(/onPanResponderTerminate/);
  });
});

describe('the calendar screen confirms before committing', () => {
  it('a drop selects the target instead of calling the move endpoint', () => {
    expect(screen).toMatch(/const onDropMove = useCallback/);
    // It sets the sheet state and stops there.
    expect(screen).toMatch(/setMoveId\(existing\.id\);[\s\S]{0,240}setPlanDate\(to\.date\);[\s\S]{0,120}setMoveSlot\(to\.slot as Slot\);/);
    const fn = screen.slice(screen.indexOf('const onDropMove'), screen.indexOf('const refresh = ('));
    expect(fn).not.toMatch(/moveCalendarEntry\(/);
  });

  it('the move itself carries the scope and occurrence date', () => {
    expect(screen).toMatch(/scope: isSeriesMove \? moveScope : 'this'/);
    expect(screen).toMatch(/occurrenceDate: moveOccurrence/);
  });

  it('recognises a series by the composite id the list route mints', () => {
    expect(screen).toMatch(/const isSeriesMove = moveId != null && moveId\.includes\('~'\)/);
    expect(screen).toMatch(/moveId\.slice\(moveId\.indexOf\('~'\) \+ 1\)/);
  });

  it('offers this / following / all only for a series', () => {
    // The scope row is conditional; the rest of the sheet is not.
    const pickerBlock = screen.slice(screen.indexOf('{isSeriesMove ? ('));
    expect(pickerBlock.slice(0, 600)).toMatch(/MOVE_SCOPES\.map/);
    expect(screen).toMatch(/const MOVE_SCOPES: MoveScope\[\] = \['this', 'following', 'all'\]/);
  });
});

describe('the server honours every scope', () => {
  it('splits the composite id, which the old route did not', () => {
    // Without this, a recurring occurrence id (`uuid~date`) was compared to a
    // uuid column and Postgres raised invalid input syntax — a 500 on every
    // recurring drag.
    expect(route).toMatch(/const tilde = rawId\.indexOf\('~'\)/);
    expect(route).toMatch(/const entryId = tilde === -1 \? rawId : rawId\.slice\(0, tilde\)/);
  });

  it('a one-off entry is moved outright and scope is not honoured', () => {
    expect(route).toMatch(/if \(!entry\.recurrenceRule\) \{/);
  });

  it("scope 'all' shifts the anchor by the same day delta", () => {
    expect(route).toMatch(/body\.scope === 'all'/);
    expect(route).toMatch(/shiftIsoDate\(entry\.date, delta\)/);
  });

  it("scope 'following' truncates the series and starts a new one", () => {
    expect(route).toMatch(/body\.scope === 'following'/);
    expect(route).toMatch(/withUntil\(entry\.recurrenceRule!, until\)/);
    expect(route).toMatch(/recurrenceParentId: entry\.id/);
  });

  it("scope 'this' writes a moved exception carrying the slot", () => {
    expect(route).toMatch(/kind: 'moved',\s*movedToDate: body\.date,\s*movedToSlot: body\.slot,/);
  });

  it("a repeated move of one occurrence replaces, not duplicates", () => {
    expect(route).toMatch(/onConflictDoUpdate/);
  });

  it('the list route projects the moved slot back out', () => {
    expect(route).toMatch(/ex\?\.kind === 'moved' && ex\.movedToSlot \? ex\.movedToSlot : r\.slot/);
  });
});

describe('the schema can express a slot change', () => {
  it('0024 adds the column the exception table was missing', () => {
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS moved_to_slot varchar\(10\)/);
  });

  it('constrains it to bookable slots', () => {
    expect(migration).toMatch(/'breakfast', 'lunch', 'dinner', 'snack'/);
  });

  it('permits NULL, so existing skipped/modified rows are untouched', () => {
    // A bare IN (...) would reject NULL and break every non-move exception.
    expect(migration).toMatch(/moved_to_slot IS NULL OR moved_to_slot IN/);
  });

  it('the shared validator accepts the new fields', () => {
    expect(read('packages/shared/src/schemas/requests.ts')).toMatch(
      /scope: z\.enum\(\['this', 'following', 'all'\]\)\.default\('this'\)/,
    );
  });
});
