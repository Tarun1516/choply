# Choply — Data Model & Database Schema

> **Canonical schema** for the Choply platform. PostgreSQL 16 on **Neon** (pooled `DATABASE_URL`; reconciled from Neon-hosted — `adr/0013-rls-session-variable.md`), Drizzle ORM migrations, **RLS on every table**. _(Drift note — reconciled: this document's `###` table sections cover 52 relations; the implemented schema carries **86** `pgTable` definitions (re-counted 2026-11-28). The extras are additive features named in prose in this handbook, `docs/adr/`, or shipped product modules (budget_entries, budget_settings, calendar_exceptions, channel_bans, co_edit_proposals, collection_recipes, cook_along_events, cook_together_messages, cook_together_participants, eval_history, follows, likes, reports, shopping_cart_items, team_tasks, user_blocks, workspace_dek_envelopes, workspace_key_rotation_log, creator_profiles, creator_products, creator_purchases, creator_earnings, heirloom_recordings, dietary_profiles, dish_cost_snapshots, savings_snapshots, technique_stats, session_compliance, substitutions, substitution_votes, organizations, organization_members, organization_outlets, recipe_vault_archives). All 86 are RLS-covered — `packages/db/__tests__/rls.test.ts` fails if any table lacks ENABLE ROW LEVEL SECURITY + policies.)_ Table names here are binding: `06-API-Specification.md` §0 maps API resources to these tables; `04-Architecture.md`, `09-AI-System-Design.md`, and `10-Security-RBAC-E2E.md` reference them. Schema changes require updating `06-API-Specification.md` §0 in the same PR.
>
> **Vault key naming reconciliation:** the security doc's concrete crypto tables — `user_public_keys`, `user_key_backups`, `recipe_key_envelopes` — are canonical. The API spec's §0 grouping labels `user_keys` / `vault_keys` refer to these three tables.

---

## 0. Conventions

- **IDs:** `uuid` primary keys, v7 (time-ordered), default `gen_random_uuid()`-compatible; exposed as strings in the API.
- **Timestamps:** `timestamptz` UTC everywhere. Every table has `created_at timestamptz not null default now()` and `updated_at timestamptz not null default now()` (trigger-maintained) unless marked ·noT·. They are omitted from per-table column lists for brevity.
- **Ownership:** personal-scope rows carry `owner_id uuid not null references profiles(id)`. Workspace-scope rows carry `workspace_id uuid not null references workspaces(id)` (and **no** `owner_id` except creator attribution columns).
- **Soft delete:** tables marked ⌫ have `deleted_at timestamptz` — queries filter `deleted_at is null` (enforced in views + RLS).
- **JSON:** `jsonb` for payloads, never `json`. All unstructured AI payloads validated by zod at the edge before insert.
- **Money:** integer minor units (paise) + `currency char(3) default 'INR'`.
- **RLS intent notation:** `S/I/U/D` = select/insert/update/delete; `self` = `owner_id = app_current_user_id()` (intent; the executable policies in `packages/db/rls/*.sql` use `app_current_user_id()` per `adr/0013-rls-session-variable.md`); `ws(role)` = member of `workspace_id` with at least that role; `svc` = service role only (workers/webhooks), no client access.
- Drizzle schema files live in `packages/db/schema/<domain>.ts`, one file per domain below; RLS in `packages/db/rls/*.sql` applied after each migration.

## 0.1 Domain map

| Domain | Tables | Serves |
|---|---|---|
| Identity | `profiles`, `user_settings`, `devices`, `notification_preferences` | Auth, F9 settings, push |
| Localization | `ingredients`, `ingredient_names` | F9.3 |
| Recipes | `recipes`, `recipe_ingredients`, `recipe_steps`, `recipe_media`, `recipe_versions`, `collections`, `collection_recipes` | F1, F10 |
| Imports | `imports`, `import_jobs`, `voice_notes` | F1 |
| AI Discovery | `ai_chats`, `ai_chat_messages`, `ai_proposals` | F2 |
| Cooking Partner | `partner_sessions`, `session_tasks`, `session_timers`, `session_events` | F3 |
| Agents & Shopping | `agent_runs`, `linked_accounts`, `shopping_carts`, `shopping_cart_items`, `autobuy_settings` | F4 |
| Pantry | `pantry_items`, `pantry_transactions` | F8 |
| Calendar | `calendar_entries`, `calendar_reminders` | F5 |
| Sharing & Vault | `share_links`, `cook_together_sessions`, `user_public_keys`, `user_key_backups`, `recipe_key_envelopes` | F6 |
| Workspaces | `workspaces`, `workspace_members`, `workspace_roles`, `workspace_invites`, `workspace_join_requests`, `workspace_audit_log` | F7 |
| Inbox | `inbox_items` | F7, notifications |
| Memory | `memories` (pgvector `embedding`) | F11 |
| Community | `channels`, `channel_members`, `posts`, `comments`, `likes`, `reports` | F12 |
| Billing | `plans`, `subscriptions`, `usage_counters`, `addon_purchases`, `billing_events` | PRD §8/§9 |

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    profiles ||--|| user_settings : has
    profiles ||--o{ devices : registers
    profiles ||--|| notification_preferences : has
    profiles ||--o{ recipes : owns
    profiles ||--o{ imports : initiates
    profiles ||--o{ voice_notes : records
    profiles ||--o{ ai_chats : starts
    profiles ||--o{ partner_sessions : cooks
    profiles ||--o{ agent_runs : invokes
    profiles ||--o{ pantry_items : stocks
    profiles ||--o{ calendar_entries : plans
    profiles ||--o{ share_links : creates
    profiles ||--o{ memories : accumulates
    profiles ||--o{ workspace_members : joins
    profiles ||--o{ channel_members : participates
    profiles ||--|| autobuy_settings : configures
    profiles ||--|| user_public_keys : publishes
    profiles ||--|| user_key_backups : backs_up
    profiles ||--o{ subscriptions : pays
    profiles ||--o{ usage_counters : meters

    ingredients ||--o{ ingredient_names : localized
    recipes ||--o{ recipe_ingredients : contains
    recipes ||--o{ recipe_steps : ordered_by
    recipes ||--o{ recipe_media : illustrates
    recipes ||--o{ recipe_versions : versioned
    recipes ||--o{ recipe_key_envelopes : encrypted_for
    ingredients ||--o{ recipe_ingredients : referenced_in
    collections ||--o{ collection_recipes : groups
    recipes ||--o{ collection_recipes : grouped_in

    imports ||--o{ import_jobs : processed_by
    imports |o--o| recipes : yields
    voice_notes |o--o| recipes : yields

    ai_chats ||--o{ ai_chat_messages : threads
    ai_chats ||--o{ ai_proposals : proposes
    ai_proposals |o--o| recipes : accepted_as

    partner_sessions ||--o{ session_tasks : tracks
    partner_sessions ||--o{ session_timers : runs
    partner_sessions ||--o{ session_events : audits
    partner_sessions }o--|| recipes : cooks

    agent_runs }o--o| shopping_carts : drafts
    shopping_carts ||--o{ shopping_cart_items : contains
    linked_accounts ||--o{ shopping_carts : checks_out_via

    pantry_items ||--o{ pantry_transactions : logs
    calendar_entries }o--|| recipes : schedules
    calendar_entries ||--o{ calendar_reminders : reminds

    share_links }o--|| recipes : shares
    cook_together_sessions }o--|| recipes : co_cooks
    recipes ||--o{ recipe_key_envelopes : grants

    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ workspace_roles : defines
    workspaces ||--o{ workspace_invites : sends
    workspaces ||--o{ workspace_join_requests : receives
    workspaces ||--o{ workspace_audit_log : records
    workspaces ||--o{ recipes : shared_library
    workspaces ||--o{ pantry_items : shared_pantry
    workspaces ||--o{ calendar_entries : shared_calendar

    channels ||--o{ channel_members : has
    channels ||--o{ posts : hosts
    posts ||--o{ comments : discusses
    posts ||--o{ likes : earns
    posts ||--o{ reports : flagged_by
    posts }o--o| recipes : publishes

    plans ||--o{ subscriptions : tier_of
    subscriptions ||--o{ billing_events : history
```

---

## 2. Identity domain

### `profiles`
1:1 with the IdP user. _(Reconciled: IdP is Clerk — `profiles.clerk_id text unique` is the mapping column, provisioned JIT by the API auth middleware on first request, not by a DB trigger; `adr/0012-clerk-auth.md`. `app_current_user_id()`-style identity is replaced by `app_current_user_id()` bound from this row's `id`; `adr/0013-rls-session-variable.md`.)_

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK, = `auth.users.id` |
| display_name | text | no | — | |
| avatar_url | text | yes | — | R2 |
| phone | text | yes | — | E.164, from auth |
| email | text | yes | — | |
| home_workspace_id | uuid | yes | — | Pro/AI Pro+ home WS (PRD §9.7) |
| vault_enabled | boolean | no | false | F6 opt-in state |
| referral_code | text | yes | — | |

Indexes: unique(email), unique(phone). RLS: S self + ws members (name/avatar only); U self; I via trigger; D svc.

### `user_settings`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| user_id | uuid | no | — | PK/FK profiles |
| ui_locale | text | no | 'en' | F9.1 (en,hi,ta,te,bn,mr,kn,ml,gu,pa,es,fr,de,pt,ar,ja…) |
| ai_voice_locale | text | no | 'en' | Free gate: EN+HI only (§9.6) |
| units | text | no | 'metric' | `unit_system` enum |
| dietary_prefs | jsonb | no | '[]' | vegetarian, vegan, allergies[], dislikes[] |
| skill_level | text | no | 'beginner' | beginner\|home_cook\|pro |
| expiry_warning_days | int | no | 3 | F8.2 "expiring soon" window |
| memory_toggles | jsonb | no | '{"preferences":true,"cook_history":true,"session_summaries":true}' | F11.4 |
| dark_mode | text | no | 'auto' | auto\|light\|dark (live sessions force dark — 11-Design-System) |

RLS: S/U self.

### `devices`
Push tokens. `user_id`, `platform` (ios/android), `expo_push_token` (unique), `app_version`, `last_seen_at`. RLS: S/I/U self; D self.

### `notification_preferences`
`user_id` PK · per-type opt-outs jsonb. **Normative:** `workspace_invite` and `workspace_join_request` rows are non-disableable (FR-7.3/7.4 both-parties promise; 08-User-Flows §14). RLS: S/U self.

---

## 3. Localization domain (F9.3)

### `ingredients`
Canonical, language-independent ingredient entities (seeded ~500).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK |
| canonical_key | text | no | — | unique, e.g. `onion`, `paneer` |
| category | text | no | — | vegetable/dairy/spice/grain/protein… |
| default_unit | text | no | 'g' | for pantry scaling |
| nutrition_per_100g | jsonb | yes | — | kcal/protein/carbs/fat — feeds F4 Nutrition |
| allergens | text[] | no | '{}' | F4/F9 allergy double-confirm |

RLS: S everyone (read-only reference); I/U/D svc.

### `ingredient_names`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| ingredient_id | uuid | no | — | FK, PK part |
| locale | text | no | — | PK part (`hi`, `ta`, …) |
| name | text | no | — | e.g. `प्याज़`, `வெங்காயம்` |
| is_user_defined | boolean | no | false | FR-9.3 custom names (then also `owner_id`) |

PK(ingredient_id, locale, owner_id) — user overrides shadow canonical names. Indexes: (locale, lower(name)) trigram for search. RLS: S everyone for canonical, S self/ws for custom; I/U/D self for custom.

---

## 4. Recipes domain (F1, F10)

### `recipes` ⌫
The core entity. **Vault strategy (mirrors `10-Security-RBAC-E2E.md` §2.9):** when `vault_encrypted = true`, content columns hold ciphertext and only the metadata columns marked 〔M〕 below stay plaintext for server features.

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK |
| owner_id | uuid | yes | — | personal scope (null if workspace-owned) |
| workspace_id | uuid | yes | — | FK; exactly one of owner_id/workspace_id set (CHECK) |
| created_by | uuid | no | — | attribution in workspaces |
| source_type | `recipe_source` | no | 'manual' | manual\|voice\|import\|ai_discovery\|community |
| source_url | text | yes | — | 〔M〕 canonical source (dedupe FR-1.4) |
| source_attribution | jsonb | yes | — | 〔M〕 {platform, author, authorUrl} |
| title | text | yes | — | nullable when encrypted |
| title_ciphertext | bytea | yes | — | XChaCha20-Poly1305 (RCK) |
| body_ciphertext | bytea | yes | — | full Recipe JSON when encrypted |
| body | jsonb | yes | — | schema.org/Recipe JSON when NOT encrypted (zod-validated) |
| vault_encrypted | boolean | no | false | 〔M〕 |
| servings | numeric | yes | — | 〔M〕 base servings (F10) |
| serving_prediction | jsonb | yes | — | {serves, basis} — F10.1, 〔M〕 |
| cuisine / course / diet_tags | text / text / text[] | yes | — | 〔M〕 filter/search metadata |
| prep_minutes / cook_minutes | int | yes | — | 〔M〕 |
| thumbnail_url | text | yes | — | 〔M〕 R2 (encrypted-at-rest media ref; key in envelope) |
| language | text | no | 'en' | content language |
| confidence | numeric | yes | — | extraction confidence (imports) |
| last_cooked_at | timestamptz | yes | — | 〔M〕 sort "last cooked" |
| cooked_count | int | no | 0 | 〔M〕 sort "most cooked" |
| community_post_id | uuid | yes | — | if published (F12) |

Indexes: (owner_id, created_at desc); (workspace_id, created_at desc); unique (owner_id, source_url) where source_url not null (FR-1.4); pg_trgm on title where not encrypted; (diet_tags) gin.
RLS: S self or ws(any role) or via `recipe_key_envelopes` grant; I self/ws(editor+); U self/ws(editor+); D self/ws(admin+).

### `recipe_ingredients`
Structured lines (kept outside `body` jsonb so pantry/calendar/shopping can query relationally — when vault-encrypted these hold ciphertext and relational features degrade per security doc §2.9).

`recipe_id` FK · `line_order` int · `ingredient_id` uuid FK nullable · `name` text (display/original) · `quantity` numeric · `unit` text · `group_header` text null (FR-1.5 "for the marinade") · `optional` boolean · `ciphertext` bytea null. PK(recipe_id, line_order). Index (ingredient_id). RLS follows parent recipe.

### `recipe_steps`
`recipe_id` FK · `step_order` int · `text` text · `timer_seconds` int null · `media_url` text null · `expected_state` text null (vision anchor for FR-3.4, e.g. "onions translucent") · `reference_timestamp_s` numeric null (position in source video timeline — FR-3.4) · `ciphertext` bytea null. PK(recipe_id, step_order). RLS follows parent.

### `recipe_media`
`recipe_id` FK · `kind` (photo\|video\|thumbnail) · `r2_key` text · `position` int · `encrypted` boolean. RLS follows parent.

### `recipe_versions`
F4 Recipe Improvement + edit history. `recipe_id` FK · `version` int · `body` jsonb (or `body_ciphertext`) · `diff_summary` text (agent-generated) · `created_by` uuid · `agent_run_id` uuid null. PK(recipe_id, version). RLS follows parent.

### `collections` ⌫ / `collection_recipes`
Folders (FR-1.7). collections: `owner_id`/`workspace_id`, `name`, `cover_url`. collection_recipes: PK(collection_id, recipe_id), `position`. RLS follows owner scope.

---

## 5. Imports domain (F1)

### `imports`
One row per share-into-app event (FR-1.1).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK |
| owner_id | uuid | no | — | |
| raw_payload | text | no | — | shared URL/text (as received) |
| payload_kind | `import_kind` | no | — | url\|text\|image\|video |
| status | `import_status` | no | 'queued' | queued\|processing\|ready\|failed\|not_a_recipe |
| recipe_id | uuid | yes | — | result (ready) |
| platform | text | yes | — | instagram/tiktok/youtube/pinterest/reddit/x/web (detected) |
| failure_reason | text | yes | — | stage + message |
| idempotency_key | uuid | no | — | unique(owner_id, idempotency_key) |

Indexes: (owner_id, created_at desc), (status) for workers. RLS: S self; I self; U svc (pipeline); D self.

### `import_jobs`
Pipeline attempt log (multiple retries per import, FR-1.3 retry).

`import_id` FK · `attempt` int · `fetcher_used` text (yt-dlp\|apify\|oembed\|direct) · `stage_reached` text (fetch\|extract\|structure) · `model` text · `tokens_in`/`tokens_out` int · `cost_usd` numeric · `confidence` numeric · `error` jsonb null · `trigger_run_id` text. PK(import_id, attempt). RLS: S self; I/U svc.

### `voice_notes`
FR-1.6/FR-8.3. `owner_id`, `purpose` (recipe_create\|pantry_add), `r2_key` (audio), `transcript` text, `locale` text, `stt_provider` (sarvam\|deepgram\|openai), `duration_s` numeric, `recipe_id` uuid null. Retention: audio purged 30d (transcript kept). RLS: S/I/D self.

---

## 6. AI Discovery domain (F2)

### `ai_chats` ⌫
`owner_id`, `title` (auto), `kind` (discovery\|agent_thread), `message_count` int. Retention per plan (§12). RLS: S/I/U/D self.

### `ai_chat_messages`
`chat_id` FK · `role` (user\|assistant\|tool) · `content` text · `citations` jsonb (FR-2.2 source cards: [{title, url, site, thumbnail}]) · `tool_calls` jsonb · `tokens_in`/`tokens_out` · `model`. Index (chat_id, created_at). RLS: S self; I self/svc.

### `ai_proposals`
FR-2.3. `chat_id` FK · `message_id` FK · `recipe_draft` jsonb (schema.org/Recipe + citations) · `status` `proposal_status` (proposed\|accepted\|discarded) · `accepted_recipe_id` uuid null · `resolved_at` timestamptz null. Discarded rows persist with the chat (FR-2.4). RLS: S self; I svc; U self (accept/decline).

---

## 7. Cooking Partner domain (F3)

### `partner_sessions`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK |
| owner_id | uuid | no | — | |
| workspace_id | uuid | yes | — | Team pooled minutes |
| recipe_id | uuid | no | — | FK recipes |
| state | `session_state` | no | 'setup' | setup\|connecting\|active\|paused\|reconnecting\|summary\|ended (08-User-Flows §5) |
| camera_enabled | boolean | no | false | FR-3.1 |
| language | text | no | — | F9 |
| live_provider | text | no | 'gemini_live' | gemini_live\|openai_realtime |
| livekit_room | text | yes | — | |
| servings | numeric | yes | — | |
| started_at / ended_at | timestamptz | yes | — | |
| end_reason | `end_reason` | yes | — | user\|auto\|error\|limit (FR-3.9) |
| minutes_consumed | numeric | no | 0 | metered → usage_counters |
| cost_usd | numeric | yes | — | telemetry (09 §9) |
| substitutions_count | int | no | 0 | |
| summary | jsonb | yes | — | FR-3.11 card → memory |
| resume_token_ref | text | yes | — | Gemini resumption handle (D3) |

Indexes: (owner_id, created_at desc), (recipe_id). RLS: S self/ws; I self; U self + svc.

### `session_tasks`
The task engine (FR-3.7; 09 §4).

`session_id` FK · `task_order` int · `kind` `task_kind` (prep\|ingredient_addition\|process\|timer) · `label` text · `step_ref` int null (recipe_steps.step_order) · `depends_on` int[] · `status` `task_status` (pending\|active\|completed\|skipped\|replanned) · `completed_by` `completion_source` null (user\|timer\|vision\|ai) · `completed_at` timestamptz null · `replan_generation` int (incremented per FR-3.5 replan) · `payload` jsonb (qty, technique notes). PK(session_id, task_order, replan_generation). Index (session_id, status). RLS: S/U self; I/U svc (agent writes via API).

### `session_timers`
FR-3.8. `session_id` FK · `label` text · `duration_s` int · `fires_at` timestamptz · `state` (running\|paused\|fired\|cancelled). RLS follows session.

### `session_events`
FR-3.5/3.13 audit: `session_id` FK · `kind` `session_event_kind` (barge_in\|substitution\|replan\|vision_flag\|safety_warning\|question) · `payload` jsonb (substitution: {from, to, affected_tasks[]}; vision_flag: {observed, expected, confidence}) · `created_at`. Index (session_id, created_at). RLS: S self; I svc.

---

## 8. Agents & Shopping domain (F4)

### `agent_runs`
FR-4.9 transparency.

`owner_id` · `workspace_id` null · `agent_type` `agent_type` (shopping\|nutrition\|budget\|learning\|recipe_improvement\|event_planning\|kitchen_management) · `input` jsonb (prompt/voice ref) · `status` `agent_run_status` (queued\|running\|awaiting_confirm\|completed\|failed\|cancelled) · `tool_calls` jsonb[] ({tool, args, result, at}) · `output` jsonb · `requires_confirmation` boolean · `confirmed_at` timestamptz null · `confirmed_by` uuid null (role-gated, FR-4.2 Team) · `cost_usd` numeric · `model_chain` text[] · `error` jsonb null. Indexes (owner_id, created_at desc), (agent_type, status). RLS: S self/ws(admin for role-gated); I self; U svc + self(confirm).

### `linked_accounts`
External grocery accounts (FR-4.2). `owner_id` · `provider` (bigbasket\|blinkit\|zepto\|instamart\|ondc) · `status` (linked\|expired\|revoked) · `credentials_ciphertext` bytea — AES-256-GCM server vault (security doc §5.2; **separate from E2E vault** — server-readable by design for ordering) · `scopes` jsonb · `linked_at`. RLS: S/I/U/D self; credentials column svc-only (enforced via restricted view).

### `shopping_carts` / `shopping_cart_items`
Cart drafts → checkout. carts: `owner_id`/`workspace_id`, `agent_run_id` null, `provider`, `state` `cart_state` (draft\|confirmed\|ordered\|failed\|cancelled), `subtotal_minor` int, `currency`, `price_checked_at` (drift rule: re-confirm if >10% — FR-4 edge), `checkout_deeplink` text null, `ondc_order_id` text null. items: `cart_id` FK, `name`, `ingredient_id` null, `quantity`, `unit`, `unit_price_minor`, `available` boolean, `substitution_of` text null. RLS: self/ws role.

### `autobuy_settings`
FR-4.2/§9.4. `user_id` PK · `enabled` boolean default false · `max_txn_minor` int default 200000 (₹2,000 default cap; hard ₹15,000 = 1,500,000) · `require_confirm` boolean default true (**always true v1**) · `default_provider` text · `upi_mandate_id` text null. RLS: S/U self.

---

## 9. Pantry domain (F8)

### `pantry_items` ⌫
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK |
| owner_id / workspace_id | uuid | yes | — | scope CHECK (like recipes) |
| ingredient_id | uuid | yes | — | FK (canonical; null = custom) |
| custom_name | text | yes | — | |
| quantity | numeric | no | — | FR-8.1 |
| unit | text | no | — | |
| quality | `pantry_quality` | no | 'fresh' | fresh\|good\|use_soon\|poor |
| mfg_date | date | yes | — | |
| expiry_date | date | yes | — | status derived by sweeper |
| status | `pantry_status` | no | 'in_stock' | in_stock\|missing\|run_out\|expired\|expiring_soon (generated by expirySweep + quantity) |
| location | text | no | 'pantry' | fridge\|pantry\|freezer |
| low_threshold | numeric | yes | — | → run_out soon |
| brand / barcode | text | yes | — | |
| purchase_price_minor | int | yes | — | feeds Budget Agent |
| added_via | text | no | 'manual' | manual\|voice\|receipt\|barcode |

Indexes: (owner_id, status), (owner_id, expiry_date), (ingredient_id), ws mirrors. RLS: S self/ws(any); I/U self/ws(editor+); D self/ws(editor+).

### `pantry_transactions`
Consumption/restock audit (FR-8.4; attribution FR-8.6). `pantry_item_id` FK · `delta` numeric · `reason` (cooked\|restock\|manual_adjust\|expired_discard) · `ref_id` uuid null (partner_session/calendar entry) · `actor_id` uuid. RLS follows item.

---

## 10. Calendar domain (F5)

### `calendar_entries` ⌫
`owner_id`/`workspace_id` · `recipe_id` FK · `date` date · `slot` `meal_slot` (breakfast\|lunch\|dinner\|snack) · `servings` numeric (scaled, FR-5.5) · `note` text · `inventory_flags` jsonb (FR-5.3: [{ingredient, issue: missing\|insufficient\|expired\|expiring}]) · `cooked` boolean · `cooked_session_id` uuid null. Index (owner_id, date). RLS: self/ws.

### `calendar_reminders`
FR-5.2. `entry_id` FK · `fires_at` timestamptz · `kind` (morning_of\|before_1h\|custom) · `state` (scheduled\|fired\|cancelled). Free-plan gate: ≤3 active (enforced in entitlement middleware, not RLS). RLS follows entry.

---

## 11. Sharing & Vault domain (F6)

### `user_public_keys` ·noT·
Security doc §2.4. `user_id` PK · `box_pubkey` bytea (Curve25519) · `created_at`. Server sees **only public keys**. RLS: S everyone authenticated (needed to share to a user); I/U self.

### `user_key_backups` ·noT·
WhatsApp-style opaque backup. `user_id` PK · `salt` bytea · `wrapped_umk` bytea · `wrapped_identity_privkey` bytea · `version` int. Opaque to server. RLS: S/I/U self.

### `recipe_key_envelopes` ·noT·
Security doc §2.2/§2.5 — the share grant itself. `recipe_id` FK · `principal_type` `envelope_principal` (user\|workspace\|link) · `principal_id` uuid (user_id / workspace_id / share_link id) · `wrapped_rck` bytea · `algorithm` text default 'xchacha20poly1305+curve25519box' · `created_by` uuid. PK(recipe_id, principal_type, principal_id). RLS: S principal self/ws; I self (sharer must own recipe — checked via grant function); D self/ws(admin) (revoke).

### `share_links`
FR-6.1. `recipe_id` FK · `token_hash` bytea unique (**hashed** — token itself only in the link) · `permission` `share_permission` (view\|cook_together) · `expires_at` timestamptz null · `revoked_at` timestamptz null · `created_by` uuid · `view_count` int. Free gate: ≤3 active (`revoked_at is null and (expires_at is null or expires_at > now())`). Public access via edge worker using token lookup + `recipe_key_envelopes(principal_type='link')` — the RCK travels in the URL **fragment**, never to server (security doc §2.5). RLS: S/I/D self (owner); public read path is a security-definer function `get_shared_recipe(token_hash)`.

### `cook_together_sessions`
FR-6.2. `recipe_id` · `host_user_id` · `partner_session_id` uuid null (the host's live session) · `state` (lobby\|active\|ended) · `share_link_id` FK null. Participants are rows, not presence-only: `cook_together_participants` (membership incl. host flag) and `cook_together_messages` (in-session chat) per `adr/0001-cook-together-sessions.md`. RLS: S invited (envelope grant exists); I host.

---

## 12. Workspaces domain (F7)

### `workspaces` ⌫
`name` · `type` `workspace_type` (home\|cloud_kitchen\|hotel\|restaurant) · `avatar_url` · `owner_id` (creator, FR-7.2) · `seats_included` int (plan-driven, §9.7) · `plan_tier` `plan_tier` · `searchable` boolean default true (FR-7.4 discovery) · `deleted_at` (7-day soft delete, FR-7.6). Index: lower(name) trigram for search (anti-enumeration: returns name+type+member count only, security doc §3.4). RLS: S members + searchable-name view for non-members; I authenticated (entitlement-gated); U owner/admin; D owner.

### `workspace_members`
`workspace_id` FK · `user_id` FK · `role_key` text (→ workspace_roles) · `invited_by` uuid · `joined_via` (invite\|join_request) · PK(workspace_id, user_id). RLS: S ws members; I ws(owner/admin with `members.invite`); U ws(admin+) — role changes; D ws(admin+) or self (leave, FR-7.6).

### `workspace_roles`
Built-in (owner\|admin\|editor\|member) seeded per workspace + Team custom roles. `workspace_id` FK · `key` text · `name` text · `permissions` text[] (permission catalog, security doc §3.2) · `is_builtin` boolean. PK(workspace_id, key). RLS: S ws members; I/U/D ws(owner) custom only.

### `workspace_invites`
FR-7.3. `workspace_id` FK · `email` citext · `invited_by` uuid · `role_key` text · `status` `invite_status` (pending\|accepted\|declined\|expired\|revoked) · `token_hash` bytea (email link) · `expires_at` (7d TTL) · `resolved_at` timestamptz null · `resolved_by` uuid null. Unique pending per (workspace_id, email). Accept/decline writes `workspace_audit_log` + `inbox_items` for **both** parties. RLS: S ws(owner/admin) + invitee-by-email; I ws(invite perm); U invitee (resolve) + owner (revoke).

### `workspace_join_requests`
FR-7.4. `workspace_id` FK · `requester_id` uuid · `message` text null · `status` `invite_status` · `resolved_by` uuid null · `resolved_at`. Unique pending per (workspace_id, requester_id). Same dual-notification contract. RLS: S requester + ws(members.approve); I authenticated (rate-limited); U ws(members.approve).

### `workspace_audit_log`
FR-7.7. `workspace_id` FK · `actor_id` uuid · `action` text (member.invite\|member.remove\|role.change\|recipe.update\|recipe.delete\|settings.change…) · `target` jsonb · `ip` inet null. **Append-only**: RLS S ws(admin+) [retention per plan, §12]; I svc; U/D **nobody** (revoked).

---

## 13. Inbox domain

### `inbox_items`
In-app inbox (FR-7.3/7.4 + all notification routing, 08 §14).

`user_id` · `type` text (workspace_invite\|join_request_received\|join_request_resolved\|invite_resolved\|import_ready\|meal_reminder\|expiry_alert\|agent_done\|cart_ready\|minutes_low\|member_added…) · `payload` jsonb ({workspaceId, inviteId, …} deep-link refs) · `action_state` text null (pending\|accepted\|declined — for actionable items) · `read_at` timestamptz null · `push_sent` boolean. Index (user_id, created_at desc), (user_id, read_at) where null. RLS: S self; I svc; U self (read/action).

---

## 14. Memory domain (F11)

### `memories`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | — | PK |
| owner_id | uuid | no | — | |
| kind | `memory_kind` | no | — | cook_event\|preference\|session_summary |
| content | text | no | — | human-readable ("Cooked Palak Paneer, 4 servings, substituted cream→cashew") |
| structured | jsonb | yes | — | {recipe_id, servings, substitutions[], rating, duration_min} |
| occurred_at | timestamptz | no | — | the event time (recall returns name + **timestamp**, FR-11.2) |
| embedding | vector(3072) | yes | — | text-embedding-3-large (03 §7) |
| expires_at | timestamptz | yes | — | plan retention (§12) |

Indexes: (owner_id, occurred_at desc); **HNSW**: `create index memories_embedding_hnsw on memories using hnsw (embedding vector_cosine_ops) with (m = 16, ef_construction = 64);`
RLS: S self; I svc; U self (edit, FR-11.4); D self + svc (retention sweep, wipe).

Retrieval pattern (09 §8): metadata filter (kind, date range) → cosine `order by embedding <=> $queryVec limit 40` → re-rank `0.55*semantic + 0.25*recencyBoost + 0.15*frequency + 0.05*exactIngredient` → top-3 with name+timestamp.

---

## 15. Community domain (F12)

### `channels` ⌫
`owner_id` · `name` · `slug` unique · `description` · `cover_url` · `visibility` (public\|private) · `member_count` int (counter cache) · `nsfw_flag` boolean. RLS: S public→everyone, private→members; I authenticated; U/D owner.

### `channel_members`
PK(channel_id, user_id) · `role` (owner\|moderator\|member) · `joined_via` (open\|approval). RLS: S members/public; I self (public) or moderator-approved; U/D moderator+ (or self-leave).

### `posts` ⌫
`channel_id` FK · `author_id` · `kind` (recipe\|tip\|photo) · `recipe_id` uuid null (FR-12.3 — "Add to my recipes" copies with entitlement check) · `body` text · `like_count`/`comment_count` int caches. Index (channel_id, created_at desc). RLS: S channel-visible; I members; U author; D author/moderator.

### `comments` / `likes` / `reports`
comments: `post_id`, `author_id`, `body`, ⌫. likes: PK(post_id, user_id). reports: `reporter_id`, `target_type` (post\|comment\|channel\|user), `target_id`, `reason`, `state` (open\|actioned\|dismissed) — feeds moderation queue (FR-12.4). RLS: reports S moderator-svc only.

---

## 16. Billing & Entitlements domain (PRD §8/§9)

### `plans` ·noT·
Static seed (service-managed). `tier` `plan_tier` PK (free\|pro\|ai_pro_plus\|team\|enterprise) · `monthly_minor` / `yearly_minor` int (34900/299900, **89900/799900**, 249900/2299900 paise) · `entitlements` jsonb — **typed mirror of PRD §9** (imports_per_month, voice_notes_per_month, chat_msgs_per_day, partner_minutes_per_month, agent_caps jsonb, pantry_items_max, share_links_active_max, reminders_active_max, calendar_days, memory_retention_days, chat_retention_days, seats_included, workspaces_max, ai_locales[], vault_enabled, cook_together, pdf_export…). The single source consumed by the entitlement middleware; CI guard `check-handbook-sync.ts` fails if it drifts from PRD §9 (07-File-Structure §6).

### `subscriptions`
`user_id`/`workspace_id` · `plan_tier` · `rail` `billing_rail` (revenuecat\|razorpay) · `rail_customer_id` / `rail_subscription_id` text · `status` (active\|trialing\|past_due\|cancelled\|expired) · `term` (monthly\|yearly) · `current_period_end` timestamptz. RLS: S self/ws(owner); I/U svc (webhooks only, security doc §5.3).

### `usage_counters`
Entitlement metering (§17). PK(user_id, period_start, period_kind) — period_kind monthly\|daily. Columns: `imports_count` int, `voice_notes_count` int, `chat_msgs_count` int (daily), `partner_minutes_used` numeric, `agent_runs` jsonb ({shopping: 3, nutrition: 12…}), `shopping_drafts_count` int, `addon_minutes_balance` numeric (purchased packs), `extra` jsonb. Team: additional rows keyed (workspace_id, period…) for pooled minutes. RLS: S self; I/U svc only (clients read via `GET /billing/usage` security-definer view).

### `addon_purchases`
`user_id`/`workspace_id` · `addon` `addon_type` (partner_min_60\|partner_min_300\|extra_seat\|extra_workspace\|priority_voice) · `quantity` · `rail` · `price_minor` · `status`. RLS: S self; I/U svc.

### `billing_events`
Webhook ledger (dedupe + reconcile, ADR-006): `rail`, `rail_event_id` unique, `payload` jsonb, `processed_at`. RLS: svc only.

---

## 17. Entitlement enforcement — `usage_counters` patterns

**Atomic check-and-increment** (called from the entitlement middleware, 06 §5.1):

```sql
insert into usage_counters (user_id, period_start, period_kind, chat_msgs_count)
values ($1, date_trunc('day', now())::date, 'daily', 1)
on conflict (user_id, period_start, period_kind)
do update set chat_msgs_count = usage_counters.chat_msgs_count + 1
returning chat_msgs_count;
-- middleware compares against plans.entitlements->>'chat_msgs_per_day'
-- over cap → 402 ENTITLEMENT_LIMIT with details {limit, used, resetsAt, upgradePlan}
```

Monthly counters use `date_trunc('month', now())::date`, `period_kind='monthly'`. Partner minutes increment by exact session meter at end (and optimistic reserve at start: reserve 5 min, settle on end). Team pooled minutes write the workspace-keyed row and attribute `actor_id` in `extra`.

---

## 18. Enums (Postgres types)

```sql
create type recipe_source      as enum ('manual','voice','import','ai_discovery','community');
create type import_kind        as enum ('url','text','image','video');
create type import_status      as enum ('queued','processing','ready','failed','not_a_recipe');
create type proposal_status    as enum ('proposed','accepted','discarded');
create type session_state      as enum ('setup','connecting','active','paused','reconnecting','summary','ended');
create type end_reason         as enum ('user','auto','error','limit');
create type task_kind          as enum ('prep','ingredient_addition','process','timer');
create type task_status        as enum ('pending','active','completed','skipped','replanned');
create type completion_source  as enum ('user','timer','vision','ai');
create type session_event_kind as enum ('barge_in','substitution','replan','vision_flag','safety_warning','question');
create type agent_type         as enum ('shopping','nutrition','budget','learning','recipe_improvement','event_planning','kitchen_management');
create type agent_run_status   as enum ('queued','running','awaiting_confirm','completed','failed','cancelled');
create type cart_state         as enum ('draft','confirmed','ordered','failed','cancelled');
create type pantry_quality     as enum ('fresh','good','use_soon','poor');
create type pantry_status      as enum ('in_stock','missing','run_out','expired','expiring_soon');
create type meal_slot          as enum ('breakfast','lunch','dinner','snack');
create type workspace_type     as enum ('home','cloud_kitchen','hotel','restaurant');
create type invite_status      as enum ('pending','accepted','declined','expired','revoked');
create type envelope_principal as enum ('user','workspace','link');
create type share_permission   as enum ('view','cook_together');
create type memory_kind        as enum ('cook_event','preference','session_summary');
create type plan_tier          as enum ('free','pro','ai_pro_plus','team','enterprise');
create type billing_rail       as enum ('revenuecat','razorpay');
create type addon_type         as enum ('partner_min_60','partner_min_300','extra_seat','extra_workspace','priority_voice');
create type unit_system        as enum ('metric','imperial');
```

---

## 19. PowerSync sync rules (sketch)

> **Reconciled:** the sketch's `app_current_user_id()` becomes `app_current_user_id()` in the deployed sync rules, and the table list below is the **minimum set** — the normative lists are `OFFLINE_SYNCED_TABLES` / `SERVER_ONLY_TABLES` in `packages/shared/src/constants/syncTables.ts` (guarded by shared tests; a bucket that would leak a server-only table fails CI).

```yaml
# Sync to device (offline-first, FR-1.8)
bucket_definitions:
  user_data:
    parameters: SELECT app_current_user_id() AS user_id
    data:
      - SELECT * FROM profiles WHERE id = bucket.user_id
      - SELECT * FROM user_settings WHERE user_id = bucket.user_id
      - SELECT * FROM recipes WHERE owner_id = bucket.user_id
      - SELECT * FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM recipes WHERE owner_id = bucket.user_id)
      - SELECT * FROM recipe_steps       WHERE recipe_id IN (SELECT id FROM recipes WHERE owner_id = bucket.user_id)
      - SELECT * FROM collections WHERE owner_id = bucket.user_id
      - SELECT * FROM collection_recipes WHERE collection_id IN (SELECT id FROM collections WHERE owner_id = bucket.user_id)
      - SELECT * FROM pantry_items WHERE owner_id = bucket.user_id
      - SELECT * FROM calendar_entries WHERE owner_id = bucket.user_id
      - SELECT * FROM calendar_reminders WHERE entry_id IN (SELECT id FROM calendar_entries WHERE owner_id = bucket.user_id)
      - SELECT * FROM ingredients            # reference data, full sync (~500 rows)
      - SELECT * FROM ingredient_names       # locale-filtered client-side
      - SELECT * FROM memories WHERE owner_id = bucket.user_id AND (expires_at IS NULL OR expires_at > now())
      - SELECT * FROM notification_preferences WHERE user_id = bucket.user_id
  workspace_data:
    parameters: SELECT workspace_id FROM workspace_members WHERE user_id = app_current_user_id()
    data:
      - SELECT * FROM recipes WHERE workspace_id = bucket.workspace_id
      - SELECT * FROM pantry_items WHERE workspace_id = bucket.workspace_id
      - SELECT * FROM calendar_entries WHERE workspace_id = bucket.workspace_id
      - SELECT * FROM workspace_members WHERE workspace_id = bucket.workspace_id
# SERVER-ONLY (never synced): user_public_keys, user_key_backups, recipe_key_envelopes,
# usage_counters, billing_events, subscriptions, linked_accounts, import_jobs,
# session_events, workspace_audit_log, ai_chat_messages (server-fetched w/ retention), reports
```

Vault-encrypted recipe bodies sync as ciphertext; decryption happens on-device after UMK unlock (security doc §2).

---

## 20. Retention enforcement (PRD §9 → sweeper jobs)

| Data | Free | Pro | AI Pro+ | Team | Enterprise | Enforcing job |
|---|---|---|---|---|---|---|
| `ai_chat_messages` | 7d | 1y | unlimited | WS policy | custom | `retentionSweep` (daily, BullMQ) sets `ai_chats.deleted_at` / hard-deletes messages |
| `memories` (`expires_at`) | +30d | +2y | null | optional | custom | `expirySweep` daily delete where `expires_at < now()` |
| `workspace_audit_log` | — | — | — | 30d | 1–7y | `auditRetentionSweep` per ws plan |
| `voice_notes` audio (R2) | 30d | 30d | 30d | 30d | custom | `mediaPurge` (transcripts persist) |
| Camera frames | never persisted | — | — | — | — | N/A (FR-3.13 — architectural, not a sweep) |
| Account deletion purge | 30d after request | same | same | same | same | `accountPurge` (security doc §4.4) |

`expirySweep` also recomputes `pantry_items.status` (`expired` when `expiry_date < current_date`; `expiring_soon` within `user_settings.expiry_warning_days`; `run_out` when `quantity <= 0`).

---

## 21. Migrations & seeds

1. **Flow:** edit `packages/db/schema/*.ts` → `drizzle-kit generate` → review SQL → apply via `Neon db push` (or migration runner in CI) → apply matching `packages/db/rls/*.sql` → run `check-handbook-sync.ts` (drift guard vs 06 §0 and PRD §9).
2. **Seeds** (`packages/db/seed/`): `plans` (§16 exact values); `ingredients` ~500 canonical with `ingredient_names` in **en, hi, ta, te, bn, mr, kn, ml, gu, pa** (curated CSV, reviewed); builtin `workspace_roles` template; 20 demo recipes for staging.
3. **Extensions:** `pgcrypto`, `pg_trgm`, `vector`, `citext`, `uuid-ossp`.
4. **Indexes for hot paths** are listed per-table above; add partial indexes for soft-deleted tables (`where deleted_at is null`) in production migration 0003.

---

*Cross-references: API surface → `06-API-Specification.md` · Architecture → `04-Architecture.md` · Vault/RBAC internals → `10-Security-RBAC-E2E.md` · AI retrieval → `09-AI-System-Design.md` · Flows → `08-User-Flows.md` · File layout → `07-File-Structure.md`.*
