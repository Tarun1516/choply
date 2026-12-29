# Uneats — Product Requirements Document (PRD)

| | |
|---|---|
| **Product** | Uneats — Cooking Partner |
| **Version** | PRD v1.0 |
| **Date** | July 26, 2026 |
| **Status** | Approved for build |
| **Owner** | fakekumar |
| **Platforms** | iOS + Android (mobile-first, single codebase) |

---

## 1. Executive Summary

Uneats is an **AI recipe tracker branded as a Cooking Partner**. It is *not* a simple recipe-saving app. It has four pillars:

1. **Capture** — save any recipe (video, image, post) from any social media app (Instagram, X/Twitter, Pinterest, Reddit, TikTok, YouTube, blogs) via the OS share sheet; create recipes manually; dictate recipes by voice note.
2. **Discover** — a food-only AI chat that fetches recipes from across the internet (blogs + social media) on demand and offers to file them into the user's library.
3. **Cook** — a live, multimodal **Cooking Partner** session (mic + camera) that guides the user from start to finish, watches their progress, replans when they substitute ingredients, and auto-completes a task list — "exactly like Gemini Live, but for cooking, grounded in your recipe."
4. **Operate** — agentic features (auto grocery buying, nutrition, budget, learning, recipe improvement, event planning, kitchen management), meal calendar with reminders, pantry inventory with expiry, encrypted recipe sharing with cook-together, workspaces with RBAC for households/hotels/restaurants, full multilingual support (all major Indian + world languages), and a community with channels.

Target users: home cooks, daily cooks, families, cloud kitchens, small hotels, restaurants, and hotel groups (Enterprise).

---

## 2. Vision & Positioning

- **One-liner:** *"Uneats is the cooking partner that lives in your pocket — it saves every recipe you find, finds any recipe you want, and cooks with you, watching and guiding, in your language."*
- **Differentiation** (validated in `02-Market-Research.md`): no shipping competitor combines (a) social-media recipe capture, (b) a live voice+camera cooking companion grounded in the user's own recipe, (c) an agent layer incl. Indian quick-commerce, (d) B2B workspaces for professional kitchens, and (e) Indic-language AI. Each exists in isolation; Uneats is the integration.
- **Design principle:** the app should feel like a *partner*, not a database. Every surface (AI chat, agents, partner sessions, memory) reinforces the "cooking partner" brand.

---

## 3. Goals & Success Metrics

| Goal | Metric | Target (12 months post-launch) |
|---|---|---|
| Habitual capture | Recipes saved per MAU / month | ≥ 8 |
| Partner adoption | % of WAU starting ≥1 Cooking Partner session / week | ≥ 25% |
| Session quality | Cooking Partner session completion rate (recipe finished or user-ended) | ≥ 70% |
| AI retention | D30 retention of users who used AI Discovery ≥3× in week 1 | ≥ 45% |
| Conversion | Free → paid conversion | ≥ 5% of MAU |
| B2B | Paying Team workspaces | ≥ 200 |
| Language wedge | % of sessions in non-English Indian languages | ≥ 30% (India cohort) |
| Reliability | Crash-free sessions | ≥ 99.7% |
| Latency | Cooking Partner voice round-trip (user stops speaking → AI starts) | p50 ≤ 1.2s, p95 ≤ 2.5s |

---

## 4. Personas

| Persona | Description | Key features |
|---|---|---|
| **Casual Saver (Free)** | Scrolls Insta/Pinterest, saves recipes, cooks occasionally | F1 import, library, basic calendar |
| **Home Cook Pro (Pro)** | Cooks 3–5×/week, big library, voice notes, pantry | F1, F5, F8, F10, sharing |
| **Daily Cook / Power User (AI Pro+)** | Cooks daily, wants the live partner and all agents | F3, F4, F11 — the full AI surface |
| **Family / Cloud kitchen / Small hotel (Team)** | Shared library, shared pantry & calendar, roles, pooled minutes | F7 workspaces, F5, F8 |
| **Hotel group / Multi-outlet (Enterprise)** | Multi-workspace org, SSO, SLA, audit, custom retention | F7 Enterprise, admin console |

---

## 5. Scope & Platforms

- **In scope (v1):** iOS 15+ and Android 10+ phones; tablets get responsive layouts. English + Hindi at launch for AI voice; full UI language set per F9.
- **Out of scope (v1):** Wear OS/watchOS apps, smart-display apps, web app (a read-only shared-recipe web viewer **is** in scope for F6), smart-appliance control, own grocery fulfillment.
- **Non-goals:** general-purpose AI chat (the AI is food-scoped — see F2), social network with public profiles (community is in-app only, F12).

---

## 6. Glossary

| Term | Meaning |
|---|---|
| **Recipe** | Structured entity: title, description, ingredients[], steps[], timers, servings, cuisine, tags, media, source attribution, nutrition (optional). Stored as `schema.org/Recipe`-compatible JSON. |
| **Cooking Partner session** | A live voice (+camera) AI session bound to one recipe, with a task list, running on the realtime AI stack (see `09-AI-System-Design.md`). |
| **Agent** | A scoped, tool-using AI worker (Shopping, Nutrition, Budget, Learning, Recipe Improvement, Event Planning, Kitchen Management). |
| **Workspace (WS)** | A shared container with members, roles, shared library/pantry/calendar. |
| **Vault** | The E2E-encrypted envelope around recipe content (F6). |
| **Proposal** | An AI-fetched recipe in Discovery chat awaiting the user's add/discard decision. |
| **Memory** | Long-term per-user recall store: cook history, session summaries, preferences, embeddings (F11). |

