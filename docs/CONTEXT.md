# Choply Domain Model — Glossary

> Canonical project vocabulary. No implementation details.

## Core Principle

**Copy-based, attribution-rich.** Everything that crosses a context boundary (personal → workspace, user → user, session → library) is copied, with provenance recorded in citations. The library Recipe is immutable except by explicit user action.

**References are provenance, not dependencies.** Any reference to another artifact (a fork's `parent_recipe_id`, a session's `link_id`, a copy's citation) records *where it came from* — never a live dependency. The referenced thing's deletion, revocation, or removal never cascades; it leaves visible residue (a tombstone, an "unavailable" state).

**E2E protects bodies, per holder.** Recipe bodies, transcripts, working copies, and session envelopes are end-to-end encrypted; names and metadata are server-side by design (titles appear in `preview_blob` to unauthenticated viewers; memory triples store recipe names for recall — the same fact, two shapes: calendar entries fetch names from the vault, memory stores them). Key loss kills the content class *for the holder*: workspace content is under the workspace key, recipients' copies under their keys, post copies public-envelope. Everything else survives; recovery (the 64-digit phrase) restores the class for the holder. Workspace re-entry after key loss is an Owner/Admin re-grant (the key-admin role), pending the rotation/exit work.

---

## Recipe

A user's saved cooking instruction set: title, ingredients, steps, timers, servings, cuisine/course/diet tags, media, source attribution, optional nutrition.

- **Identity:** `(owner, identity_key)` where `owner` is a user, a workspace, or a community post (mutually exclusive), and `identity_key` is the canonical source URL (for imports) or a content fingerprint (for manual/voice/AI-derived recipes). Scope is per-owner, not global.
- **Source (`source`):** the acquisition channel. `derived` is the only source the product itself creates (a session fork); every other value — `manual`, `voice`, `social_import`, `ai_discovery`, `community` — is external acquisition. A community add is a `community` copy, not a `derived` Recipe: no working copy, no session, no substitution log, no parent to chain.
- **Citations (`citations[]`):** provenance records — URL, title, site, thumbnail for `social_import`/`ai_discovery`; original author and original recipe IDs for shared/community/derived copies.
- **Multi-hop lineage:** resolves through the citations chain (a community post of a session fork cites the original). `parent_recipe_id` stays single-hop, session-fork-only linkage.
- **Immutability:** a library Recipe is never mutated by a Cooking Partner session. Substitutions during a session live in the session working copy only.

## Proposal (the pattern)

A draft awaiting explicit acceptance — the system's shape for every artifact that needs a human's yes. One instance per artifact type; instances are never forced into one entity:

- **Recipe Proposal** — a structured recipe surfaced inside AI Discovery chat (see Discovery Chat for its lifecycle: statuses, variants, recovery, retention). **Not** a Recipe until added to the library.
- **Improvement diff** — the Recipe Improvement Agent's accept/reject proposal. Accepting is explicit user action; the agent never edits on its own.
- **Purchase cart** — the Shopping Agent's confirm-the-delta proposal. Confirmation shows the changes, not just a total.
- **Calendar series** — the Event Planning Agent's draft plan: per-day entries, servings, recipe references, prep-day vs cook-day. Confirmation is one action on the *whole visible plan* with edit-before-accept, never a summary. An unconfirmed series follows the Discovery Proposal lifecycle (retention, inbox, recovery) — a silently expired plan is lost intent, not a stale draft. The plan's rationale (guests, diets, why these recipes) survives acceptance, attached to the series or memory. Confirmed entries are ordinary calendar entries — drift fingerprints, inventory re-check, and shells all apply; the series creates no calendar hierarchy.

## Cooking Partner Session

A live voice (+ optional camera) AI session bound to one Recipe. Contains a session-scoped working copy, a task list, timers, substitutions, and a session summary.

- **Substitutions:** logged in the session record, not written back to the library Recipe.
- **Fork on opt-in:** at session end, the user may save the working copy as a new `derived` Recipe with `parent_recipe_id` set to the original. Forks land in the **user's personal library by default**; saving into a workspace is an explicit action that creates a workspace-owned copy.
- **Who may fork:** in a cook-together session, any participant may fork the shared working copy at any save-instant. Each fork counts against the forker's own plan caps, never the host's.
- **Host's end right:** ending/completing the session is the host's alone and governs the **canonical record** — end-state, full substitution log, memory write, pantry decrement. It is not a veto on participants' forks; forks are independent from the moment of save.
- **No host promotion (v1):** if the host drops, the session survives until auto-end; participants may leave at any time and their forks are already safe. Host promotion is deliberately not decided.

## Derived Recipe

A Recipe with `source: derived`, created from a Cooking Partner session's working copy. Chains to its parent Recipe via `parent_recipe_id`.

- **Fork snapshot:** a fork captures the working copy + substitution log at the **save-instant**, plus `parent_recipe_id` and `session_id`. It stands alone — a library recipe, not a session pointer. It must remain complete even if the session record later diverges or aborts, and its substitution log may differ from the session's final log.

## Ingredient (canonical, system-wide)

The shared dictionary of cooking ingredients: id, default name, localized names per language, nutrition-per-100g, allergens, density (for unit conversion).

## IngredientAlias (per user)

A user's preferred name for a canonical Ingredient. Multiple aliases can resolve to one canonical ID.

An alias string resolves to **at most one canonical at resolution time** — ambiguity is resolved by ask-once-and-remember (the choice is global per alias string; splitting "cream" into "baking cream" / "savory cream" aliases is the documented escape hatch, not per-course context resolution), never by silent selection. Identity is the no-guess case because everything hangs off the canonical ID — pantry decrement, allergens, nutrition, localization — and a wrong identity silently corrupts all four; a wrong quantity corrupts one.

- **Resolution paths:** interactive (manual entry — ask immediately, surfacing allergen-relevant canonicals first) and deferred (AI/voice pipeline — flag the line unresolved and batch-confirm at the review step; never guess silently to avoid friction).
- **Language scoping:** ambiguity is checked against the user's active language before asking, so cross-language collisions never fire the dialog.

## RecipeIngredientLine

A line in a Recipe's ingredients list: ingredient_id, quantity, unit, group_header (optional), note (optional).

## PantryItem

A stocked ingredient entry: ingredient_id, quantity, unit, quality/grade, mfg_date, expiry_date, location.

- **Ownership:** Pantry follows Recipe ownership — either `owner_user_id` (personal pantry) or `owner_workspace_id` (workspace pantry). Mutually exclusive.

---

## Workspace

A shared context (household, hotel, restaurant) owning its copies, pantry, calendar, memory, and threads.

- **Roles:** Owner (transfer, billing, key admin), Admin (member management), Editor, Member (cook and manage own bookings only). Home workspaces use fixed Owner/Member; Team+ allows custom role bundles; Enterprise adds org-level roles.
- **Ownership transfer** (decided inline, ADR-0008): requires the Owner's re-auth; transfers role, billing, and key-admin envelope in one transaction.
- **Sole-Owner exception** (decided inline, ADR-0008): a sole Owner of a workspace with no other members may delete their account, soft-deleting the workspace alongside; otherwise account deletion is blocked until ownership transfers.
- **Timelines** (decided inline, ADR-0008): workspace deletion is a 7-day soft-delete (restorable by the Owner) then a hard purge — a different entity and timeline from the 30-day account-deletion SLA (see Memory); both coexist.
- **Key admin** (resolved, ADR-0010): Owner/Admin is the key admin — rotation orchestration and re-entry re-grant. See the member-exit rules below.
- **Member exit** (decided inline, ADR-0010): on exit/removal the server immediately stops serving the leaver any workspace blob (membership is plaintext metadata), and the workspace key rotates **forward-only** — new content is sealed from the leaver, history stays accepted-as-read under the old key. Exit copy is mandated: *"you keep what you knew; you get nothing new."*
- **Re-entry** (decided inline, ADR-0011): a recovered keychain re-enters **self-service** (the phrase restores the identity keypair — no re-grant, no audit, the workspace never learns). Total identity loss means re-adding as a new identity via an Owner/Admin **re-grant**, which restores the full workspace archive and is audited distinctly from new membership. Owner identity loss is the named blind spot — support-mediated succession is out of v1 scope.

## Workspace Recipe Ownership

When a user adds a recipe to a workspace library, the system creates a **copy** owned by the workspace. The user's personal copy is unaffected.

- **Creator attribution** is preserved in `citations[]`.
- If the creator leaves the workspace, the workspace's copy remains.
- If the user downgrades and loses workspace access, their personal copy is still theirs.
- RBAC applies to the workspace-owned copy.

The reverse direction is symmetric: adding a workspace recipe to a personal library creates a personal copy with a citation back to the workspace source. Personal entries are never references that die with workspace access.

---

## Contexts (personal vs workspace)

The system distinguishes two contexts:

- **Personal context** — owned by a user. Personal library, personal pantry, personal calendar.
- **Workspace context** — owned by a workspace. Shared library, shared pantry, shared calendar.

A Recipe or PantryItem belongs to exactly one context.

**Pantry lookup priority** (configurable per workspace): workspace pantry first, then personal pantry.

**Post-cook decrement:** decrement the pantry that matches the session's context (personal if the session started from a personal recipe; workspace if started from a workspace recipe). The decrement subtracts what was *actually used* — the post-substitution working copy — since the pantry tracks physical reality. In a cook-together session, the host's context pantry is decremented; participants' pantries are untouched.

---

## Calendar Entry

A planned cook on a date: calendar_entry references a Recipe by id plus a serving count. Does **not** snapshot the recipe content.

- **Recurrence:** single entry with an RRULE plus materialized exception rows for individual overrides (skipped, moved, modified servings).
- **Inventory re-check:** runs at booking time and again at each reminder fire. Flags missing / insufficient / expiring ingredients.
- **Recipe-drift warning:** if the underlying Recipe's content fingerprint has changed substantially since the booking, the user is warned. *Substantial* = ingredients line added/removed, any line's quantity moved by ≥20%, or step count changed. Metadata-only changes (title, tags, media, servings) don't warn. The fingerprint is captured on the calendar entry at booking time — a fingerprint is not content, so this doesn't violate "does not snapshot the recipe content."
- **Recipe deletion:** entries survive as **shells** — the date and servings stay, the entry shows a "recipe unavailable" state and lets the user re-point it to another recipe or delete it. Deletion never cascades to calendar entries: the calendar is a reference (no snapshot, no copy), and a cascade would destroy the user's booking intent as collateral.

## Share Link

An external sharing artifact for a Recipe.

- **`preview_blob`:** title, photo, summary, first-step teaser. Encrypted to a key embedded in the URL fragment (never sent to server). Renders the unauthenticated share-link viewer.
- **`content_blob`:** full ingredients + steps + timers. Encrypted to the owner's key and each authorized recipient's public key.
- **Permissions:** `view`, `view-and-cook`, `co-edit`.
- **Co-edit = propose-back:** a co-editor edits their own working copy (a derived Recipe) and proposes changes to the owner; the owner's library Recipe changes only when the owner explicitly applies them. Co-edit never mutates the owner's Recipe directly — preserving "immutable except by explicit user action" across third parties.
- **Lifecycle:** `expiry` and `revoked_at` fields. Recipients added/removed by rotating the recipient list on `content_blob`.
- **Three separate controls (the door, the door-keeper, the room):** (1) *Revoke the link* — stops new joins only; existing `participants[]` keep cooking. (2) *Remove a recipient from the link* — kills only that person's door; if they're in `participants[]` they're still in the session, and eviction requires removing them from `participants[]` and rotating the envelopes without them. (3) *End the session* (host-only) — the actual eviction of everyone. A combined "stop sharing and end session" affordance is UX wiring of two existing controls, not a new rule.
- **`link_id` on the session is provenance, not a live dependency:** the session remembers which door it came through; revoking or expiring the link never aborts a live session.
- **No Choply account:** recipient sees only the `preview_blob` + "Sign up to cook this" CTA.
- **Cook-together session:** one session shared by multiple participants, readable by each for the cook's duration. Cook-together is *always* link-scoped — one access vehicle, no second session type. A workspace invite is sugar over the same path: the host's client resolves the invitee's public key, materializes the same link-scoped session, and adds them to `participants[]`.

---

## Cooking Partner Session (state model)

A live cooking session's authoritative state is split between client and server:

- **Server (canonical, minimal):** session_id, participants[] (user IDs, one row flagged as host), recipe_id, current_step_index, status (`active` | `paused` | `completed` | `aborted` | `error`), started_at, ended_at, derived_recipe_id (nullable), link_id (nullable).
- **Client (rich, encrypted):** decrypted working copy, full transcript, raw vision frames, pending task list, active timers.
- **Host invariant:** the host is one row of `participants[]`, flagged — never a separate identity. `owner ∈ participants` always holds.
- **Plaintext scope:** "server never sees plaintext" is scoped to recipe/ingredient/procedure content. Metadata — participant IDs, step index, status — is not content and may live on the server (this deliberately lets the server answer "who's cooking" for activity feeds).
- **Joining:** the link alone grants *view*. *Joining* requires membership in `participants[]`, granted by the host (or a join request the host approves). The link never bypasses the participant list.
- **Re-encryption:** the server never holds keys. The host's client re-encrypts the session key / working copy to each new participant; the server stores the per-participant envelope.
- **Resumption:** client persists an encrypted local snapshot on app kill. On reopen, client first tries offline resume from local snapshot; if it can reconnect, it pushes the snapshot up and reconciles against the server's `current_step_index` (server wins on conflict).
- **Cross-device resume:** any participant may resume the session on any device that has synced *their own* E2E keychain (each decrypts only their own envelope). The host alone may end the session.
- **Auto-end:** 30s after final task completion if no user action.

---

## Discovery Chat (threads + Proposals)

- **Threads:** each new discovery goal is its own thread ("tonight's dinner," "Diwali menu"). Threads are individually retainable/deletable.
- **Context:** threads are context-bound like recipes and pantry — personal threads and workspace threads. A workspace thread is shared; its Proposals are visible to workspace members.
- **Proposal:** a first-class entity with own id, status (`pending` | `added` | `discarded` | `superseded`), parent_proposal_id (for variants).
- **Variants:** each "make it vegan" / "halve the recipe" creates a new Proposal with `parent_proposal_id` set to the original. The thread shows a tree.
- **Recovery of discarded Proposals:** surfaced via thread history, filterable as a Proposals inbox view across all threads.
- **Retention:** per plan — 7d Free / 1y Pro / unlimited AI Pro+ / WS policy / custom Enterprise. Retention is determined by the thread's context: workspace threads follow the workspace policy regardless of the creator's plan; personal threads expire at the user's most permissive personal bound.

---

## Memory (long-term recall)

- **What is remembered:** successful and aborted Cooking Partner sessions; rated recipes; user-pinned items. Skipped/cancelled sessions excluded by default. Rating is the light form of pinning (rated recipes are remembered by default); pinning is the explicit form for items that can't be rated — Recipes and session summaries.
- **Pinned items:** a user may pin Recipes and session summaries. Pinning is an explicit override of the *defaults* only: it overrides automatic exclusions (skipped/cancelled sessions, un-rated items), but never overrides plan retention bounds (pinning is a content-policy override; retention is a plan boundary — a pinned item still expires with the plan) and never overrides explicit deletion ("delete all my memory" and per-event hard delete kill pinned items too). Pin scope follows memory scope — personal or workspace, with workspace policy able to restrict pinning.
- **Representation:** hybrid — structured triples ("user cooked Butter Chicken on 2024-11-12 with chocolate substitute") plus embedding vectors for fuzzy similarity recall. Embeddings reference the triple store.
- **Scope:** per-user memory (personal) and per-workspace memory (shared among workspace members). Separate indices.
- **Surfaces:** Cooking Partner always has Memory context. Discovery chat reads Memory only with user consent. Manual create / pantry ops do not surface Memory proactively.
- **Agent memory access — boundedness split:** agents follow the same boundary as Cooking Partner vs Discovery, not a separate "user-initiated" rule. Bounded, context-bound agents — Shopping, Recipe Improvement, Nutrition Coach, Kitchen Management (the task names its object) — read Memory implicitly as task context, no dialog. Open-ended agents — Event Planning, Learning Agent — are Discovery-shaped and require explicit consent like Discovery chat. **Budget Agent is the boundary case:** the bounded form ("is this recipe in my ₹500 dinner budget?") is implicit-class; the open-ended form ("review my monthly food spend") is explicit-class — pick per implementation, and do not let it flip-flop between docs. Scope follows the task's context (personal vs workspace).
- **Cook-together memory:** a session writes two records — the canonical session record in the session's context memory (workspace memory for workspace sessions, host's personal otherwise), plus a light entry in each participant's personal memory ("cooked X with N others, date, outcome"). Workspace members get both; share-link guests get only the light entry. The light entry is what makes "everything I've cooked" a single personal timeline.
- **Automatic, consent-free:** participant light entries are recorded without a consent prompt — the same class of action as solo-session recording. Skipped/cancelled exclusion guards ambient noise; per-event hard delete and "delete all my memory" are the backstop. This is by design, not a bug to "fix" with dialogs.
- **Workspace leak knob:** a light entry carries the recipe name, which exits the workspace for out-of-workspace participants. Workspace policy may strip the name ("cooked a workspace session") or suppress the entry entirely; the default keeps the name (recall is the purpose).
- **Roster privacy:** light entries name nobody but the owner ("with N others"). Naming another person is the user's explicit choice, never automatic.
- **Light entries are ordinary memory records:** pinnable under the pinning rules — pinning overrides exclusions, not retention or deletion.
- **Forgetting:** per-event hard delete on user request; account-level "delete all my memory" supported; 30-day account-deletion SLA applies to memory too. Embeddings are soft-deleted (regenerable from remaining triples).

