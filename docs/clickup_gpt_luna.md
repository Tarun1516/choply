# AI Recipe Tracker: Product Requirements, Architecture, Tech Stack & Build Blueprint

# AI Recipe Tracker
## Product Requirements, Architecture, Tech Stack & Build Blueprint
**Working product category:** AI cooking partner, recipe intelligence, kitchen operations platform
**Primary platforms:** iOS and Android mobile apps, responsive web admin and workspace console later
**Document status:** Build-ready foundation, v0.1
**Product owner:** @fakekumar
**Workspace context:** Team Space

* * *
## 1\. Executive summary
This product is not another recipe bookmarking app. It is a **cooking partner** that turns inspiration into an executable cooking session, then closes the loop across memory, inventory, planning, shopping, and collaboration.

The core experience is:

1. A user saves a recipe from social media, a web page, a video, an image, or a voice note.
2. The app extracts and normalizes the recipe into structured ingredients, quantities, steps, timings, source attribution, and confidence.
3. The user can ask the food-focused AI to discover, adapt, translate, scale, explain, or improve the recipe.
4. When cooking, the user starts a hands-free Cooking Partner session. The assistant listens, speaks, shows subtitles, tracks task completion, answers questions, and optionally uses the camera to inspect visible cooking state.
5. The app connects the cooking plan to inventory, meal calendar, shopping, workspace roles, and long-term memory.

The product should earn trust before it earns autonomy. AI may recommend and prepare actions, but purchases, destructive changes, workspace access, and safety-sensitive decisions require explicit confirmation or policy-gated approval.
### Product thesis
**The best recipe is not the one you saved. It is the one you can successfully cook with what you have, in the language and pace you prefer, without touching your phone.**
### Sharp product recommendation
Do not build every listed agent and every social integration in v1. The winning wedge is:
*   import from share sheet and URL
*   structured recipe library
*   AI discovery and adaptation
*   inventory-aware shopping list
*   Cooking Partner with voice, subtitles, step tracking, and safe substitutions
*   personal memory

Community, auto-buy, enterprise controls, multi-agent orchestration, and deep vision should follow only after the core cooking loop is reliable.

* * *
## 2\. Goals and non-goals
### Goals
*   Make recipe capture nearly frictionless from iOS and Android share flows.
*   Convert messy media into reliable, editable, structured recipes.
*   Provide a genuinely hands-free cooking experience.
*   Support English, Hindi, Hinglish, and an extensible language layer for Indian and global languages.
*   Make inventory, meal planning, and shopping useful without requiring perfect data entry.
*   Support household, cloud kitchen, restaurant, and hotel workflows through workspaces and RBAC.
*   Preserve source attribution and clearly distinguish extracted facts from AI suggestions.
*   Build privacy, consent, auditability, and safety into the architecture from day one.
*   Make the system usable as an API-first platform so mobile and future web/admin clients share the same business logic.
### Non-goals for v1
*   Fully autonomous grocery purchasing without confirmation.
*   High-stakes medical nutrition advice or diagnosis.
*   Perfect visual verification of every cooking state.
*   Scraping private social content or bypassing platform restrictions.
*   Building a broad social network before recipe quality and cooking-session retention are proven.
*   Claiming end-to-end encryption for data that must be server-readable for AI processing. Use a precise privacy model instead.

* * *
## 3\. Users and jobs to be done
### Persona A: Home cook
Needs to save recipes, cook hands-free, substitute ingredients, track pantry stock, and remember what worked.

**Job:** “Help me cook this successfully with what I have.”
### Persona B: Daily multilingual cook or family coordinator
Needs voice input, local-language labels, meal calendar, household sharing, and reminders.

**Job:** “Help me decide and coordinate what the household will cook.”
### Persona C: Food creator or enthusiast
Needs fast import, source attribution, recipe editing, publishing, and community discovery.

**Job:** “Turn inspiration into a clean recipe others can actually follow.”
### Persona D: Cloud kitchen or small restaurant
Needs shared recipes, role-based access, inventory quantities, prep checklists, and audit trails.

**Job:** “Standardize execution while allowing approved operational changes.”
### Persona E: Hotel or enterprise group
Needs multi-workspace governance, policies, SSO/SAML, retention controls, audit logs, outlet management, and support.

**Job:** “Operate recipes and kitchen workflows securely across teams and locations.”

* * *
## 4\. Product principles
1. **Hands-free first:** During cooking, voice and glanceable UI beat typing.
2. **Structured truth:** Recipes are data, not just text blobs.
3. **Grounded AI:** Cite sources, expose confidence, and never silently invent quantities.
4. **Safe autonomy:** AI proposes; users approve consequential actions.
5. **Graceful degradation:** Core cooking works with weak connectivity and without camera access.
6. **Language is a product feature:** Translate intent and speech, not only UI strings.
7. **Workspace boundaries matter:** Personal, shared, and enterprise data must have explicit ownership.
8. **Progressive complexity:** A first-time home cook should not see enterprise controls.
9. **Every session teaches the system:** Capture outcomes, substitutions, ratings, and corrections as memory.
10. **No fake precision:** Visual checks and serving estimates show confidence and assumptions.

