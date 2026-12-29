# One Cooking Partner: acting agents

Builds on `2026-12-26-agentic-features.md`. One partner, many capabilities. Every capability reads state, proposes actions that are tools, applies them by tier, checks what was written and can be undone.

**Tiers.** Read: automatic. Reversible write: automatic with undo (a routine can be set to ask first). Delete or order: explicit confirm, role-gated in workspaces.

**Constraints.** No model call is required by any capability (free-text goals and receipt photos may use a cheap model). Vault recipes are never read. No silent buying. No medical claims.

## Tasks
- [x] P01 Guardian: diet profiles (Jain, satvik, vrat, halal, vegan), per-member rules, split-the-portion, local ingredient names, never-miss tests
- [x] P02 Action core: tool tiers and permissions, choices on a card, auto-apply, verify, audit
- [x] P03 Planner with constraints and replanning
- [x] P04 Pantry-to-Plate: 3 choices, reserved stock, money saved
- [x] P05 Shopping agent: cart from the plan, already-have, running-out forecast
- [x] P06 Import: duplicates become versions, diet tags, unit hints, own-words steps
- [x] P07 Debrief after cooking; live tools for shopping list and next-time notes
- [x] P08 Nutrition, budget and receipt scan
- [x] P09 Learning and taste recall
- [x] P10 Events: diet rules, shopping split, tasks for members, timeline
- [x] P11 Kitchen ops: stations, par levels, waste, handover, purchase order
- [x] P12 Goal box routes to the right capability
- [x] P13 Database, routes, jobs
- [x] P14 App screens
- [x] P15 Full checks

## Not buildable without outside services
Price-drop watch, brand substitution and vendor quote comparison need a price provider. Auto-translation is out of scope.