---

## 7. Feature Requirements

> Every requirement has an ID (`FR-x.y`). Acceptance criteria are testable. Plan gating refers to the entitlement matrix in §9.

---

### F1 — Social Import, Manual Recipes & Voice Notes

**Purpose.** From any app (Instagram, X, Pinterest, Reddit, TikTok, YouTube, Facebook, browser), the user taps the app's native **Share** button, picks **Uneats** from the share sheet, and the post/video/image is saved to their account. Users can also author recipes manually and dictate them as voice notes.

**Functional requirements**

- **FR-1.1 Share target.** Uneats registers as a share target on both platforms: iOS Share Extension + Android `ACTION_SEND`/`ACTION_SEND_MULTIPLE` intent filters, accepting `text/plain` (URLs), `image/*`, and `video/*`. If the user is logged in, the shared item is enqueued for ingestion and saved to the database; confirmation toast + push when processed. If not logged in, the share is cached locally and processed after next login.
- **FR-1.2 Ingestion pipeline.** For a shared URL: resolve → fetch metadata (oEmbed/og-tags) → if video post, fetch the video via the ingestion service (yt-dlp/Apify class fetchers) → run the recipe extraction model (Gemini video understanding direct → structured `Recipe` JSON; audio transcription + on-screen text + frames handled natively) → save with **source attribution** (platform, author, original URL, thumbnail). For images/screenshots: vision-model OCR + structuring. For pure text posts: LLM structuring. See `09-AI-System-Design.md` §Recipe Extraction.
- **FR-1.3 In-app review.** Saved items appear in **Library → Imports** with processing states (`queued / processing / ready / failed / not-a-recipe`). Failed items can be retried, edited manually, or saved as bookmark-with-notes.
- **FR-1.4 Duplicates & re-import.** Same canonical URL re-shared by the same user → dedupe with a toast ("Already in your library"); different users get independent copies.
- **FR-1.5 Manual create.** Full recipe editor: title, photos, description, servings, prep/cook time, ingredients (name, qty, unit, optional group headers), numbered steps with per-step timers and optional media, cuisine, course, diet tags, notes. Autosave drafts.
- **FR-1.6 Voice notes → recipe.** In the editor or from a global mic button, the user dictates ingredients and procedure free-form; speech-to-text (locale-aware, incl. code-mixed Hinglish) streams to text; an LLM structures the transcript into the recipe schema in real time; user reviews and saves. The raw audio + transcript are attached to the recipe.
- **FR-1.7 Library.** Personal recipe list with search (full-text + ingredient), tags, collections/folders, cuisine/diet filters, sort (recent, A–Z, last cooked, most cooked), and bulk actions (tag, move, delete, export).
- **FR-1.8 Offline.** Cached recipes (metadata + images) are viewable offline; edits queue and sync when online.

**Acceptance criteria**

- Sharing a public Instagram Reel URL → recipe appears in Library with ≥90% field accuracy on the standard test set within 60s p95.
- Voice note of 90s in Hindi → structured recipe with ingredients and steps, no crashes, transcript stored.
- Airplane mode: cached recipes open; new edits sync on reconnect without conflicts dialog for single-device edits.

**Edge cases:** private/deleted posts (graceful `not-a-recipe` + manual fallback), login-wall content, 60-min+ videos (reject with message), non-food shares.

**Plan gating:** social import 10/mo Free, unlimited* paid; voice notes 5/mo Free, 60/mo Pro, unlimited* AI Pro+ (*fair-use, §9).

---

### F2 — AI Recipe Discovery (food-scoped chat with web fetch)

**Purpose.** A chat where the user describes what they want ("something spicy with paneer, 20 minutes, no onion-garlic") and the **food-only AI** searches the internet — blogs and social media — and returns a recipe, then asks to file it.

**Functional requirements**

- **FR-2.1 Domain scoping.** The assistant is system-prompted and tool-limited to food/recipes/cooking/nutrition/grocery topics. Off-topic requests get a polite refusal + redirect ("I'm your cooking partner — ask me anything about food").
- **FR-2.2 Web + social fetch tools.** Tools: `web_search`, `fetch_page`, `social_fetch` (same ingestion stack as F1), `youtube_transcript`, `recipe_site_parse`. Results returned as **citation/source cards** (title, site, thumbnail, link).
- **FR-2.3 Proposal flow.** The AI composes a structured recipe from gathered sources (with citations) and presents a **proposal card**: "Add to your recipe list?" → `Add` writes it to the library (respecting import caps) with `source: ai-discovery` + citations; `No thanks` discards the card **but the chat remains accessible in AI chat history**. User can also ask for variants ("make it vegan") before deciding.
- **FR-2.4 Chat history.** Full history with retention per plan (7d Free / 1yr Pro / unlimited AI Pro+); searchable; a discarded proposal can be added later from history.
- **FR-2.5 Personalization.** The discovery AI reads the user's dietary prefs, cuisine prefs, skill level, and pantry context (with consent toggles) to rank proposals.
- **FR-2.6 Entry points.** Home screen search bar ("Ask Uneats"), dedicated AI tab, and "Find similar" on any recipe.