* * *
## 5\. Scope and release strategy
### Release 0: Foundation and internal alpha
*   Auth and profile
*   Recipe CRUD and structured schema
*   URL/share-sheet import
*   Manual recipe creation
*   Voice note to text
*   Library search, tags, favorites
*   Basic AI discovery chat with source cards
*   Meal calendar basics
*   Inventory basics
*   Analytics, error tracking, feature flags
### Release 1: Public MVP
*   iOS and Android share extension
*   Import from URLs, images, and supported public posts
*   Recipe extraction and user confirmation
*   AI adaptation: servings, substitutions, dietary preferences, language
*   Cooking Partner: live voice, subtitles, step/task state, timers, end session
*   Inventory-aware missing-item list
*   Shopping list draft, not auto-buy
*   Personal AI memory and recipe recall
*   Pro and AI Pro+ billing
### Release 2: Team and intelligence
*   Workspaces, invitations, join requests, RBAC
*   Shared recipe library and meal calendar
*   Ingredient consumption and stock reconciliation
*   Camera-assisted limited visual checks with explicit confidence
*   Nutrition, budget, learning, recipe improvement, and event planning agents
*   Cook-together links and session collaboration
*   Team billing, seats, audit log
### Release 3: Platform and enterprise
*   Approved shopping integrations and user-confirmed checkout
*   Kitchen Management Agent
*   Multi-outlet enterprise console
*   SSO/SAML, SCIM, policy controls, custom retention, SLA
*   Advanced community channels and moderation
*   Offline-first enhancement and edge-assisted vision
### MVP success metrics
*   Import completion rate: at least 70% for supported URLs and share-sheet inputs.
*   Extraction edit rate: fewer than 30% of imported recipes require major correction.
*   First cooking session completion: at least 60% of started sessions reach recipe completion or explicit end.
*   Weekly retained cooks: at least 35% among activated users by cohort definition.
*   Voice turn latency: p95 perceived response under 2.5 seconds for normal turns.
*   Safety escalation rate: 100% of allergy and high-risk food warnings surfaced before relevant step.
*   Shopping draft acceptance: at least 25% of generated lists are accepted or edited into a usable list.

* * *
## 6\. Functional requirements
### 6.1 Account, identity, and onboarding
*   Email/password, magic link, Google, Apple, and phone OTP where appropriate for India.
*   Optional profile: name, locale, timezone, preferred language, dietary preferences, allergies, disliked ingredients, cooking skill, household size, units, currency.
*   Explicit consent for camera, microphone, notifications, contacts, location, and shopping-provider connections.
*   Account deletion and data export.
*   Device/session management and logout-all.
*   Onboarding should ask only what improves the first recommendation. Preferences can be completed later.
### 6.2 Recipe capture and import
Input types:
*   iOS and Android share sheet URL/text/image/video.
*   Pasted URL.
*   Uploaded image or screenshot.
*   Public video URL where access and platform policy permit.
*   Voice note.
*   Manual recipe form.
*   Community recipe link.

Import pipeline:

1. Accept input and create an import job.
2. Detect source type and rights/access constraints.
3. Fetch permitted metadata or media.
4. Transcribe audio when available.
5. OCR visible text.
6. Extract ingredients, quantities, units, steps, times, temperatures, servings, equipment, dietary claims, and source.
7. Normalize units, ingredient names, and language.
8. Run validation and confidence scoring.
9. Present an editable review screen.
10. Save only after user confirmation, except for explicit quick-save mode with an “unverified” state.

Requirements:
*   Preserve original source URL, creator, title, thumbnail, and capture date.
*   Do not represent AI-generated reconstruction as the original creator’s exact recipe.
*   Show extraction confidence at field or section level when confidence is low.
*   De-duplicate imports using canonical source URL and content fingerprint.
*   Maintain import status: queued, processing, needs\_review, completed, failed, blocked.
### 6.3 Recipe library
*   Recipe entities with ingredients, steps, sections, media, source cards, tags, cuisine, diet, difficulty, servings, total time, notes, variants, and history.
*   Personal recipes and workspace recipes.
*   Search by title, ingredient, cuisine, tag, source, language, and semantic meaning.
*   Filters: cook time, dietary constraints, missing ingredients, expiring inventory, servings.
*   Version history for recipe edits.
*   Favorite, archive, duplicate, export PDF, share view link, and copy to workspace.
*   Offline cached read mode.
### 6.4 AI discovery chat
*   Food-focused chat with typed or voice input.
*   Search tools for public web and supported public sources.
*   Retrieval from user’s library, inventory, calendar, preferences, and memory with permission checks.
*   Source cards with URL, title, creator/site, extracted facts, and freshness timestamp.
*   “Add to library” proposal with a diff preview.
*   Chat history with retention based on plan.
*   No silent external actions.

Example intents:
*   “I have paneer, spinach, and 30 minutes.”
*   “Find a dosa recipe without onion and explain it in Hindi.”
*   “What did I cook two years ago with tamarind and jaggery?”
*   “Adapt this for six people and show what changes.”
### 6.5 Cooking Partner
Session states:
*   draft
*   preparing
*   active
*   paused
*   needs\_confirmation
*   completed
*   ended\_by\_user
*   auto\_ended
*   interrupted

Session capabilities:
*   Start from a recipe or free-form cooking intent.
*   Read the next step aloud.
*   Listen for completion, questions, substitutions, and corrections.
*   Maintain active step, completed steps, timers, temperature notes, and deviations.
*   Offer alternatives when the user lacks an ingredient or dislikes one.
*   Provide subtitle transcript with high contrast and configurable font size.
*   Use camera only with explicit permission and visible recording state.
*   Detect limited observable states such as ingredient presence, bowl/pan context, approximate browning, or “cannot confidently assess.”
*   Never claim food safety from a weak visual signal.
*   Allow “repeat,” “skip,” “go back,” “pause,” “what next,” “how much,” “set timer,” and “end recipe.”
*   Create a session summary with substitutions, timings, outcomes, and follow-up suggestions.

Critical safety rules:
*   Confirm high-risk actions and surface warnings for raw poultry, eggs, seafood, pressure cookers, hot oil, and allergens.
*   Do not instruct a user to touch a hot appliance or perform unsafe actions.
*   If a user reports smoke, fire, injury, or dangerous pressure, stop culinary guidance and provide a concise emergency instruction to turn off heat if safe and follow local emergency procedures.
*   Visual model output is advisory only and must show confidence.
### 6.6 Agents
Agents share a common runtime, tool permission model, memory, budgets, and audit trail. They are not separate magical brains.
*   **Nutrition Coach:** nutrition estimates, dietary fit, allergen checks, balanced alternatives. Not medical advice.
*   **Budget Agent:** cost estimate, budget-aware substitutions, price history where available.
*   **Learning Agent:** explains techniques, vocabulary, cultural context, and skill progression.
*   **Recipe Improvement Agent:** compares user feedback and suggests controlled changes.
*   **Event Planning Agent:** menu, servings, prep schedule, shopping list, dietary matrix.
*   **Shopping Agent:** search products, create draft cart, compare providers, request confirmation.
*   **Kitchen Management Agent:** shared prep queues, stock, expiry, assignments, waste reduction.

