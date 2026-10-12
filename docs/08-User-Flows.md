# Choply — User Flows & State Machines

> Companion to `01-PRD.md`. Every flow references its FR IDs. All diagrams are Mermaid. Where a flow makes a promise (invites, join requests, auto-buy confirmation), that promise is **normative** — implement exactly as drawn.
>
> Conventions: `paywall-lite` = non-blocking upgrade prompt; `inbox` = in-app notification center; "toast" = transient in-app confirmation. Notification channels per §14.

---

## 1. App Onboarding

First-run path: install → language select (F9) → auth → dietary prefs → E2E key generation (F6) → paywall-lite → home. Design goal: account usable in <90s; keys generated **before** the user can create vault content so no plaintext migration is ever needed.

```mermaid
flowchart TD
    A[Install & first launch] --> B[Splash → Language select<br/>FR-9.1: EN + 9 Indic + world langs, RTL safe]
    B --> C{Auth method<br/>FR: phone OTP / Google / Apple}
    C -->|Phone| D[Phone + OTP via Clerk]
    C -->|Google/Apple| E[Native OAuth sheet (Clerk)]
    D --> F{New user?}
    E --> F
    F -->|Returning| G[Restore profile & keys<br/>prompt recovery phrase if new device]
    F -->|New| H[Dietary prefs: veg/vegan/jain/<br/>allergies, cuisines, skill level]
    H --> I[E2E key generation FR-6.5<br/>Curve25519 keypair + Argon2id KEK<br/>SHOW recovery phrase, require confirm]
    I --> J[Paywall-lite: plan picker<br/>skippable — default Free]
    G --> J
    J --> K[Home]
```

**Edge cases**
- OTP failure ×3 → cooldown 60s + voice-call OTP fallback.
- User skips recovery phrase → banner persists on home until confirmed (recipes created before confirmation are still encrypted; the phrase only gates *recovery*).
- Key restore on new device: phrase → derive KEK → unwrap DEKs. Wrong phrase → explicit "keys don't match" (never silently create a second keyring — that orphans old vault content).
- Language can be changed later in Settings; onboarding choice sets AI voice default too (FR-9.2; Free = EN/HI only).

---

## 2. F1 — Social Import

### 2a. Ingestion flow (FR-1.1 → FR-1.4)

```mermaid
flowchart TD
    A[OS Share Sheet → Choply] --> B{Logged in?}
    B -->|No| C[Cache share locally<br/>process after next login FR-1.1]
    C --> D
    B -->|Yes| D[Enqueue ingest job BullMQ<br/>state: queued]
    D --> E{URL / image / video / text?}
    E -->|URL| F[Resolve canonical URL<br/>dedupe check FR-1.4]
    F -->|Already in library| G[Toast: Already in your library]
    F -->|New| H[Fetch: yt-dlp → Apify → oEmbed]
    E -->|Image/screenshot| I[Vision OCR + structuring]
    E -->|Text post| J[LLM structuring]
    H --> K[Gemini video understanding<br/>→ structured Recipe JSON]
    I --> K
    J --> K
    K --> L{Validator: schema.org/Recipe zod<br/>+ confidence score}
    L -->|Pass| M[Save with source attribution<br/>state: ready]
    L -->|Low confidence| N[Save as needs-review<br/>FR-1.3 review UI]
    L -->|No recipe detected| O[state: not-a-recipe<br/>offer bookmark-with-notes]
    L -->|Fetch/parse error| P[state: failed<br/>retry ×3 with backoff]
    M --> Q[Library → Imports<br/>toast + push: recipe ready]
    N --> Q
    O --> Q
    P --> Q
```

### 2b. Share-extension UX sequence

```mermaid
sequenceDiagram
    participant IG as Instagram app
    participant OS as OS Share Sheet
    participant EXT as Choply Share Extension
    participant API as Hono API
    participant W as Ingest worker (Trigger.dev)
    participant APP as Choply app

    IG->>OS: User taps Share → Choply
    OS->>EXT: Deliver URL (text/plain)
    EXT->>API: POST /v1/imports (JWT from shared keychain)
    API-->>EXT: 202 { importId, state: queued }
    EXT-->>IG: Dismiss + toast "Saving to Choply…"
    API->>W: Enqueue ingest job
    W->>W: Fetch → Gemini extraction → validate
    W->>API: PATCH import { state: ready, recipeId }
    API->>APP: Push: "Recipe ready: Paneer Butter Masala"
    APP->>APP: Tap push → Library → Imports → recipe screen
```

