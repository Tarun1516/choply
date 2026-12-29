# Agentic features implementation plan

> Execution: inline (superpowers `executing-plans`). The request was to plan, create tasks, then code.

**Goal:** Eleven agent features in Choply that notice, prepare a card, and act only on Approve, with Undo.

**Architecture:** Pure decisions live in `packages/shared/src/automations` (tested without a database).
Loading data and applying or undoing actions live in `packages/db/src/automations.ts`.
The API exposes `/v1/automations`; a Trigger.dev job runs enabled routines. Both use the same two libraries.

**Borrowed from OpenMausBot:** routines on a schedule or an app event, created by typing what you want,
arriving switched off, with approval cards, pause, run now and a visible history.

**Spec:** `requirements/plain_requirements.md`

## Global constraints
- Code does quantities, timing, stock and money. No AI call is needed for any card.
- Allergies are checked in code before a card is saved.
- No invented prices.
- At most one routine notification a day per person.
- A routine is off until the person turns it on.
- A failed agent run costs nothing.
- Every new table has row level security and cascades on account deletion.

## Review focus
1. Approve tapped twice: the actions apply once.
2. Undo after the person changed the same pantry row: their change is not overwritten.
3. A recipe containing a listed allergen is never suggested.
4. Empty pantry or no saved recipes: a plain message, not an empty card.
5. One person can never read or approve another person's card.

## Files
- `packages/shared/src/automations/{types,match,builders,routines,mealSchedule,whistle}.ts`
- `packages/db/src/schema/automations.ts`, `packages/db/drizzle/0057_automations.sql`, `packages/db/src/automations.ts`
- `apps/api/src/routes/automations.ts`
- `apps/workers/trigger/automations.job.ts`, `apps/workers/agents/audioBridge.ts`
- `apps/mobile/lib/automationsApi.ts`, `apps/mobile/app/agents/*`, `apps/mobile/app/pantry/cook.tsx`

## Tasks
Phase 0, repair
- [x] T01 Agent run screen: no crash, readable answer, correct status
- [x] T02 Retired AI models replaced
- [x] T03 Community safety check holds a post when the check fails
- [x] T04 Failed agent runs are not counted
- [x] T05 Meal Plan Optimizer limit for Team and Enterprise

Phase 1, logic (tests first)
- [x] T06 Ingredient matching and allergy check
- [x] T07 Cook From Pantry, Use It First, Week Planner
- [x] T08 Pantry Keeper, Prep Watch, Recipe Inbox
- [x] T09 Host Helper, Cook's Note, Weekly Recap, Kitchen Shift
- [x] T10 Routine schedules and "type what you want" parsing
- [x] T11 Dinner at 8 scheduler
- [x] T12 Whistle detector

Phase 2, server
- [x] T13 Tables, access rules, migration
- [x] T14 Load, apply, undo
- [x] T15 API routes, tested end to end on real Postgres
- [x] T16 Scheduled job
- [x] T17 Whistle events during a voice session

Phase 3, app
- [x] T18 Agents screen: waiting cards, routines, type-to-automate
- [x] T19 Cook From Pantry screen and pantry entry point
- [x] T20 Dinner at 8 screen with timeline and alerts
- [x] T21 Host, Cook's Note and reply screens
- [x] T22 Full checks and browser screenshots

## Needs a person (cannot be done from here)
- Record real cooker whistles and check the detector against them.
- Ask households whether Dinner at 8 is wanted.

## Not in this pass
- Several recipes inside one live voice session.
- Removing the old agent screens.
- Translating new text into all languages (English shows until translated).

## Interfaces
`types.ts`: `AutomationContext` (today, recipes, pantry, calendar, dietary, collections, cooked, waste, spend),
`CardDraft {kind,title,summary,lines,actions,dedupeKey}`,
`CardAction` = `calendar.add | shopping.add | pantry.set | folder.add | task.create`.
Builders have the shape `(ctx, input) => CardDraft | null`.