Agent run contract:
*   Input request and context scope.
*   Allowed tools.
*   Spend/time/run budget.
*   Human approval policy.
*   Proposed plan.
*   Tool calls and results.
*   User-visible answer.
*   Audit event.
*   Outcome and feedback.
### 6.7 Inventory
*   Ingredient item, canonical ingredient, quantity, unit, quality, storage location, batch, manufacture date, expiry date, source, owner/workspace, and notes.
*   States: in\_stock, low\_stock, out\_of\_stock, expired, discarded.
*   Manual entry, barcode/photo-assisted entry later, bulk import later.
*   Consume stock after cooking, but always allow correction.
*   Link recipe requirements to inventory availability.
*   Support substitutions and equivalent units.
*   “Use soon” and expiry notifications.
*   Workspace inventory with role permissions.
### 6.8 Meal calendar and reminders
*   Add recipe to date/time and serving count.
*   Shared workspace calendar later.
*   Push reminders with snooze and timezone correctness.
*   Prep reminders and thawing reminders where relevant.
*   Calendar view can show ingredient readiness and missing items.
*   Do not silently create calendar events from AI suggestions.
### 6.9 Shopping
MVP:
*   Convert missing ingredients to a shopping list.
*   Merge duplicate ingredients and normalize units.
*   User edits list and marks purchased.
*   Group by category or store.

Later:
*   Provider search and product matching.
*   Draft cart.
*   Explicit user confirmation.
*   Linked account and payment handoff.
*   Role-gated team purchasing.
*   Full audit trail and spend limits.
### 6.10 Workspaces and collaboration
*   Workspace owner is the initial administrator.
*   Invite by email with accept/decline notification flow.
*   Search workspace and request to join.
*   Role templates: owner, admin, manager, chef, cook, inventory\_manager, viewer, finance, auditor.
*   Permission scopes: recipes, cooking sessions, inventory, calendar, shopping, members, billing, audit logs.
*   Shared versus personal content ownership must be explicit.
*   Cook-together links can be view-only, co-cook, or editable with expiry and revocation.
*   Notifications appear in push and in-app inbox.
### 6.11 Community
Phase after the core loop:
*   Public profiles, recipes, channels, posts, comments, saves, reports, moderation, and recipe attribution.
*   Private workspace content must never leak into public discovery.
*   Community recipes are copied into a user library with source and creator attribution.
### 6.12 Localization
*   i18n keys, not hardcoded strings.
*   Locale-aware numbers, dates, units, currency, pluralization, and script rendering.
*   Ingredient ontology stores a canonical concept plus localized display names.
*   Separate UI translation, speech recognition language, speech synthesis voice, and recipe content translation.
*   Initial language set: English, Hindi, Hinglish support through language detection and transliteration. Add Tamil, Telugu, Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, and global languages based on demand and model quality.
*   Every translation should preserve quantities, temperature units, safety wording, and ingredient identity.
### 6.13 Plans, entitlements, and billing
Initial plans from the proposal:
*   Free: ₹0
*   Pro: ₹349/month or ₹2,999/year
*   AI Pro+: ₹699/month or ₹5,999/year
*   Team: ₹2,499/month or ₹22,999/year
*   Enterprise: custom

Add-ons:
*   Cooking Partner +60 minutes: ₹99
*   Cooking Partner +300 minutes: ₹399
*   Extra team seat: ₹149/month
*   Extra workspace: ₹2,499/month
*   Priority voice/premium TTS: ₹79/month

Implement entitlements as server-side capabilities, not UI conditionals. Track usage meters for imports, voice minutes, AI messages, agent runs, inventory items, seats, and active share links. Use a billing provider that supports India, GST invoices, app-store rules, and web checkout; validate legal and store-policy requirements before launch.

* * *
## 7\. Recommended technology stack
### Mobile
*   **React Native with Expo and TypeScript** for one codebase across iOS and Android.
*   Expo Router for navigation and deep links.
*   Native modules only where required: share extension, background audio/session behavior, camera, notifications, secure storage.
*   TanStack Query for server state.
*   Zustand for small client/session state.
*   React Hook Form plus Zod for forms and validation.
*   FlashList for large libraries.
*   Reanimated and Gesture Handler for interaction.
*   NativeWind or a token-driven StyleSheet layer. Prefer tokens over ad hoc styling.
*   Expo SecureStore or platform keychain/keystore for tokens and device secrets.

Why: React Native keeps product iteration fast and gives one typed product surface. Do not choose Flutter unless the team already has deep Flutter expertise; the share-extension, camera, audio, and ecosystem surface here favors React Native plus targeted native code.
### Web and admin
*   Next.js with TypeScript for marketing, admin, billing, and enterprise console.
*   Tailwind CSS plus the shared design token package.
*   Same API client and Zod schemas as mobile.
### Backend API
*   **NestJS with TypeScript** for the core API and orchestration layer.
*   REST for public/mobile APIs, WebSocket or WebRTC signaling where needed, and internal event contracts.
*   OpenAPI generation from DTOs.
*   Background jobs separated from request handlers.

Why: the domain is rich in permissions, workflows, integrations, billing, and event-driven jobs. TypeScript end-to-end reduces contract drift. Use Python only for specialized ML/data workloads, not for the whole product backend.
### Database and storage
*   **PostgreSQL** as source of truth.
*   **pgvector** for recipe, memory, and semantic search embeddings.
*   Row-level security or equivalent tenant predicates for workspace isolation.
*   Redis for rate limits, ephemeral session state, short-lived locks, and queues where appropriate.
*   S3-compatible object storage for images, audio, video derivatives, exports, and import artifacts.
*   CDN for thumbnails and public-safe assets.
*   Search: start with PostgreSQL full-text plus pgvector; add OpenSearch only when query volume and relevance needs justify it.