**Edge cases**
- Not logged in (FR-1.1): extension writes to local queue (SQLite); on next login, app drains queue and enqueues. Toast wording: "Will be saved after you log in."
- Private/deleted post → `not-a-recipe` with manual fallback (FR-1.3); login-walled content → `failed` with reason `requires_login`.
- >60-min video → reject immediately with message (PRD F1 edge cases).
- Import caps (10/mo Free): exceeded → job completes but recipe saved as `needs-review` behind paywall-lite; never silently drop a share.
- Duplicate canonical URL, same user → dedupe toast, no job, no cap consumption.

---

## 3. F1 — Voice-Note-to-Recipe (FR-1.6)

```mermaid
flowchart LR
    A[Global mic button /<br/>editor mic] --> B[Record audio expo-audio<br/>locale from F9 setting]
    B --> C[Streaming STT<br/>Sarvam Saarika Indic/Hinglish<br/>Deepgram Nova-3 EN]
    C --> D[Live transcript +<br/>LLM structuring preview<br/>ingredients/steps fill in real time]
    D --> E{User stops recording}
    E --> F[Review screen: structured recipe<br/>+ transcript, edit any field]
    F -->|Save| G[Save recipe; attach<br/>raw audio + transcript]
    F -->|Re-record section| B
    F -->|Discard| H[Nothing saved; cap not consumed]
```

**Edge cases**
- 90s Hindi voice note must structure without crash (acceptance criteria); max duration 10 min per note.
- Code-mixed Hinglish → Saarika primary; if locale confidence low, offer language switcher on the review screen and re-run STT.
- No network mid-recording → audio cached locally, structured on reconnect (queued edit, FR-1.8).
- Caps: 5/mo Free, 60/mo Pro, unlimited* AI Pro+ — count only on **save**, not on discard.

---

## 4. F2 — AI Discovery & Proposal Flow (FR-2.1–2.6)

```mermaid
flowchart TD
    A[Entry: Home Ask Choply / AI tab /<br/>Find similar FR-2.6] --> B[User query: something spicy<br/>with paneer, 20 min, no onion-garlic]
    B --> C{On-topic? FR-2.1}
    C -->|No| D[Polite refusal + redirect<br/>one LLM turn max, no tool spend]
    C -->|Yes| E[Tools: web_search, fetch_page,<br/>social_fetch, youtube_transcript,<br/>recipe_site_parse]
    E --> F[Compose structured recipe<br/>+ citation/source cards FR-2.2]
    F --> G[Proposal card:<br/>Add to your recipe list?]
    G -->|Add| H{Import cap OK?}
    H -->|Yes| I[Save to library<br/>source: ai-discovery + citations]
    H -->|No| J[Paywall-lite; proposal stays<br/>in chat history]
    G -->|No thanks| K[Discard card — chat REMAINS<br/>in history FR-2.3/2.4]
    K --> L[Later: open history →<br/>add proposal subject to current caps]
    G -->|Variant request| M[Make it vegan → revise proposal<br/>loop back to G]
    M --> G
```

**Edge cases**
- No results → offer clearly-labeled "AI-created" original recipe (FR F2 edge cases).
- Conflicting sources → show both citations, do not silently pick.
- Paywalled source → cite with access note.
- Personalization (FR-2.5) reads dietary prefs/pantry only with consent toggles on; "why I suggested this" chip shown (FR-11.3).

---

## 5. F3 — Cooking Partner: Full Session State Machine

The normative state machine for FR-3.1 → FR-3.13. Every transition is implemented by the **session supervisor** (see `09-AI-System-Design.md` §3). Substates of `Active` are non-exclusive where noted (e.g., `TimerRunning` overlaps `Guiding`).