**Acceptance criteria**

- A query for a known dish returns a structured proposal with ≥1 working source citation in ≤15s p95.
- Off-topic query ("write me a poem about taxes") → refusal redirect, no tool spend beyond one LLM turn.
- Discarded proposal is retrievable from history and addable, subject to current caps.

**Edge cases:** no results found (offer to generate an original recipe, clearly labeled "AI-created"), conflicting sources (show both citations), paywalled sources (cite, note access).

**Plan gating:** messages/day caps per §9; chat retention per §9.

---

### F3 — Cooking Partner (live voice + camera guided cooking)

**Purpose.** The flagship. From any recipe, the user starts a Cooking Partner session: mic and camera on; the AI guides from start to finish, answers questions, watches the cook's progress via camera, replans around substitutions, auto-completes a task list, speaks with on-screen subtitles, and ends on command or automatically at recipe completion. Experience bar: "exactly like the Gemini Live feature in the Gemini app."

**Functional requirements**

- **FR-3.1 Entry & setup.** "Start Cooking Partner" primary CTA on every recipe screen (Ember Saffron). Pre-session sheet: servings, dietary tweaks, camera on/off (voice-only allowed), language, voice. Sessions consume plan minutes (§9).
- **FR-3.2 Live conversation.** Realtime speech-to-speech session (Gemini Live primary). Natural interruption (barge-in): user can cut in mid-sentence ("wait, how much salt?"). The AI speaks with **subtitles** rendered live (white text + 70% black scrim per design system), and the user can type instead of speak.
- **FR-3.3 Guided flow.** The AI walks the recipe step-by-step: e.g., it instructs "turn on your stove to medium," waits for the user's confirmation ("done" / voice affirmative), then advances. It answers ad-hoc questions at any point without losing place.
- **FR-3.4 Vision path-check.** With camera on, the app streams frames (1 FPS) to the session; the AI compares the user's visible progress against the recipe's expected state per step (and, when the recipe came from video, against the reference video's extracted step timeline). If the user is off-path (e.g., onions burning, wrong consistency), the AI proactively flags it.
- **FR-3.5 Substitution replanning.** If the user changes an ingredient mid-cook ("I don't like vanilla, I used chocolate"), the AI updates the recipe model **and replans all pending tasks** (quantities, timings, technique changes) accordingly, announcing the change. All changes logged to the session record.
- **FR-3.6 Own-recipe intelligence.** When cooking a user-authored or freeform recipe, the AI analyzes the ingredients present and infers/guesses the next ingredients and steps when the user improvises, asking for confirmation when confidence is low.
- **FR-3.7 Task engine.** The recipe compiles to a **task list** (prep tasks, per-ingredient additions, per-step processes, timers). As ingredients are added and processes complete — detected via user confirmation, vision, or timer expiry — tasks auto-mark complete with a satisfying tick (Herb green). The task list is visible on screen and is the AI's working state.
- **FR-3.8 Timers.** AI sets named timers ("simmer 8 min") visible on screen and as persistent notifications; multiple concurrent timers; timer end → AI resumes guidance.
- **FR-3.9 Session control.** **End Recipe** button (saffron, always visible) ends the session immediately with a summary. If the recipe completes (final task done) and the user doesn't end, the session **auto-ends** after delivering the closing summary.
- **FR-3.10 Session resilience.** Connection drop → auto-reconnect with session resumption; if unrecoverable, session state (task list position) persists locally and the session can resume where it left off. Long sessions use context compaction (see `09-AI-System-Design.md`).
- **FR-3.11 Summary → memory.** On end: summary card (what was cooked, substitutions, duration, photos) saved to cook history + long-term memory (F11); optional rating/notes; inventory auto-decrement prompt (F8/F5).
- **FR-3.12 Background behavior.** Session continues with screen locked (audio keeps playing, mic active, ongoing-notification on Android / background audio on iOS); camera frames pause when app is backgrounded and resume on return.
- **FR-3.13 Safety.** The AI includes basic kitchen-safety guardrails (burn/fire/food-safety warnings) and disclaims that it can make mistakes; camera frames are processed for the session and not retained beyond the session summary unless the user saves photos.

**Acceptance criteria**

- Full guided cook of the standard 5-recipe test suite completes with task list advancing correctly, at least one substitution replan handled coherently.
- Interruption: user barge-in yields AI response ≤1.5s p50 after user stops speaking.
- Voice-only mode works end-to-end with camera denied.
- Auto-end fires within 30s of final task completion if user takes no action.
- Kill app mid-session → relaunch → "Resume session?" restores task state.

**Edge cases:** poor lighting (degrade vision gracefully, rely on confirmations), noisy kitchen (VAD tuning), multiple people talking, user skips steps deliberately.

**Plan gating:** minutes per §9 (5/mo Free, 60/mo Pro, 250/mo AI Pro+, 100/seat/mo pooled Team — normative §9.3 table); camera vision full on AI Pro+, limited/trial on lower tiers; minute-pack add-ons purchasable.

---

### F4 — Agent Hub (agentic features)

**Purpose.** Beyond chat: scoped agents that *do things*. Entry: Agent Hub tab + voice commands ("order what I'm missing for the recipes I saved this week") + chat prompts.

**Functional requirements (common)**

- **FR-4.1 Agent framework.** All agents are tool-using workers with: scoped toolsets, per-plan run caps (safety hard caps), run logs, and a uniform confirm-before-act pattern for anything spending money or mutating shared data. Voice or text invocation.
- **FR-4.2 Shopping Agent.** Given selected recipes or "what I'm missing," it computes the missing-ingredients delta against pantry inventory (F8), searches products on linked grocery platforms, drafts a cart, shows price comparison, and on user confirmation checks out. **Auto-buy** (AI Pro+, role-gated in Team) executes purchase via the user's linked shopping account + linked payment method, always with a final user confirmation step and per-transaction cap. v1 rails: deep-link/cart hand-off to quick-commerce apps (Blinkit/Zepto/Instamart) + ONDC buyer-side integration (BigBasket) where available — see `03-Tech-Stack.md` §Grocery and `02-Market-Research.md`.
- **FR-4.3 Nutrition Coach.** Per-recipe and per-day macro/micronutrient analysis, goal tracking (calories, protein, allergies), nudges ("swap cream for cashew paste to cut 120 kcal"). Runs capped per plan.
- **FR-4.4 Budget Agent.** Tracks grocery spend (from shopping runs + manual entry), per-recipe cost estimates, cheaper-substitution suggestions, monthly budget alerts.
- **FR-4.5 Learning Agent.** Teaches the user to cook better: technique explainers, skill progression paths, post-session feedback ("your onions were over — next time medium flame"), quizzes on request.
- **FR-4.6 Recipe Improvement Agent.** Analyzes a recipe (structure, ratios, reviews of similar dishes, user's past ratings) and proposes concrete improvements as a diff the user can accept into a new version.
- **FR-4.7 Event Planning Agent.** Plan a meal for N guests/date: menu proposal from library + discovery, scaled quantities (uses F10), consolidated shopping list → Shopping Agent, cook-day schedule with parallel-task timeline.
- **FR-4.8 Kitchen Management Agent.** Personal tier: pantry insights (expiring soon → recipe suggestions), restock reminders, appliance-agnostic checklists. Team tier: prep lists per station, stock par-level alerts, task assignment to members, wastage log.
- **FR-4.9 Runs & caps.** Each run is logged (agent, input, tools called, output, cost) for transparency; per-plan hard caps prevent runaway spend; over-cap → friendly paywall with add-on/upgrade path.

**Acceptance criteria**

- Shopping Agent on 3 saved recipes with 60% pantry overlap → correct missing-items cart draft in ≤45s.
- Auto-buy cannot trigger without explicit per-run confirmation and linked account + payment.
- Every agent run is visible in a Run History screen with tool-call detail.

**Edge cases:** out-of-stock items (substitute or skip with notice), delivery-area unsupported (graceful fallback to list export), price drift between draft and checkout (re-confirm if delta > 10%).

---

### F5 — Meal Calendar & Reminders

**Functional requirements**

- **FR-5.1 Calendar.** Month/week/day views; book recipes onto slots (breakfast/lunch/dinner/snack); drag to move; recurring meals; notes per slot. Team: shared workspace calendar.
- **FR-5.2 Push reminders.** For each booked meal, schedule local push notifications (default: morning-of + 1h before; user-configurable). Free tier: 3 active reminders.
- **FR-5.3 Calendar ↔ inventory.** Booking a meal checks inventory (F8) for quantity *and* quality/expiry of each ingredient and flags missing/insufficient/expiring items on the calendar entry; one tap → add missing to shopping list (→ F4 Shopping Agent).
- **FR-5.4 Post-cook consumption.** After a cooked meal (via Partner session summary or manual "cooked it"), offer to decrement inventory quantities accordingly.
- **FR-5.5 Serving-aware scaling.** Changing servings on a calendar entry scales ingredient requirements (uses F10) before inventory checks and shopping deltas.

**Acceptance criteria:** booked meal fires both reminders at configured times with the app killed; inventory flagging catches an expired ingredient on the planned date.

---

### F6 — Sharing, Cook Together & E2E Vault

**Functional requirements**

- **FR-6.1 Share links.** Any recipe → unique share link (`{APP_BASE_URL}/r/{token}`; locally `http://localhost:8081/r/{token}`). Recipient (given access) views the recipe in a read-only web/app view. Link states: active / revoked / expired. Free: 3 active links.
- **FR-6.2 Cook together.** Link recipients with the app can join a **shared Cook Together session**: one host runs a Cooking Partner session; participants see the task list, timers, and step position live (Realtime) and can chat. (Full multi-user live AI co-presence is v1.5; v1 = shared task/timer/step state.)
- **FR-6.3 E2E encryption (Vault).** Recipe content is end-to-end encrypted: per-collection DEKs (XChaCha20-Poly1305) wrapped by user keys; sharing re-encrypts the DEK to the recipient's public key (Curve25519 box). Server stores ciphertext only. Design in `10-Security-RBAC-E2E.md`. Rationale: recipes are commercial assets — the app will be used in **hotel kitchens**, so recipe IP must be protected even from Uneats itself.
- **FR-6.4 Access management.** Per-link permissions (view / cook-together), expiry, revoke; share to workspace = encrypt to workspace key.
- **FR-6.5 Key recovery.** WhatsApp-style: recovery phrase / password-derived KEK backup; losing keys + recovery = unrecoverable by design (messaging to users must be explicit).

**Acceptance criteria:** shared link opens for recipient without a Uneats account (web view) when permitted; revoked link 403s; server DB dump contains no plaintext recipe bodies for vault-enabled recipes.

---

### F7 — Workspaces & RBAC (households, hotels, restaurants)

**Functional requirements**

- **FR-7.1 Create workspace.** Any eligible plan (§9) creates a workspace: name, type (Home / Cloud kitchen / Hotel / Restaurant), avatar. Creator becomes **Owner**.
- **FR-7.2 Roles.** Built-in roles: Owner, Admin, Editor (create/edit recipes, manage pantry/calendar), Member (view + cook), plus Team-tier custom role bundles. Only the workspace creator (Owner) can initially add people; Owners/Admins can thereafter per role permissions.
- **FR-7.3 Email invite flow.** Owner enters email → invite created → invitee receives **push notification** (if they have the app) **and** an entry in the app's **Inbox**: "{Owner} invited you to join {Workspace}" with **Accept / Decline**. Accept → membership active + notification to **both** owner and new member. Decline → notification to both. Pending invites visible to Owner (resend/revoke).
- **FR-7.4 Join-request flow.** A user can search a workspace by name → send a **join request** → Owner (or members whose role grants `members.approve`) see it in Inbox + push → Accept adds the requester (notifications to both), Decline notifies both. Accepted requesters can later invite others only if their role allows.
- **FR-7.5 Workspace surfaces.** Shared recipe library (with WS-level encryption key), shared pantry inventory, shared meal calendar, member list with role management, and per-plan seats (10 included on Team; extra seats ₹149/seat/mo).
- **FR-7.6 Leaving/removal.** Members can leave; Owner/Admin can remove (with confirmation + notification); ownership transfer supported; deleting a workspace requires Owner + typed confirmation, with 7-day soft-delete.
- **FR-7.7 Audit log (Team+).** Membership changes, role changes, recipe edits, deletions — 30-day retention on Team, 1–7 yr on Enterprise.

**Acceptance criteria:** full invite accept and decline paths deliver both push and inbox entries to both parties; the join-request flow behaves identically (both parties notified on accept and on decline); a Member-role user cannot access admin actions (enforced server-side via RLS, not just hidden UI).

---

### F8 — Pantry Inventory

**Functional requirements**

- **FR-8.1 Stock items.** Users add ingredients in stock with: name (localized per F9), **quantity** (value + unit), **quality** (grade/freshness note: fresh / good / use-soon / poor), **manufacturing date**, **expiry date**, location (fridge/pantry/freezer), brand, barcode (optional), purchase price (feeds Budget Agent).
- **FR-8.2 Status views.** Filtered lists: **In stock**, **Missing** (needed by planned meals/saved recipes but absent), **Run out** (quantity 0 / below threshold), **Expired** (past expiry), **Expiring soon** (within N days, configurable). Color semantics: Herb green / Ghee amber / Chili red per design system, always paired with icon + label.
- **FR-8.3 Entry modes.** Manual, voice (STT → structured line items), receipt photo (vision parse), barcode scan (v1.5), and quick-add from any recipe ("add ingredients to pantry").
- **FR-8.4 Deduction & thresholds.** Consumption from cooked meals (F5.4) decrements quantities; low-stock thresholds per item trigger "run out soon" state.
- **FR-8.5 Integration points.** Calendar checks (F5.3), Shopping Agent delta (F4.2), Kitchen Management Agent (F4.8), cooking substitutions ("you're out of cream — use cashew paste?").
- **FR-8.6 Team inventory.** Shared workspace inventory with role-based edit rights and change attribution.

**Acceptance criteria:** adding an item with past expiry date immediately appears in Expired with red icon+label; cooking a 4-serving pasta decrements tomato qty correctly after user confirms.

---

### F9 — Multilingual (UI, AI & ingredient localization)

**Functional requirements**

- **FR-9.1 UI languages.** Full UI localization at launch: English + Hindi + Tamil + Telugu + Bengali + Marathi + Kannada + Malayalam + Gujarati + Punjabi, plus major world languages (Spanish, French, German, Portuguese, Arabic, Japanese). RTL support for Arabic/Urdu. Language switcher in onboarding + settings; per-user default.
- **FR-9.2 AI languages.** AI chat, Cooking Partner voice, and all agents operate in the user's language, including code-mixed speech (Hinglish etc.). Voice: Gemini Live native-audio languages + Sarvam for Indic STT/TTS fallback (see `03-Tech-Stack.md`). Free tier AI voice: English + Hindi.
- **FR-9.3 Ingredient localization.** Canonical ingredient entities keyed language-independently ( ingredient_id ) with localized display names; a recipe saved in English shows "प्याज़" when UI is Hindi; pantry, shopping lists, and AI speech use the localized name. Users can add custom local names.
- **FR-9.4 Units.** Metric/Imperial toggle; Indian conventions supported (katori, teaspoon vs tbsp, gas-flame descriptors preserved in AI speech).

**Acceptance criteria:** switching UI to Tamil re-renders library, pantry item names, and AI subtitles in Tamil with no layout breakage (pseudo-localization + screenshot tests).

---

### F10 — Serving Prediction & Scaling

**Functional requirements**

- **FR-10.1 Serving prediction.** Given a prepared quantity, the AI predicts how many people it serves ("2 omelets → serves 2"). Shown on recipe cards, calendar entries, and post-cook summaries.
- **FR-10.2 Scaling engine.** Change servings → all ingredient quantities rescale with unit-aware rounding (2.5 eggs not 2.37), pan-size/time adjustment notes where relevant.
- **FR-10.3 AI Pro+ scale mode.** Bulk scaling for events/commercial (×20) with batching advice ("cook in 3 batches"), integrated with Event Planning Agent.

**Acceptance criteria:** scaling a 4-serving recipe to 7 produces sane quantities (manual QA suite of 50 recipes).

---

### F11 — Long-Term AI Memory

**Functional requirements**

- **FR-11.1 Memory store.** Persistent per-user memory: every cooked recipe (name, date/timestamp, servings, substitutions, rating), session summaries, stated preferences/dislikes, dietary facts, frequently cooked items. Stored structured + embedded (pgvector) for semantic recall.
- **FR-11.2 Recall.** User can ask (voice or text) with partial clues — "that thing I made two years ago with spinach and paneer, I think I fried the paneer first" → the AI searches memory and returns candidate recipe(s) with **name and timestamp** ("Palak Paneer — cooked 14 March 2024, 7:40 pm") and a one-tap open.
- **FR-11.3 Memory in context.** Discovery (F2), Partner sessions (F3), and agents (F4) read relevant memory automatically (e.g., "last time you found this too salty — reduce salt?"). User-visible "why I suggested this" chips.
- **FR-11.4 Control.** Memory screen: browse, edit, delete entries; per-category toggles (remember preferences / cook history / session summaries); "forget everything" wipe. Retention by plan: 30d Free, 2yr Pro, full AI Pro+.

**Acceptance criteria:** seeded 2-year-old cook event is recalled by ingredient+procedure query with correct name + timestamp in top-3 results.

---

### F12 — Community & Channels

**Functional requirements**

- **FR-12.1 Community page.** In-app forum where all Uneats users can interact: feed of public posts (recipes, tips, photos), like/comment, follow creators.
- **FR-12.2 Channels.** Users create channels (topic/cuisine/community, e.g., "Chettinad Kitchen", "Hostel Cooking") with name, description, cover, public/private; channel owners moderate (pin, remove, ban). Join/leave freely (public) or by approval (private).
- **FR-12.3 Recipe posts.** Posting a recipe to a channel creates a rich recipe card; any member can **"Add to my recipes"** (respecting their plan's import caps) and cook it (start a Partner session from it).
- **FR-12.4 Safety.** Report/block, content moderation pipeline (auto + human review queue), community guidelines, NSFW/spam filters. Hotel/workspace content never appears in community by default.
- **FR-12.5 Profiles.** Lightweight: display name, avatar, bio, cooked-count badge, channels owned. No public follower-graph pressure mechanics.

**Acceptance criteria:** post → appears in channel feed in ≤2s; "Add to my recipes" files the full structured recipe; report flow lands in moderation queue.

---

## 8. Pricing & Packaging (India-first, INR)

| Plan | Monthly | Yearly | Change vs draft |
|---|---|---|---|
| **Free** | ₹0 | ₹0 | — |
| **Pro** | **₹349** | **₹2,999** | Lowered from ₹399/₹3,999 for conversion |
| **AI Pro+** | **₹899** | **₹7,999** | Raised from ₹699/₹5,999 (2026-10-23) with the partner-minute cut; covers AI COGS |
| **Team** (Workspace) | **₹2,499** | **₹22,999** | Monthly kept; better annual |
| **Enterprise** | Custom | Custom | Not self-serve; sales-led |

**Plan → audience**

| # | Plan | Audience |
|---|---|---|
| 1 | Free | Try, save, build the habit |
| 2 | Pro | Home cooks who save a lot + light AI |
| 3 | AI Pro+ | Daily cooks: live partner + all agents |
| 4 | Team | Families++ / cloud kitchens / small hotels / restaurants |
| 5 | Enterprise | Hotel groups, multi-outlet — not self-serve |

**Add-ons**

| Add-on | Price (indicative) | Who |
|---|---|---|
| Cooking Partner **+60 min** | ₹99 | Free/Pro overflow |
| Cooking Partner **+300 min** | ₹399 | Pro |
| Extra Team seat | ₹149/mo | Team |
| Extra workspace | ₹2,499/mo | Team |
| Priority voice pack / premium TTS | ₹79/mo | AI Pro+ optional |

**Other ways to pay (added 2026-12-24)**

| Option | Price | Notes |
|---|---|---|
| Weekly | Pro ₹129, AI Pro+ ₹329 | No trial |
| Lifetime | Pro ₹7,999, once | Pro only: AI tiers carry a running cost per month |
| Free trial | 7 days | Yearly Pro and AI Pro+, first-time subscribers only |
| Closing offer | Pro yearly ₹2,099 for the first year, then ₹2,999 | Shown once, when a first-time visitor closes the upgrade screen |

**Billing rails:** iOS/Android store IAP via RevenueCat; Razorpay (UPI/cards) for web-direct and Team/Enterprise invoicing (GST invoices, PO on Enterprise). Yearly = ~2.4–4 months free effective discount. All "Unlimited*" values are fair-use with soft caps to protect AI COGS (abuse throttles, never silent cutoffs).

---

## 9. Entitlement Matrix (feature gating — normative)

### 9.1 Recipes & Library

| Feature | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| Manual create recipes | ✓ | ✓ | ✓ | ✓ shared | ✓ |
| Recipe library / search / tags | ✓ caps | ✓ higher | ✓ unlimited personal | ✓ WS library | ✓ |
| Social import (IG/X/Pinterest/Reddit…) | **10/mo** | **Unlimited*** | Unlimited* | Unlimited* pooled | Custom |
| Voice note → recipe (STT) | **5/mo** | **60/mo** | **Unlimited*** | Pooled fair use | Custom |
| Offline view cached recipes | ✓ | ✓ | ✓ | ✓ | ✓ |
| Export recipe (PDF) | — | ✓ | ✓ | ✓ | ✓ |

### 9.2 AI Discovery

| Feature | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| AI discovery chat | **15 msgs/day** | **100 msgs/day** | **Unlimited*** | Pooled seat budget | Custom |
| Web/social recipe fetch tools | ~ basic | ✓ | ✓ | ✓ | ✓ |
| Add proposal to library | ✓ within import caps | ✓ | ✓ | ✓ | ✓ |
| Chat history retention | **7 days** | **1 year** | **Unlimited** | WS policy | Custom retention |
| Citations / source cards | ✓ | ✓ | ✓ | ✓ | ✓ |

### 9.3 Cooking Partner

| Feature | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| Sessions (minutes) | **5 min/mo** | **60 min/mo** | **250 min/mo** | **100 min/seat/mo** (pool option) | Custom |
| Mic + voice coach | ✓ in minutes | ✓ | ✓ | ✓ | ✓ |
| Camera / vision path check | — (trial: first 2 of the 5 min) | ~ limited | ✓ full | ✓ | ✓ |
| Subtitles | ✓ | ✓ | ✓ | ✓ | ✓ |
| Task list + auto complete | ✓ | ✓ | ✓ | ✓ | ✓ |
| Substitutions replan pending tasks | ~ basic | ✓ | ✓ advanced | ✓ | ✓ |
| Own-recipe next-step intelligence | — | ~ | ✓ | ✓ | ✓ |
| End / auto-end session | ✓ | ✓ | ✓ | ✓ | ✓ |
| Session summary → memory | ~ | ✓ | ✓ | ✓ | ✓ |
| Extra minutes pack | Add-on | Add-on | Add-on | Add-on | Custom |

### 9.4 Agents

| Agent / capability | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| Agent hub access | Preview | ✓ partial | ✓ all | ✓ all + kitchen | ✓ |
| Nutrition Coach | **3 runs/mo** | **30/mo** | Unlimited* | Pooled | Custom |
| Budget Agent | — | ✓ | ✓ | ✓ | ✓ |
| Learning Agent | — | ✓ basic | ✓ full | ✓ | ✓ |
| Recipe Improvement | — | ✓ | ✓ | ✓ | ✓ |
| Event Planning | — | — | ✓ | ✓ | ✓ |
| Shopping Agent (search + cart draft) | — | **5 drafts/mo** | ✓ full | ✓ + role confirm | ✓ |
| Auto-buy with linked account | — | — | ✓ (user confirm) | ✓ role-gated | ✓ policy |
| Kitchen Management Agent | — | — | ~ personal | ✓ full | ✓ advanced |
| Agent runs hard cap (safety) | Low | Medium | High | Per seat | Custom |

### 9.5 Calendar & Inventory

| Feature | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| Meal calendar | **7-day** | Full | Full | Shared WS calendar | Multi-site |
| Push meal reminders | **3 active** | Unlimited | Unlimited | WS | Custom |
| Inventory items | **40** | **300** | **1,000** | **Shared unlimited*** | Custom |
| Qty + quality + mfg + expiry | ✓ | ✓ | ✓ | ✓ | ✓ |
| Missing / run-out / expired views | ✓ basic | ✓ | ✓ | ✓ | ✓ |
| Calendar ↔ inventory qty/quality | ~ | ✓ | ✓ | ✓ | ✓ |
| Serving prediction (F10) | ✓ basic | ✓ | ✓ + scale | ✓ | ✓ |
| Consume stock after cook | — | ✓ | ✓ | ✓ | ✓ |

### 9.6 Sharing, Memory & Language

| Feature | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| Share link (view) | **3 active links** | Unlimited | Unlimited | Admin controls | Advanced |
| Cook together | — | ✓ | ✓ | ✓ | ✓ |
| E2E Vault encryption | — | ✓ | ✓ | ✓ | ✓ + policy |
| Long AI memory recall | **30 days** | **2 years** | **Full history** | WS memory optional | Custom |
| Languages UI + AI (F9) | All UI; AI **EN + HI** | All supported | All + priority voices | All | All + custom |
| Ingredient name localization | ✓ | ✓ | ✓ | ✓ | ✓ |

### 9.7 Workspaces & Administration

| Feature | Free | Pro | AI Pro+ | Team | Enterprise |
|---|---|---|---|---|---|
| Personal use | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create workspace | — | **1 home WS (2 members)** | **1 home WS (5 members)** | **✓ paid WS** | Multi-WS / org |
| Roles RBAC | — | Basic | Basic | Full roles | Custom roles |
| Email invite accept/decline | — | ✓ | ✓ | ✓ | ✓ |
| Join requests + inbox | — | ✓ | ✓ | ✓ | ✓ |
| Seats included | — | 2 | 5 | **10 seats / WS** | Custom |
| Extra seat | — | — | — | **₹149/seat/mo** | Custom |
| Audit log | — | — | — | **30 days** | **1–7 yr** |
| SSO / SAML | — | — | — | — | ✓ |
| SLA | — | — | — | Best effort | **99.9%** |
| Admin console / multi-outlet | — | — | — | Basic | Full |
| Dedicated success | — | — | — | — | ✓ |
| Invoice / GST / PO | — | — | — | ✓ | ✓ |

\* "Unlimited" = generous fair-use with transparent soft caps.

---

## 10. Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Performance** | Cold start ≤2.5s p50; library search ≤300ms local; Partner voice round-trip p50 ≤1.2s; share→processed p95 ≤60s |
| **Reliability** | Crash-free ≥99.7%; Partner session auto-resume; ingestion pipeline retries ×3 with backoff; durable job queue (no lost shares) |
| **Offline** | Read cached recipes offline; queue edits/shares; conflict strategy = last-writer-wins per field, single-owner docs |
| **Scalability** | 100K MAU headroom on MVP infra; Partner sessions scale via ephemeral-token direct-connect (media doesn't hairpin through our API); job queues autoscale |
| **Security & privacy** | E2E vault (F6); encryption at rest; TLS 1.3; camera frames never stored beyond session by default; DPDP Act (India) + GDPR-aligned consent, data export, account deletion ≤30d |
| **Accessibility** | WCAG 2.1 AA contrast per design-system notes; dynamic type; subtitles always available in Partner sessions; full VoiceOver/TalkBack on core flows |
| **Localization** | All user-facing strings externalized; pseudo-loc CI check; RTL safe layouts |
| **Observability** | Structured logs, per-session AI cost telemetry, agent run tracing, Sentry crash reporting, analytics events (§11) |
| **Cost guardrails** | Per-plan AI hard caps; per-session cost ceiling alerts; cached embeddings; free-tier models for low-stakes tasks |

---

## 11. Analytics & Telemetry (key events)

`share_received`, `import_completed{platform,status}`, `recipe_created{mode:manual|voice}`, `discovery_message`, `proposal_shown`, `proposal_added`, `partner_session_started{recipe_id,camera}`, `partner_barge_in`, `partner_substitution`, `partner_task_completed`, `partner_session_ended{reason:auto|user|error}`, `agent_run{agent,tools}`, `cart_draft_created`, `autobuy_confirmed`, `meal_booked`, `reminder_fired`, `inventory_added{mode}`, `share_link_created`, `cook_together_joined`, `ws_invite_sent`, `ws_invite_resolved{accept|decline}`, `ws_join_request_resolved`, `memory_recall{succeeded}`, `channel_created`, `channel_post_added`, `paywall_shown{trigger}`, `plan_purchased{plan,term,rail}`.

North-star: **weekly Partner-assisted cooks per active user**.

---

## 12. Dependencies & Assumptions

- Gemini Live API (native audio + 1 FPS video) availability and pricing as researched in `03-Tech-Stack.md`; OpenAI Realtime as fallback.
- Social ingestion relies on third-party fetchers (yt-dlp/Apify class) — platform changes can break extractors; the pipeline must degrade gracefully (FR-1.3).
- India grocery auto-buy depends on rails that don't fully exist publicly (no Blinkit/Zepto APIs); v1 = deep links + ONDC where available (see `02-Market-Research.md` §Grocery).
- App-store billing policy in India per current Apple/Google rules at launch.

---

## 13. Risks & Open Questions

| Risk / Question | Impact | Mitigation |
|---|---|---|
| Live session reliability (2-min video/15-min audio caps, connection fragility) | Core feature quality | Session compression + resumption tokens engineered from day 1 (FR-3.10); per `09-AI-System-Design.md` |
| Social platform ToS on scraping | Legal/ingestion breakage | User-initiated "access on behalf" posture, no media storage, attribution, screenshot fallback |
| AI COGS blowout on unlimited tiers | Margin | Hard caps, minute packs, model routing (cheap models for structuring), telemetry per session |
| Auto-buy regulatory (UPI mandates, RBI pre-debit) | F4 scope | Confirmation-first design; ₹15,000 mandate cap handling; phased rollout |
| E2E key loss UX | Support burden | Explicit recovery-phrase onboarding, test restore flow |
| Indic native-audio quality variance | F9 promise | Sarvam STT/TTS fallback path; per-language launch gates |

**Open questions:** web/desktop app priority?; smart-display (Alexa/Hub) companion?; B2B POS/inventory (Petpooja/Posist) integrations for Enterprise?; recipe-creator monetization in community (Osta is attempting this)?

---

## 14. Out of Scope (v1)

Wearables, TV/smart-display apps, full web app (only shared-recipe viewer), appliance control (Oven/IoT), own grocery fulfillment, public REST API for third parties, recipe NFT/monetization marketplace, multi-host live co-presence in Partner sessions (v1.5).

---

*Cross-references: architecture → `04-Architecture.md`; schema → `05-Data-Model.md`; APIs → `06-API-Specification.md`; flows → `08-User-Flows.md`; AI internals → `09-AI-System-Design.md`; security → `10-Security-RBAC-E2E.md`; design → `11-Design-System.md`; build order → `12-Development-Roadmap.md`.*