Recommended managed starting point: a managed PostgreSQL provider with backups, read replicas later, object storage, and a separate managed Redis. Keep the data layer portable and avoid coupling core business logic to proprietary functions.
### Realtime and voice
*   **WebRTC via LiveKit** for low-latency realtime audio/video and session rooms.
*   WebSocket events for task state, timers, subtitles, and session metadata.
*   Provider-agnostic AI gateway so speech and model vendors can be swapped.
*   Speech-to-text, text-to-speech, and multimodal model providers selected through adapter interfaces.
*   Use a realtime multimodal model for live sessions where available, but keep deterministic session state in your backend. The model is not the source of truth.
### AI and agent layer
*   Model gateway with provider adapters.
*   Structured outputs enforced with JSON Schema/Zod.
*   Retrieval-Augmented Generation over recipes, memory, user preferences, inventory, and approved sources.
*   Tool calling with allowlists and typed input/output.
*   Temporal for durable, long-running workflows such as import, agent runs, shopping approval, and notification sequences.
*   Langfuse or equivalent for traces, prompts, token usage, latency, evaluations, and feedback. Keep PII controls and retention policies enabled.
*   Optional Mastra or an equivalent TypeScript agent framework may accelerate orchestration, but business authorization and tool policy remain in your own service layer.
### Authentication and authorization
*   Managed OIDC provider or self-hosted standards-compliant auth service.
*   Short-lived access tokens and rotating refresh tokens.
*   RBAC plus resource-level policies.
*   Workspace membership checks on every server-side operation.
*   SSO/SAML and SCIM only in enterprise tier.
### Billing and notifications
*   Provider abstraction for subscriptions, invoices, entitlements, and usage.
*   Apple and Google in-app purchase compliance for digital mobile features.
*   Web checkout with India-compatible payment and GST support where legally appropriate.
*   Firebase Cloud Messaging and Apple Push Notification service through a notification service.
*   In-app inbox stored as first-class notification records.
### Infrastructure
*   Docker for local and CI parity.
*   Managed Kubernetes is not necessary for v1. Start with managed containers/serverless workers plus managed database, Redis, and object storage.
*   Terraform for production infrastructure.
*   GitHub Actions for CI/CD.
*   Separate dev, staging, and production environments.
*   Feature flags for AI providers, vision, pricing, and risky automations.
### Testing and quality
*   Vitest or Jest for unit tests.
*   Supertest or Pact-style contract tests for APIs.
*   React Native Testing Library.
*   Maestro for mobile end-to-end flows; Playwright for web/admin.
*   k6 for load testing.
*   AI eval harness with curated recipe extraction, substitution, language, safety, and hallucination test sets.

* * *
## 8\. High-level architecture

```plain
[iOS / Android React Native]
  | REST, WebSocket, WebRTC
  v
[API Gateway / NestJS]
  |-- Auth & Identity
  |-- Recipe Service
  |-- Import Service
  |-- AI Gateway
  |-- Cooking Session Service
  |-- Inventory & Calendar
  |-- Workspace & RBAC
  |-- Billing & Entitlements
  |-- Notification Service
  |-- Community Service
  |
  +--> [Event Bus / Temporal Workflows]
  +--> [PostgreSQL + pgvector]
  +--> [Redis]
  +--> [Object Storage + CDN]
  +--> [Search / Retrieval]
  +--> [AI Providers: STT, TTS, LLM, Vision]
  +--> [External Sources / Shopping Providers]
  +--> [Observability: logs, metrics, traces, AI evals]
```

### Architectural rules
*   Client never calls model vendors directly with durable user data.
*   All AI actions pass through a server-side policy and tool layer.
*   Recipe and cooking state are persisted independently from model conversation state.
*   Every tenant-scoped query carries user and workspace context.
*   Long-running work is asynchronous and resumable.
*   Every externally visible action is idempotent.
*   Every AI output that changes data is represented as a proposal or typed command before commit.