```mermaid
stateDiagram-v2
    [*] --> Setup
    Setup: Setup (FR-3.1)\nservings, dietary tweaks,\ncamera on/off, language, voice
    Setup --> Connecting: Start session\n(minutes balance > 0)
    Setup --> [*]: Cancel

    Connecting: Connecting\nephemeral token → LiveKit room\n→ Gemini Live session
    Connecting --> Active: Live session established\n+ task list compiled
    Connecting --> Ended_error: token/connect failure (×3 retries)

    state Active {
        [*] --> Guiding
        Guiding: Guiding (FR-3.3)\ninstruct step → wait confirmation
        AwaitingConfirmation: AwaitingConfirmation\n"done?" / voice affirmative
        Answering: Answering\nad-hoc question, place preserved
        TimerRunning: TimerRunning (FR-3.8)\nnamed timers, concurrent
        VisionChecking: VisionChecking (FR-3.4)\n1 FPS frames vs step expectation
        Replanning: Replanning (FR-3.5)\nsubstitution → rewrite pending tasks

        Guiding --> AwaitingConfirmation: step instruction delivered
        AwaitingConfirmation --> Guiding: confirm (user / vision / timer / inference)\n→ markTaskComplete, advance
        Guiding --> Answering: user barge-in (FR-3.2)
        AwaitingConfirmation --> Answering: barge-in
        Answering --> Guiding: answer delivered
        Answering --> AwaitingConfirmation: answer delivered, step pending
        Guiding --> TimerRunning: setTimer (e.g. simmer 8 min)
        TimerRunning --> Guiding: timer expired → resume guidance
        Guiding --> VisionChecking: camera on, periodic keyframe
        VisionChecking --> Guiding: on-path
        VisionChecking --> AwaitingConfirmation: off-path detected (FR-3.4)\n→ proactive flag + ask
        Guiding --> Replanning: substitution detected\n("I used chocolate instead")
        Replanning --> Guiding: replanTasks → pending tasks rewritten\n+ announce change + log session_events
    }

    Active --> Paused: app backgrounded / screen locked (FR-3.12)\naudio+mic continue, camera frames pause
    Paused --> Active: foreground → resume camera
    Active --> Reconnecting: network drop / GoAway /\nWebSocket ~10-min rotation (FR-3.10)
    Reconnecting --> Active: resume via session-resumption token (2h)\n+ compressed context
    Reconnecting --> Ended_error: unrecoverable after backoff\n(state persisted locally → Resume later)

    Active --> Summary: End Recipe button (user)\nOR final task complete (auto, FR-3.9)\nOR minutes exhausted
    Summary: Summary (FR-3.11)\ncook card, substitutions, photos,\ninventory decrement prompt, → memory F11
    Summary --> Ended_user: user ended
    Summary --> Ended_auto: auto-end within 30s of final task
    Summary --> Ended_limit: minutes exhausted

    Ended_user --> [*]
    Ended_auto --> [*]
    Ended_limit --> [*]
    Ended_error --> [*]
```

**Minutes-exhausted sub-flow (normative):** at 2 min remaining → AI announces "about two minutes left" + in-app banner; at 0 → AI delivers a graceful closing ("let's wrap up — your task list is saved"), session transitions `Active → Summary → Ended_limit`, paywall-lite offers minute-pack add-on (₹99/+60, ₹399/+300). Never cut mid-sentence.

**Camera-denied path (FR-3.3 voice-only):** `Setup` records `camera: off`; `VisionChecking` is never entered; all completion detection falls back to user confirmation + timers; AI proactively verbalizes check-ins more often. This path must pass the same acceptance suite as the camera path.