---

## Community

Public, in-app only (a community channel page inside the app — not an external social network). Recipes enter the library from it with `source: community` (an acquisition channel — see Recipe).

- **Channel / Post:** a Channel is a topic space (public or private, with owners and moderators); a Post is a channel item — recipe post (owns a community copy of a Recipe), photo+text, question, or cook-along event.
- **Recipe post copy:** publishing a recipe creates a **community copy owned by the post** — a publish-time snapshot (recipe, attribution, creator). Editing or deleting the library recipe never touches the post; "update post" is an explicit re-publish of the current library copy, one direction (library → post), never edited in place. The post copy is a public surface (publishing already requires decrypt-and-publish), not vault-encrypted — its envelope follows the public-surface pattern (URL-fragment key; server never sees plaintext).
- **Ownership is the takedown boundary:** the tombstone reaches the post and everything *owned by the post* — and nothing owned by users. That makes moderation takedowns precise: platform action stops at the ownership line.
- **Cook-along event:** a post that publishes a link-scoped cook-together session — the same session model (host-starts, link-joins, host-ends), never a new session type. Host = poster; the post *is* link publication; the schedule lives on the post, not the session.
- **Interactive room cap:** a bounded number of participants (8–12) are interactive (can talk, substitute); everyone else follows via the link's view tier. This is the existing view ≠ join distinction at scale, not a second session type.
- **Publicity inheritance:** a session inherits the publicity of the post it's published in. The Q17 leak knob is scoped to **non-public content only**: for a public cook-along the recipe and the working copy are public by inheritance (including live substitutions), so viewer-facing state needs no encryption-for-non-secrets — the server still never sees plaintext.
- **Workspace gate:** a cook-along can only be posted from a recipe the poster may publish publicly — the existing community-publishing gate (workspace content never appears in community by default) transfers unchanged; the session inherits the gate of its post.
- **Memory:** cook-along participants get light entries like any participant; no knob is needed — the recipe name *is* the post.
- **Moderation takedowns:** removing a post never touches library copies of it — the copy doctrine is architecturally forced here (library copies are encrypted under the user's keys; the platform can only act on the community surface and metadata). The citation becomes a tombstone ("attribution, not dependency"). Already-copied recipes from a *dangerous-content* post (unsafe canning, raw-milk cures) get a **flagged content** state: a library badge that also rides into the Cooking Partner session context and the calendar re-check surface. The flag blocks community re-publication and re-acquisition from the tombstoned post; it never blocks local use, editing, or private sharing.
- **Appeals:** if a post's removal is overturned, the tombstone lifts and re-acquisition reopens. Deliberately not decided — the doctrine is indifferent either way.

---

## Agent

A scoped, tool-using AI worker. The product defines a fixed family — Shopping, Nutrition, Budget, Learning, Recipe Improvement, Event Planning, Kitchen Management — each a distinct worker with its own surface, not a mode of one assistant.

**Recipe Improvement Agent:** proposes concrete recipe improvements as an accept/reject diff (FR-4.6). It reads session summaries and substitution logs. Accepting a diff is explicit user action, consistent with recipe immutability — the agent never edits a recipe on its own.

**Shopping Agent:** drafts a cart from a session's needs / pantry gap and purchases via the user's linked shopping accounts. Auto-buy means the agent does the legwork (search, compare, substitute, cart) — never the last human check:

- **Purchase confirmation is mandatory:** the explicit-action rule extends to money; a purchase is the most irreversible state change in the system, and its confirmation is the money-side analog of accepting a diff — not a carve-out.
- **Confirm the delta:** the confirmation shows what changed vs the requested need (swaps, additions) with unit prices and the final total — not just a total.
- **Quotes expire:** a confirmed quote is a time-boxed snapshot; if the total changes materially between quote and confirm, the purchase aborts and re-quotes. Never charge more than was shown.
- **Standing authorization is scoped:** per-purchase ceiling and per-period cap, user-set and plan-bounded.
- **Workspace purchases may confirm by another person:** requester drafts, budget-holder / kitchen manager confirms — an approval chain, not only self-confirm.
- **Duplicate suppression:** the agent consults Memory before drafting, so a stock-up run doesn't re-buy recent purchases.
- **v1 is confirm-always.** Threshold auto-buy (auto-purchase under a small cap with standing auth) is deliberately not decided — an explicit future decision.