* * *
## 9\. Core data model
### Identity and tenancy
*   `users(id, email, phone, display_name, locale, timezone, created_at)`
*   `user_preferences(user_id, diets, allergies, dislikes, skill_level, units, currency, notification_settings)`
*   `workspaces(id, name, type, owner_id, plan_id, created_at)`
*   `workspace_members(workspace_id, user_id, role, status, joined_at)`
*   `workspace_invitations(id, workspace_id, email, invited_by, status, expires_at)`
*   `workspace_join_requests(id, workspace_id, requester_id, status, reviewed_by)`
### Recipe domain
*   `recipes(id, owner_scope, owner_id, title, description, cuisine, language, servings, difficulty, prep_minutes, cook_minutes, status, visibility)`
*   `recipe_versions(id, recipe_id, version, created_by, change_summary, snapshot_json, created_at)`
*   `recipe_ingredients(id, recipe_id, section, canonical_ingredient_id, display_name, quantity, unit, optional, preparation, substitutions_json)`
*   `recipe_steps(id, recipe_id, step_number, instruction, duration_seconds, temperature, equipment, safety_notes)`
*   `recipe_sources(id, recipe_id, url, source_type, creator, title, captured_at, attribution_text, fingerprint)`
*   `recipe_media(id, recipe_id, object_key, media_type, duration, thumbnail_key)`
*   `recipe_tags(recipe_id, tag_id)`
*   `recipe_translations(id, recipe_id, locale, translated_content, model_version, reviewed)`
### Import domain
*   `imports(id, user_id, workspace_id, input_type, source_url, object_key, status, error_code, created_at)`
*   `import_artifacts(id, import_id, artifact_type, text, object_key, checksum)`
*   `extraction_runs(id, import_id, model, prompt_version, output_json, confidence_json, created_at)`
*   `import_proposals(id, import_id, proposed_recipe_json, diff_json, status, approved_by)`
### Cooking domain
*   `cooking_sessions(id, recipe_id, user_id, workspace_id, status, started_at, ended_at, device_id)`
*   `session_steps(id, session_id, recipe_step_id, status, started_at, completed_at, notes)`
*   `session_events(id, session_id, type, payload_json, occurred_at)`
*   `session_transcripts(id, session_id, speaker, text, language, timestamp_ms, retention_class)`
*   `session_media(id, session_id, object_key, consent_scope, retention_until)`
*   `session_summaries(id, session_id, substitutions, actual_quantities, learnings, outcome_rating)`
### Inventory and planning
*   `canonical_ingredients(id, canonical_name, allergen_flags, nutrition_ref, localized_names_json)`
*   `inventory_items(id, scope_type, scope_id, canonical_ingredient_id, quantity, unit, quality, storage_location, manufactured_at, expires_at, status)`
*   `inventory_events(id, item_id, event_type, quantity_delta, source, actor_id, created_at)`
*   `meal_plans(id, scope_type, scope_id, recipe_id, scheduled_for, servings, status)`
*   `shopping_lists(id, scope_type, scope_id, status)`
*   `shopping_items(id, list_id, canonical_ingredient_id, quantity, unit, state, source_recipe_id)`
### AI and memory
*   `conversations(id, user_id, workspace_id, purpose, retention_policy, created_at)`
*   `messages(id, conversation_id, role, content, tool_calls_json, citations_json, created_at)`
*   `memories(id, user_id, workspace_id, type, content, source_ref, confidence, embedding, expires_at)`
*   `agent_runs(id, agent_type, requester_id, scope_id, status, budget, input_json, output_json, approval_state)`
*   `agent_tool_calls(id, run_id, tool_name, input_json, output_json, status, created_at)`
*   `entitlements(id, subject_type, subject_id, feature_key, limit_value, period, used_value, resets_at)`
### Audit and safety
*   `audit_events(id, actor_id, workspace_id, action, resource_type, resource_id, metadata_json, created_at)`
*   `safety_events(id, session_id, category, severity, content, acknowledged_at)`
*   `consents(id, user_id, consent_type, version, granted_at, revoked_at)`
*   `deletion_jobs(id, user_id, status, requested_at, completed_at)`

* * *
## 10\. API surface
Use versioned APIs: `/v1/...`. Generate OpenAPI and typed clients.
### Auth and profile
*   `POST /v1/auth/session`
*   `POST /v1/auth/refresh`
*   `GET /v1/me`
*   `PATCH /v1/me/preferences`
*   `POST /v1/me/export`
*   `DELETE /v1/me`
### Recipes
*   `GET /v1/recipes`
*   `POST /v1/recipes`
*   `GET /v1/recipes/:id`
*   `PATCH /v1/recipes/:id`
*   `POST /v1/recipes/:id/duplicate`
*   `POST /v1/recipes/:id/proposals`
*   `POST /v1/recipes/:id/share-links`
*   `GET /v1/recipes/:id/versions`
### Imports
*   `POST /v1/imports`
*   `GET /v1/imports/:id`
*   `POST /v1/imports/:id/review`
*   `POST /v1/imports/:id/approve`
*   `POST /v1/imports/:id/retry`
### AI
*   `POST /v1/conversations`
*   `POST /v1/conversations/:id/messages`
*   `POST /v1/agent-runs`
*   `POST /v1/agent-runs/:id/approve`
*   `POST /v1/agent-runs/:id/cancel`
### Cooking Partner
*   `POST /v1/cooking-sessions`
*   `GET /v1/cooking-sessions/:id`
*   `POST /v1/cooking-sessions/:id/events`
*   `POST /v1/cooking-sessions/:id/end`
*   `POST /v1/cooking-sessions/:id/summary`
*   WebSocket: `/v1/cooking-sessions/:id/events`
*   WebRTC signaling through the realtime gateway
### Inventory and planning
*   `GET /v1/inventory`
*   `POST /v1/inventory/items`
*   `PATCH /v1/inventory/items/:id`
*   `POST /v1/inventory/reconcile`
*   `GET /v1/meal-plans`
*   `POST /v1/meal-plans`
*   `GET /v1/shopping-lists`
*   `POST /v1/shopping-lists/from-recipe`
### Workspaces
*   `POST /v1/workspaces`
*   `GET /v1/workspaces/:id`
*   `POST /v1/workspaces/:id/invitations`
*   `POST /v1/invitations/:id/accept`
*   `POST /v1/invitations/:id/decline`
*   `POST /v1/workspaces/:id/join-requests`
*   `PATCH /v1/workspaces/:id/members/:userId`
*   `GET /v1/workspaces/:id/audit-events`

* * *
## 11\. Key user flows
### Flow A: Save from social media

```plain
User taps Share
  -> selects AI Recipe Tracker
  -> app receives URL/media
  -> authenticated? yes: create import job
  -> show processing state
  -> extraction + OCR + transcription + normalization
  -> show recipe review and source card
  -> user approves or edits
  -> save recipe
  -> offer: add to calendar, create shopping list, start cooking
```

### Flow B: Voice note to recipe

```plain
User taps microphone
  -> records note
  -> consent and upload state
  -> STT with language detection
  -> food entity extraction
  -> recipe draft with low-confidence fields highlighted
  -> user confirms
  -> save as recipe or note
```

### Flow C: AI discovery

```plain
User asks in text or voice
  -> classify intent
  -> retrieve user context permitted for this request
  -> search approved sources and library
  -> rank and ground results
  -> answer with citations and assumptions
  -> optional add-to-library proposal
  -> explicit user approval
```

### Flow D: Cooking Partner