**Edge cases**
- Barge-in during `TimerRunning` announcement → AI yields ≤1.5s p50 after user stops speaking (acceptance criteria).
- Off-path flag dismissed twice for the same step → stop flagging that step (don't nag); log `vision_nudge_dismissed`.
- Substitution during `TimerRunning` → timer preserved unless the replan invalidates it (e.g., technique change); replan response includes `invalidateTimerIds`.
- Poor lighting → vision confidence drops below threshold → supervisor degrades to confirmation-driven completion (FR F3 edge cases), tells the user once.
- Kill app mid-session → relaunch → "Resume session?" restores task state from local persistence (acceptance criteria).

---

## 6. F3 — Task-Engine Lifecycle (FR-3.7)

Recipe compiles to a task list at session start; the task list is the AI's working state. Completion sources and confidence: **user confirm = 1.0**, **timer expiry = 0.9**, **vision diff = 0.7 threshold** (below → ask for confirmation), **AI inference from transcript = 0.6** (always confirmed verbally).

```mermaid
sequenceDiagram
    participant U as User
    participant APP as Choply app (RN)
    participant LK as LiveKit Agent worker
    participant VD as Vision-diff worker
    participant DB as Supabase

    APP->>LK: Start session { recipeId }
    LK->>DB: Compile recipe → task list\n(prep / ingredient-add / process / timers)
    DB-->>LK: TaskList (persisted, session_events)
    LK-->>APP: Render task list (Realtime)

    U->>APP: "done" (voice) or taps tick
    APP->>LK: confirm(taskId) — confidence 1.0
    LK->>DB: markTaskComplete → tick (Herb green)

    VD->>LK: keyframe diff: onions translucent\nconfidence 0.82 ≥ 0.7
    LK->>APP: "Looks like the onions are done — shall I tick this?"
    U->>LK: "yes" → markTaskComplete

    LK->>APP: setTimer("simmer", 8min)
    APP->>APP: Timer expires → confidence 0.9\nauto-complete + AI resumes guidance

    LK->>DB: All completions logged to session_events\n(feeds summary + memory F11)
```

**Edge cases**
- Conflicting signals (vision says done, user says not yet) → user confirmation always wins.
- User deliberately skips a step → task marked `skipped`, dependent tasks re-validated.
- Completion signals during `Reconnecting` → queued client-side, applied in order on resume.

---

## 7. F4 — Shopping Agent Flow (FR-4.2)

v1 checkout = deep-link/cart hand-off to quick-commerce (Blinkit/Zepto/Instamart) + ONDC buyer-side where available (D11). Auto-buy (AI Pro+, role-gated on Team) requires linked account + linked payment + **explicit per-run confirmation** + **₹15,000/txn UPI Autopay mandate cap** (RBI pre-debit notice 24–48h).

```mermaid
sequenceDiagram
    participant U as User
    participant AG as Shopping Agent (Mastra)
    participant T as MCP tools\npantryTools / catalogTools / cartTools
    participant DB as Supabase
    participant QC as Quick-commerce / ONDC

    U->>AG: "Order what I'm missing for\nthis week's saved recipes"
    AG->>T: pantryTools.getDelta(recipeIds)
    T->>DB: Inventory check (F8) → missing list
    AG->>T: catalogTools.searchProducts(missing, pincode)
    T->>QC: Price/availability lookup (data APIs)
    AG->>DB: Draft cart + price comparison\n(run logged, FR-4.9)
    AG-->>U: Cart draft card: items, prices,\nsubstitutions, total
    U->>AG: Confirm / edit items
    alt v1 deep-link checkout
        AG->>QC: Deep link / cart hand-off\n(Blinkit/Zepto/Instamart/ONDC)
        QC-->>U: User completes payment in partner app
    else auto-buy (AI Pro+)
        AG-->>U: FINAL confirmation sheet:\nitems + total + payment method\n+ mandate cap note ₹15,000
        U->>AG: Explicit confirm (biometric/PIN)
        AG->>QC: Place order via linked account
        QC-->>AG: Order confirmation
        AG->>DB: Log autobuy_confirmed { orderId, total }
    end
    AG-->>U: Receipt card → Budget Agent feed (F4.4)\n+ pantry restock prompt (F8.4)
```

**Edge cases (PRD F4):** out-of-stock → substitute or skip with notice; unsupported delivery area → fall back to shareable list export; price drift >10% between draft and checkout → **mandatory re-confirm**; total > ₹15,000 → block auto-buy, offer split cart or deep-link path; Team workspace → role confirm required (FR-4.2, 9.4).

---

## 8. F5 — Calendar Booking → Reminder → Inventory → Shopping Delta

```mermaid
flowchart TD
    A[User books recipe onto slot<br/>breakfast/lunch/dinner/snack FR-5.1] --> B[Serving-aware scaling F10/FR-5.5<br/>ingredient requirements computed]
    B --> C[Inventory check FR-5.3:<br/>quantity AND quality/expiry per ingredient]
    C --> D{Flags?}
    D -->|Missing / insufficient / expiring| E[Flag on calendar entry<br/>amber/red icon+label F8.2 semantics]
    D -->|All good| F[Entry clean, Herb green]
    E --> G[One tap → add missing to shopping list<br/>→ F4 Shopping Agent delta FR-4.2]
    F --> H[Schedule reminders FR-5.2:<br/>local push, morning-of + 1h before<br/>user-configurable; Free: 3 active]
    G --> H
    H --> I[Reminder fires → user cooks<br/>Partner session or manual cooked it]
    I --> J[Post-cook: offer inventory decrement<br/>FR-5.4 → quantities reduced]
```

**Edge cases**
- Reminders must fire with the app killed → **local scheduled notifications** (not push-only), rescheduled on every entry edit and on timezone change.
- Expired ingredient on planned date → red flag even if quantity sufficient (acceptance criteria).
- Recurring meals: each occurrence re-runs the inventory check 24h before (expiry state may change).
- Team: shared workspace calendar; inventory check runs against workspace pantry (F8.6).

---

## 9. F6 — Share Link, Recipient View, Cook Together, E2E Key Exchange

### 9a. Flow

```mermaid
flowchart TD
    A[Recipe → Share] --> B[Create link choply.app/r/token<br/>permissions: view / cook-together FR-6.4<br/>expiry optional; Free: 3 active links]
    B --> C[Sharer device: encrypt recipe DEK<br/>to recipient's public key — see 9b]
    C --> D{Recipient opens link}
    D -->|Web, no account| E[Read-only web view FR-6.1<br/>if link permits anonymous view]
    D -->|App installed| F[In-app recipe view]
    F --> G{Link allows cook-together? FR-6.2}
    G -->|Yes| H[Join Cook Together:<br/>host runs Partner session;<br/>participants see task list, timers,<br/>step position live + chat]
    G -->|No| F
    B -->|Revoke / expiry| I[Link state revoked/expired<br/>→ 403 for all recipients]
```

### 9b. E2E key exchange (FR-6.3) — normative sequence

```mermaid
sequenceDiagram
    participant S as Sharer device
    participant API as Hono API / Supabase\n(ciphertext only)
    participant R as Recipient device

    Note over S: Vault: recipe body encrypted with\ncollection DEK (XChaCha20-Poly1305),\nDEK wrapped by user's KEK (Argon2id)
    R->>API: Publish/lookup public key (Curve25519)
    S->>API: Fetch recipient public key
    S->>S: Unwrap DEK with own KEK
    S->>S: crypto_box: encrypt DEK to\nrecipient public key
    S->>API: Store wrapped DEK for recipient\n+ share grant { token, permissions, expiry }
    API-->>R: Deliver wrapped DEK on first open
    R->>R: Unbox DEK with private key\n→ decrypt recipe locally
    Note over API: Server never sees plaintext DEK or recipe body.\nDB dump contains ciphertext only (acceptance criteria).
```

**Edge cases**
- Recipient has no account/keypair yet → share grant sits `pending`; key exchange completes on their onboarding key generation.
- Key loss + no recovery phrase → unrecoverable **by design** (FR-6.5); messaging must be explicit at share time.
- Share to workspace = encrypt DEK to workspace key (FR-6.4); member removal → workspace key rotation, DEKs re-wrapped (see `10-Security-RBAC-E2E.md`).

---

## 10. F7 — Workspace Invite & Join-Request Flows (FR-7.3 / FR-7.4)

These are **legally-important product promises**: both parties are always notified, on both channels (push + inbox), for both accept and decline.

### 10a. Invite flow (FR-7.3)

```mermaid
sequenceDiagram
    participant O as Owner
    participant API as API / Supabase RLS
    participant N as Notify (push + inbox)
    participant I as Invitee

    O->>API: POST /workspaces/{id}/invites { email }
    API->>API: Create invite (state: pending)\nOwner sees pending list (resend/revoke)
    API->>N: Notify invitee
    N-->>I: PUSH (if app installed) + INBOX entry:\n"{Owner} invited you to join {Workspace}"\n[Accept] [Decline]
    alt Accept
        I->>API: Accept invite
        API->>API: membership active (role: Member default)
        API->>N: Notify BOTH
        N-->>I: "You joined {Workspace}"
        N-->>O: "{Invitee} accepted your invite"
    else Decline
        I->>API: Decline invite
        API->>API: invite state: declined
        API->>N: Notify BOTH
        N-->>I: "You declined {Workspace}"
        N-->>O: "{Invitee} declined your invite"
    end
```

### 10b. Join-request flow (FR-7.4)

```mermaid
sequenceDiagram
    participant U as User (requester)
    participant API as API / Supabase RLS
    participant N as Notify (push + inbox)
    participant O as Owner / Admin\n(members.approve)

    U->>API: Search workspace by name\n→ POST /join-requests
    API->>N: Notify Owner/Admins
    N-->>O: PUSH + INBOX:\n"{User} requested to join {Workspace}"\n[Accept] [Decline]
    alt Accept
        O->>API: Accept
        API->>API: membership active
        API->>N: Notify BOTH
        N-->>U: "You're in {Workspace}"
        N-->>O: "{User} joined your workspace"
    else Decline
        O->>API: Decline
        API->>N: Notify BOTH
        N-->>U: "Your request to join {Workspace} was declined"
        N-->>O: "You declined {User}'s request"
    end
```

**Rules (normative)**
- Only the Owner can send the *first* invites (FR-7.2); afterwards, roles with `members.invite` may invite. Accepted requesters can invite others only if their role grants it (FR-7.4).
- Duplicate pending request → idempotent (return existing; no duplicate notifications).
- Invite to an email with no account → email invite (Razorpay-free, plain transactional email); on signup the inbox entry appears.
- All actions write to the audit log on Team+ (FR-7.7): `ws_invite_sent`, `ws_invite_resolved{accept|decline}`, `ws_join_request_resolved`.
- Enforcement is server-side via RLS — UI hiding is never the control (acceptance criteria).

---

## 11. F8 — Pantry Flows

### 11a. Add item

```mermaid
flowchart LR
    A[Add item] --> B{Entry mode FR-8.3}
    B -->|Manual| C[Form: name, qty+unit,<br/>quality, mfg date, expiry,<br/>location, brand, price]
    B -->|Voice| D[STT → structured line items<br/>Sarvam/Deepgram per locale]
    B -->|Receipt photo| E[Vision parse → line items<br/>user confirms]
    B -->|Quick-add from recipe| F[Add ingredients to pantry]
    C --> G[Save → status computed]
    D --> G
    E --> G
    F --> G
    G --> H{expiry < today?}
    H -->|Yes| I[Expired — red icon+label<br/>immediately visible]
    H -->|expiry ≤ N days| J[Expiring soon — amber]
    H -->|else| K[In stock — green]
```

### 11b. Status lifecycle (expiry sweep cron)

```mermaid
stateDiagram-v2
    [*] --> in_stock: item added
    in_stock --> expiring_soon: cron sweep:\nexpiry ≤ N days (configurable)
    expiring_soon --> expired: cron sweep:\nexpiry < today
    in_stock --> expired: cron sweep:\nexpiry < today (N=0 case)
    in_stock --> run_out: quantity = 0\nor below threshold FR-8.4
    expiring_soon --> run_out: quantity = 0
    run_out --> in_stock: restock (qty > 0)
    expired --> [*]: discarded / deleted
```

### 11c. Consume-after-cook (FR-5.4 / FR-8.4)

Partner session summary (or manual "cooked it") → proposed decrement list (scaled by servings, F10) → user confirms/edits → quantities decremented → status recomputed (may transition to `run_out`) → feeds Budget Agent spend + Shopping Agent deltas.

**Edge cases**
- Quantity fields are unit-aware (g/ml/pcs); decrements convert via ingredient canonical units (FR-9.3/9.4).
- Past-expiry add appears in Expired immediately — no cron wait (acceptance criteria).
- Team pantry: every mutation carries change attribution (user + timestamp, FR-8.6).

---

## 12. F11 — Memory Recall Flow (FR-11.2)

```mermaid
sequenceDiagram
    participant U as User
    participant APP as App / AI chat
    participant API as Memory API
    participant DB as Supabase + pgvector

    U->>APP: Voice: "that spinach paneer thing\nfrom 2 years ago… I fried the paneer first"
    APP->>API: STT → recall query\n(locale-aware, Sarvam for Indic)
    API->>DB: Hybrid search:\n1. metadata filters (ingredient: spinach, paneer;\n   technique: fried; date window ~2y)\n2. pgvector cosine on query embedding\n3. recency boost + re-rank
    DB-->>API: Ranked candidates
    API-->>APP: Candidate list:\n"Palak Paneer — cooked 14 Mar 2024, 7:40 pm"\nname + timestamp, one-tap open
    U->>APP: Tap → recipe screen\n(Start Cooking Partner CTA)
    APP->>API: memory_recall{succeeded: true}
```

**Edge cases**
- Retention enforced per plan (30d Free / 2yr Pro / full AI Pro+, FR-11.4): candidates outside retention are never returned — the Free user asking about 2 years ago gets "upgrade to recall older cooks" only if a tombstone exists.
- Zero candidates → AI offers Discovery (F2) fallback: "Want me to find a palak paneer recipe?"
- Recall respects category toggles and "forget everything" wipe immediately (index rows hard-deleted, embeddings purged).

---

## 13. F12 — Community: Channel → Post → Add → Cook (FR-12.1–12.3)

```mermaid
flowchart LR
    A[User creates channel<br/>name, description, cover,<br/>public/private FR-12.2] --> B[Channel feed]
    B --> C[Post recipe → rich recipe card FR-12.3<br/>appears ≤2s]
    C --> D[Another user opens card]
    D --> E[Add to my recipes<br/>respects plan import caps]
    E --> F[Full structured recipe in library<br/>source: community, attribution]
    F --> G[Start Cooking Partner session<br/>F3 from that recipe]
    G --> H[Cooked-count + attribution<br/>visible on original post]
```

**Edge cases**
- Private channel → join by approval; posts never leak to public feed or search.
- "Add to my recipes" at cap → paywall-lite; card remains accessible.
- Report → moderation queue (auto + human, FR-12.4); hotel/workspace content **never** appears in community by default.
- Vault-encrypted recipes (F6) cannot be posted to community without explicit decrypt-and-publish confirmation.

---

## 14. Notification Routing Table (normative)

| # | Notification type | Trigger | Push | Inbox | Notes |
|---|---|---|---|---|---|
| 1 | Import ready | Ingest job → `ready` (FR-1.1) | ✓ | ✓ | Deep link to recipe; `not-a-recipe`/`failed` also notified (inbox only for `failed` retries pending) |
| 2 | Workspace invite received | FR-7.3 | ✓ | ✓ | Both channels mandatory; has Accept/Decline actions |
| 3 | Workspace invite resolved (accept/decline) | FR-7.3 | ✓ | ✓ | To **both** owner and invitee — legal promise |
| 4 | Join request received | FR-7.4 | ✓ | ✓ | To Owner + members with `members.approve` |
| 5 | Join request resolved (accept/decline) | FR-7.4 | ✓ | ✓ | To **both** requester and resolver |
| 6 | Meal reminder | FR-5.2 schedule | ✓ (local scheduled) | ✗ | Must fire with app killed → local notifications, not remote push |
| 7 | Pantry expiring soon | F8 cron sweep | ✓ (daily digest, not per-item) | ✓ | Digest groups items; per-item push is opt-in |
| 8 | Pantry expired | F8 cron sweep | ✗ | ✓ | Inbox entry + red badge on Pantry tab |
| 9 | Agent run done | F4 run completes (FR-4.9) | ✓ | ✓ | Deep link to run log / output card |
| 10 | Cart draft ready | FR-4.2 draft created | ✓ | ✓ | Action: Review cart |
| 11 | Auto-buy confirmation required | FR-4.2 auto-buy pending | ✓ | ✓ | Blocking action — deep link to confirm sheet; never executes from notification alone |
| 12 | Minutes low (≤20% of plan) | Partner minutes meter | ✓ (once per cycle) | ✓ | Paywall-lite CTA: minute packs |
| 13 | Minutes exhausted mid-session | §5 sub-flow | ✗ (in-session banner) | ✓ | Session ends gracefully; inbox entry offers minute pack |
| 14 | Cook-together invite | FR-6.2 host starts session | ✓ | ✓ | Deep link joins live task/timer view |
| 15 | Recipe shared with you | FR-6.1/6.4 | ✓ | ✓ | Pending key exchange noted if recipient has no keypair |
| 16 | Shopping delta suggestion | F5.3 flags → list updated | ✗ | ✓ | Silent inbox entry; push only if user enabled |
| 17 | Community: post liked/commented, channel approved | F12 | ✓ (batched) | ✓ | Standard social batching, user-mutable |

**Global rules**
- Every push deep-links to its target screen; every notification also writes an inbox row (except local meal reminders, which are time-anchored device events).
- Marketing/paywall pushes are a separate opt-in category; transactional items above (1–15) are on by default and individually mutable except the FR-7.3/7.4 promise notifications (channels can't both be disabled).
- Quiet hours respected for all non-urgent push (default 22:00–07:00 local); timer-expiry and session notifications are exempt (FR-3.8).