```plain
User opens recipe
  -> taps Start Cooking Partner
  -> selects language, voice, camera permission, session duration
  -> backend creates session and task graph
  -> realtime room connects
  -> assistant gives first step
  -> user speaks or taps completion
  -> state machine updates step/timer/subtitles
  -> substitution or deviation detected
  -> assistant proposes revised task graph
  -> user confirms if material change
  -> session completes or user ends it
  -> summary saved to memory and inventory reconciled
```

### Flow E: Workspace invite

```plain
Owner enters email and role
  -> invitation created with expiry
  -> email + push + inbox notification
  -> invitee accepts or declines
  -> membership changes only after acceptance
  -> both parties receive result notification
  -> audit event recorded
```

### Flow F: Shopping agent

```plain
User asks for missing items
  -> agent reads recipe + inventory
  -> deduplicates and calculates quantities
  -> creates shopping draft
  -> user reviews substitutions, prices, and provider
  -> user confirms cart creation
  -> provider integration creates cart or handoff
  -> purchase is never silent
```

* * *
## 12\. AI system design
### Model routing
Use the smallest capable model for each job:
*   Classification, tagging, normalization: low-cost fast model.
*   Recipe extraction: structured multimodal model with schema validation.
*   Discovery and adaptation: general reasoning model with retrieval.
*   Live Cooking Partner: low-latency realtime model plus deterministic backend state.
*   Speech recognition: language-appropriate streaming STT.
*   Speech synthesis: natural, low-latency voice with multilingual support.
*   Vision: image/frame sampling rather than continuous recording by default.
### Prompt and schema discipline
*   Store prompts in version control.
*   Every structured output has a schema and parser.
*   Reject or repair invalid JSON; never pass unvalidated model output to a database mutation.
*   Include source excerpts and provenance in retrieval context.
*   Keep user preferences, recipe facts, and model suggestions in separate fields.
*   Log model version, prompt version, tool calls, latency, tokens, and safety result.
### Memory model
Memory should not mean “send the whole chat forever.” Use layers:

1. **Episodic memory:** a cooking session summary, what was cooked, when, substitutions, outcome.
2. **Semantic memory:** stable preferences such as dislikes, allergies, preferred spice level, common household size.
3. **Recipe memory:** saved recipes and variants.
4. **Operational memory:** pantry, equipment, workspace rules, and recurring plans.
5. **Conversation history:** retained according to plan and policy.

Every memory has provenance, confidence, scope, retention, and deletion behavior. Users can inspect, correct, or delete memory.
### Grounding and citations
*   Recipe extraction cites the original source.
*   Web discovery cites source cards.
*   User-library retrieval links to the user’s recipe.
*   Inventory and calendar facts show last-updated timestamps.
*   AI estimates label assumptions.
### Evaluation suite
Create a dataset with:
*   500 recipe URLs and screenshots across cuisines.
*   200 voice notes across English, Hindi, Hinglish, and target languages.
*   200 substitution scenarios.
*   100 inventory-to-recipe scenarios.
*   100 cooking-session transcripts with interruptions.
*   100 safety scenarios.
*   100 memory recall queries.

Evaluate:
*   Ingredient and quantity extraction accuracy.
*   Step ordering and timing accuracy.
*   Unit normalization.
*   Citation correctness.
*   Hallucination rate.
*   Unsafe advice rate.
*   Language intent preservation.
*   Tool-call correctness.
*   Session state consistency.
*   Latency and cost per completed cook.

Block launches on safety regressions, not just average answer quality.

* * *
## 13\. Security, privacy, and compliance
### Important encryption correction
The proposal says every recipe must be end-to-end encrypted. True E2EE conflicts with server-side AI, search, collaboration, and moderation unless encryption keys and processing are designed carefully. Use a two-tier model:
*   **Standard private storage:** encryption in transit and at rest, strict tenant isolation, audited access, field-level encryption for sensitive data.
*   **Private Vault:** client-side encryption for selected recipes and notes. Vault content cannot be server-searched or AI-processed until the user explicitly unlocks and shares it for a session.

Do not market standard encrypted-at-rest storage as E2EE.
### Security controls
*   TLS everywhere.
*   KMS-managed encryption keys.
*   Tokenized payment data through a compliant provider; never store raw bank credentials.
*   Secrets in a managed secret store.
*   Object storage signed URLs with short expiry.
*   Malware scanning for uploads.
*   Rate limits and abuse detection.
*   OWASP ASVS-inspired API controls.
*   Dependency and container scanning.
*   Data retention by plan and workspace policy.
*   Audit logs for membership, recipe sharing, AI actions, exports, purchases, and deletion.
*   Separate production access and break-glass procedures.
*   Backups encrypted, tested, and periodically restored.
### Privacy requirements
*   Consent before mic/camera capture.
*   Visible recording indicator.
*   User controls for transcript/media retention.
*   Delete account workflow with dependency handling.
*   Export personal data in machine-readable format.
*   Do not train general models on user data by default.
*   Minimize frame retention. Prefer ephemeral frame processing for live vision.
*   Location and contacts are optional, not required for core cooking.
*   Document subprocessors and cross-border data flows.
*   Validate India privacy, consumer protection, tax, payments, and food-safety obligations with counsel before launch.
### Safety requirements
*   Allergy warnings are not a substitute for label checking.
*   Nutrition and health outputs include a non-medical disclaimer where relevant.
*   Raw food, temperature, pressure, and fire guidance has policy checks.
*   AI can refuse or escalate dangerous instructions while still giving useful safe next steps.
*   Workspace admins cannot override personal allergy warnings without clear user consent.

* * *
## 14\. Repository and file structure
Recommended monorepo using pnpm and Turborepo:

```plain
ai-recipe-tracker/
├── apps/
│   ├── mobile/
│   │   ├── app/                         # Expo Router screens
│   │   ├── src/
│   │   │   ├── components/
│   │   │   ├── features/
│   │   │   │   ├── auth/
│   │   │   │   ├── recipes/
│   │   │   │   ├── imports/
│   │   │   │   ├── cooking-partner/
│   │   │   │   ├── ai-chat/
│   │   │   │   ├── inventory/
│   │   │   │   ├── calendar/
│   │   │   │   ├── shopping/
│   │   │   │   ├── workspaces/
│   │   │   │   └── settings/
│   │   │   ├── lib/
│   │   │   ├── hooks/
│   │   │   ├── store/
│   │   │   ├── theme/
│   │   │   └── i18n/
│   │   ├── ios/
│   │   ├── android/
│   │   └── app.json
│   ├── web/
│   ├── admin/
│   └── api/
│       └── src/
│           ├── modules/
│           │   ├── auth/
│           │   ├── users/
│           │   ├── workspaces/
│           │   ├── recipes/
│           │   ├── imports/
│           │   ├── cooking-sessions/
│           │   ├── inventory/
│           │   ├── calendar/
│           │   ├── shopping/
│           │   ├── ai/
│           │   ├── agents/
│           │   ├── billing/
│           │   ├── notifications/
│           │   ├── community/
│           │   └── audit/
│           ├── common/
│           ├── database/
│           ├── jobs/
│           ├── realtime/
│           └── main.ts
├── packages/
│   ├── api-client/
│   ├── contracts/                       # Zod schemas and generated types
│   ├── domain/                          # shared domain types and policies
│   ├── design-system/
│   ├── i18n/
│   ├── ai-gateway/
│   ├── agent-runtime/
│   ├── recipe-parser/
│   ├── nutrition/
│   └── config/
├── services/
│   ├── worker-imports/
│   ├── worker-ai/
│   ├── worker-notifications/
│   └── worker-media/
├── infra/
│   ├── terraform/
│   ├── docker/
│   └── environments/
├── db/
│   ├── migrations/
│   ├── seeds/
│   └── fixtures/
├── evals/
│   ├── extraction/
│   ├── safety/
│   ├── languages/
│   ├── memory/
│   └── cooking-sessions/
├── docs/
│   ├── adr/
│   ├── api/
│   ├── runbooks/
│   ├── privacy/
│   └── product/
├── .github/workflows/
├── turbo.json
├── pnpm-workspace.yaml
└── README.md
```

### Module rules
*   Feature modules own their UI, queries, mutations, and tests.
*   Shared packages cannot import from apps.
*   Domain policies cannot depend on React or infrastructure.
*   AI gateway cannot directly mutate domain tables.
*   Workers consume typed events and are idempotent.
*   All new APIs require contract tests and authorization tests.

* * *
## 15\. Design system and visual direction
Use the supplied palette as the source of truth.
*   Primary: Ember Saffron `#E85D04`
*   Primary dark: Tandoor Clay `#BB4D00`
*   Primary soft: Paprika Mist `#FFF0E6`
*   AI accent: Curry Leaf Teal `#0F766E`
*   AI soft: `#E6F4F1`
*   Background: Warm Flour `#FFFBF7`
*   Text: Cast Iron `#1C1917`
*   Success: Herb `#16A34A`
*   Warning: Ghee `#D97706`
*   Error: Chili `#DC2626`
### UX priorities
*   Home: saved recipes, continue cooking, planned meals, pantry alerts.
*   Recipe detail: source, ingredients, steps, substitutions, start button.
*   Cooking Partner: dark mode default, large text, live mic/camera indicator, subtitles, timers, one-thumb emergency/end controls.
*   AI: teal treatment, clear citations, visible “AI suggestion” labels.
*   Inventory: status icons plus text, never color alone.
*   Workspace/security: charcoal and teal, less playful.

Accessibility:
*   WCAG 2.2 AA target for web and practical mobile equivalent.
*   Large touch targets.
*   Dynamic type and screen-reader labels.
*   High-contrast subtitle scrim.
*   Do not rely on color alone.
*   Haptic and audio alternatives where meaningful.

* * *
## 16\. Delivery workflow
### Engineering workflow
1. Product brief and acceptance criteria.
2. UX flow and edge cases.
3. API contract and data migration plan.
4. Threat model and permission matrix.
5. Implementation behind feature flag.
6. Unit, contract, integration, and E2E tests.
7. AI evals if model behavior changes.
8. Staging dogfood with real devices.
9. Observability review and rollback plan.
10. Gradual release and post-release review.
### Definition of done
A feature is done only when:
*   happy path and failure path are implemented;
*   loading, empty, offline, and permission-denied states exist;
*   authorization is tested;
*   analytics events are defined;
*   logs and metrics are available;
*   data deletion behavior is documented;
*   mobile accessibility is checked;
*   feature flag and rollback exist for risky behavior;
*   product acceptance criteria pass;
*   AI behavior is evaluated where applicable.
### Suggested team
*   1 product/UX lead
*   2 React Native engineers
*   2 backend/platform engineers
*   1 AI/ML engineer
*   1 QA automation engineer
*   1 part-time DevOps/security engineer
*   1 culinary domain advisor or recipe editor

A smaller team can ship the MVP, but do not combine mobile, backend, AI, and security ownership into one “full-stack AI” role. This product has too many failure modes.

* * *
## 17\. Initial implementation backlog
### Epic 1: Platform foundation
*   Monorepo, CI, environments, secrets, error tracking.
*   Auth, profile, preferences, consent.
*   PostgreSQL schema and migrations.
*   API client and design tokens.
*   Analytics taxonomy and feature flags.
### Epic 2: Recipe library
*   Recipe schema and CRUD.
*   Manual create/edit.
*   Search, tags, favorites.
*   Recipe detail and offline cache.
*   Version history and export.
### Epic 3: Import pipeline
*   Share extension and deep links.
*   Import job orchestration.
*   OCR, transcription, extraction, normalization.
*   Review screen and proposal approval.
*   Source attribution and deduplication.
### Epic 4: AI discovery
*   Conversation model.
*   Model gateway.
*   Retrieval from library and inventory.
*   Public-source search adapter.
*   Citations and add-to-library proposal.
*   Usage metering.
### Epic 5: Cooking Partner
*   Session state machine.
*   Recipe-to-task graph.
*   Realtime audio room.
*   STT/TTS and subtitles.
*   Timer and step commands.
*   Substitution proposal flow.
*   End session summary.
### Epic 6: Inventory and planning
*   Inventory CRUD.
*   Expiry and low-stock states.
*   Recipe requirement matching.
*   Meal calendar.
*   Shopping list draft.
### Epic 7: Billing and plans
*   Product catalog and entitlements.
*   Usage meters.
*   Subscription lifecycle.
*   App-store and web billing adapters.
*   GST/invoice requirements.
### Epic 8: Quality and safety
*   AI evaluation harness.
*   Cooking safety policy checks.
*   Privacy controls and data export.
*   Threat modeling.
*   Load and chaos tests for realtime sessions.

* * *
## 18\. Risks and mitigations
### Risk: Social platform access changes
Mitigation: support share-sheet capture, user-provided URLs, public metadata, manual fallback, and source attribution. Never make one platform parser the product foundation.
### Risk: AI gives unsafe or incorrect cooking advice
Mitigation: policy layer, conservative high-risk handling, confidence labels, curated eval set, human-reviewed safety prompts, and clear escalation.
### Risk: Live voice cost is too high
Mitigation: minutes-based entitlements, audio-only default, frame sampling, smaller models for routine turns, session budgets, and caching.
### Risk: Camera vision is unreliable
Mitigation: position it as optional guidance, not proof. Implement deterministic task tracking first.
### Risk: E2EE claim is technically misleading
Mitigation: ship standard encrypted storage plus an explicit client-side Vault mode and write accurate product language.
### Risk: Too many agents dilute the product
Mitigation: agent hub behind capability flags. Launch only discovery, cooking, nutrition, and shopping draft flows first.
### Risk: Inventory data becomes stale
Mitigation: frictionless corrections, consumption events, expiry reminders, confidence timestamps, and “unknown” state instead of fake certainty.
### Risk: Enterprise permissions become unmanageable
Mitigation: capability-based authorization, role templates, policy tests, audit events, and admin simulation tools.

* * *
## 19\. Research notes and competitive positioning
The competitive set includes Recipe Keeper, Honeydew, Paprika, Osta, RecipeBox, and Bon Appétit. These products validate the recipe-library and discovery behaviors, but the differentiation should be the **closed-loop cooking workflow** rather than a larger bookmark collection.

Recent public examples and adjacent products reinforce the direction:
*   Chez presents the pattern of social recipe import plus an AI cooking assistant.
*   Namak and Basera show India-specific kitchen coordination, multilingual interaction, meal planning, inventory, and shopping automation as meaningful user problems.
*   Chefeze and related multimodal cooking demos reinforce that hands-free interaction and grounded guidance are the right UX wedge.
*   Public AI cooking projects commonly use a mobile client, a typed backend, multimodal model calls, and a separate realtime layer. The architecture above keeps those concerns isolated so providers can change.

Research conclusions:

1. Import must be fast, but extracted content must remain editable and attributed.
2. A cooking assistant has to be voice-first, not chat-first.
3. Inventory and shopping are valuable only when linked to a specific recipe or meal plan.
4. Multilingual support is a market advantage in India, but language quality must be evaluated per intent, not assumed from translation quality.
5. Trust, safety, and permissioned automation are product differentiators, not legal afterthoughts.
6. Community should amplify proven recipes and cooking sessions, not become the first product surface.

Reference URLs used during discovery:
*   [https://github.com/mateodaza/chez](https://github.com/mateodaza/chez)
*   [https://namak.io/](https://namak.io/)
*   [https://basera.life/](https://basera.life/)
*   [https://devpost.com/software/chefeze](https://devpost.com/software/chefeze)
*   [https://www.paprikaapp.com/](https://www.paprikaapp.com/)
*   [https://www.recipekeeperonline.com/](https://www.recipekeeperonline.com/)

Validate competitor features, pricing, platform policies, and model/vendor availability again before implementation because these change frequently.

* * *
## 20\. Open decisions before production build
These are the decisions that must be made explicitly, not buried in code:
*   Final brand name and trademark availability.
*   Whether the first release is India-first or global-first.
*   Initial supported social platforms and permitted ingestion methods.
*   Primary AI model vendors and data residency requirements.
*   Realtime vendor and maximum concurrent cooking sessions.
*   Standard encrypted storage versus Vault scope.
*   Billing provider and app-store/web purchase split.
*   Enterprise data retention and SSO requirements.
*   Initial language quality bar and launch languages.
*   Whether community ships in the first public release.
*   Culinary safety advisor and escalation policy.
*   Exact plan limits after cost modeling with real usage data.

* * *
## 21\. Cursor/Codex/Claude Code build instructions
When handing this document to a coding agent, require the agent to:

1. Read this document fully before writing code.
2. Start with a repo plan and ADRs, not an improvised app scaffold.
3. Implement the vertical slice in this order: auth -> recipe CRUD -> import review -> AI proposal -> Cooking Partner task state -> inventory matching.
4. Keep provider integrations behind interfaces.
5. Write migrations and seed data before UI polish.
6. Enforce authorization in service methods and test it.
7. Use typed contracts shared by API and mobile.
8. Never let model output directly mutate production data.
9. Add observability and feature flags before enabling live AI features.
10. Build realistic empty, loading, offline, denied-permission, failed-import, failed-payment, and interrupted-session states.
11. Do not implement auto-buy, public community, or enterprise SSO until the core cooking loop passes the defined metrics.
12. Every pull request must include tests, screenshots or recordings for UI changes, migration notes, and any prompt/eval impact.
### First coding milestone
Deliver a working vertical slice where a user can:
*   sign in;
*   create or import one recipe;
*   review and save the structured recipe;
*   start a Cooking Partner session;
*   hear and read the next instruction;
*   mark steps complete by voice or tap;
*   ask a question;
*   end the session;
*   receive a session summary;
*   see inventory consumption as a proposed change.

That slice is the product. Everything else is expansion.