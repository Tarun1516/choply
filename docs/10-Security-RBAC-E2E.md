# Choply — Security, E2E Encryption & RBAC

> Normative security specification. Implements PRD F6 (E2E Vault), F7 (Workspaces & RBAC), and the security/privacy NFRs in PRD §10. Crypto decisions follow Tech Stack D8 (libsodium envelope encryption). Every mechanism here is buildable as-written by an AI coding agent.
>
> **Cross-references:** PRD `01-PRD.md` (F6, F7, §9, §10) · Tech Stack `03-Tech-Stack.md` (§8, D8) · Roadmap `12-Development-Roadmap.md` (M5 ships F6/F7).
>
> **Schema note:** `05-Data-Model.md` is not yet written. The table names used here are **canonical** and MUST be mirrored exactly by the data-model doc: `profiles`, `user_public_keys`, `user_key_backups`, `recipes`, `recipe_collections`, `recipe_key_envelopes`, `workspaces`, `workspace_members`, `workspace_invites`, `workspace_join_requests`, `share_links`, `pantry_items`, `meal_calendar_entries`, `audit_logs`, `agent_runs`, `linked_accounts`, `cook_sessions`, `memory_entries`.

---

## 1. Threat Model

### 1.1 Assets

| Asset | Why it matters | Protection |
|---|---|---|
| **Recipe content (hotel/restaurant IP)** | Commercial asset; a hotel's signature recipes leaking = churn + liability | E2E vault (§2): server stores ciphertext only |
| **Camera frames (Partner sessions)** | Inside users' homes/kitchens; faces, minors, layouts | Process-only, never persisted by default (FR-3.13); direct-connect media path |
| **Voice audio** | Biometric-adjacent; personal | Live-session only; voice-note audio encrypted at rest, deletable |
| **Payment links / linked-account tokens** | Auto-buy can spend money | Server-side encryption, per-txn caps, confirm-before-act (§5) |
| **Pantry & household data** | Reveals household composition, income band, dietary/medical facts (allergies) | RLS + workspace scoping; consent-gated AI use |
| **Identity keys / master keys** | Compromise = vault compromise | Never leave device unwrapped; secure enclave/keystore; Argon2id wrapping |
| **Memory store (F11)** | 2-year cook history = behavioral profile | Per-user scoping, user wipe, retention caps per plan |
| **Auth tokens / sessions** | Account takeover | Short-lived JWT + refresh rotation, device management (§4) |
| **Audit logs** | Evidence for B2B disputes | Append-only, RLS-locked, retention tiers |

### 1.2 Adversaries

| Adversary | Capability | Primary mitigations |
|---|---|---|
| **Server/database compromise** (incl. rogue employee, leaked DB dump) | Full read of Postgres, Storage, backups | E2E vault: recipe bodies are ciphertext; server holds no KEKs; linked-account tokens separately encrypted; field-level encryption for PII at rest |
| **Malicious workspace member** | Valid JWT, partial workspace access | RLS as final enforcement (§3.4); role-minimal permissions; audit log; key rotation on removal (§2.6) |
| **Man-in-the-middle** | Network interception | TLS 1.3 + cert pinning (§6); ephemeral tokens for Live; HTTPS-only share links |
| **Device theft / loss** | Physical access to one device | Keystore/enclave-backed key storage, biometric unlock for vault, remote sign-out, vault keys not in app backups |
| **Malicious share recipient** | Holds one recipe's key | Per-recipe content keys (share ≠ collection access); link revocation; watermarkable web viewer |
| **Abusive user / cost attacker** | Valid free account | Plan hard caps, rate limits, agent run caps (§5.5) |
| **Supply-chain / dependency attack** | Poisoned npm package | Lockfile pinning, SAST/dep scanning in CI (§8.2) |

### 1.3 Trust boundaries

```mermaid
flowchart TB
    subgraph T0["Trust Zone 0 — User Device (trusted)"]
        APP[Choply App<br/>RN + Expo]
        KS[Secure Enclave / Android Keystore<br/>UMK, identity private key]
        LDB[(PowerSync SQLite<br/>decrypted local cache)]
        APP --- KS
        APP --- LDB
    end

    subgraph T1["Trust Zone 1 — Transport (untrusted, TLS 1.3 + pinning)"]
        NET[Internet / ISP / hostile Wi-Fi]
    end

    subgraph T2["Trust Zone 2 — Choply Infra (semi-trusted: honest-but-curious)"]
        API[Hono API<br/>Cloudflare Workers]
        SB[(Neon Postgres + RLS<br/>ciphertext recipes, public keys only)]
        PS[PowerSync service]
        WK[Trigger.dev / BullMQ workers<br/>ingestion, agents]
        R2[(Cloudflare R2 media)]
    end

    subgraph T3["Trust Zone 3 — Third parties (untrusted)"]
        GEM[Google Gemini Live]
        OAI[OpenAI Realtime]
        LK[LiveKit Cloud]
        SAR[Sarvam]
        RC[RevenueCat]
        RZP[Razorpay]
        SOCIAL[Social platforms<br/>IG/TikTok/YT via Apify/yt-dlp]
    end

    APP -- "JWT + ciphertext" --> NET --> API
    APP -- "E2E frames+audio (ephemeral token)" --> LK --> GEM
    API --> SB
    PS --> SB
    WK --> SB
    WK --> SOCIAL
    WK --> SAR
    API --> RC
    API --> RZP
    WK --> R2
```

**Boundary rules:**
1. Plaintext recipe content (vault-enabled) **never crosses Zone 0** — the API and DB only ever see ciphertext.
2. AI providers (Zone 3) receive the minimum context needed for a session; vault recipes are decrypted on-device and sent to the AI session under the AI-processing consent toggle (§7.3). The server-side agent path is documented to the user as "not E2E" — see §2.9.
3. Camera frames travel app → LiveKit → Gemini over DTLS-SRTP; they are **not** written to R2 or Postgres (FR-3.13).
4. Workers that fetch arbitrary URLs (F1 ingestion) run in a network-isolated pool with no route to internal services (SSRF, §6.5).

---

## 2. E2E Vault Design (F6, FR-6.3 / FR-6.5)

### 2.1 Primitives (all from libsodium via `react-native-libsodium`)

| Purpose | Primitive | Parameters |
|---|---|---|
| Content encryption | `crypto_secretbox_easy` (XChaCha20-Poly1305) | 256-bit key, 192-bit random nonce per message, nonce prepended to ciphertext |
| Key wrapping (symmetric) | `crypto_secretbox_easy` | same |
| Password/phrase → KEK | `crypto_pwhash` (Argon2id) | `OPSLIMIT_MODERATE`, `MEMLIMIT_MODERATE` (64 MiB) on mobile; 16-byte random salt stored server-side (salt is not secret) |
| Asymmetric sharing boxes | `crypto_box_easy` / `crypto_box_seal` (Curve25519 + XSalsa20-Poly1305) | per-user identity keypair from `crypto_box_keypair()` |
| Randomness | `randombytes_buf` | CSPRNG only, never `Math.random` |
| Recovery phrase | 64 decimal digits, grouped 8×8 (WhatsApp-backup style) | fed to `crypto_pwhash` as the password input |

### 2.2 Key hierarchy

```
Recovery phrase / account password
        │  Argon2id(salt, moderate)
        ▼
      KEK ──wraps──▶ UMK (User Master Key, 256-bit random, generated on-device at signup)
                        │
                        ├─wraps─▶ identity private key (Curve25519; public half goes to server)
                        │
                        └─wraps─▶ collection DEK (256-bit random, one per recipe collection
                        │          incl. "Personal Library" and one per workspace)
                        │
                        (workspace DEK is boxed to each member's identity public key instead)

Per-recipe:  RCK (Recipe Content Key, 256-bit random)
   recipe JSON ──XChaCha20-Poly1305(RCK)──▶ ciphertext (stored on server)
   RCK ──wrapped by──▶ collection DEK          (owner/collection access path)
   RCK ──boxed to──▶ recipient identity pubkey (direct user-to-user share)
   RCK ──plaintext in──▶ share-link URL #fragment (public link share, §2.5)
```

**Why the RCK layer exists:** sharing a single recipe must not hand over the collection DEK, and workspace key rotation (§2.6) must be cheap. Rotation = re-wrap RCK envelopes, **not** re-encrypt recipe bodies. Storage table: `recipe_key_envelopes(recipe_id, principal_type[user|workspace|link], principal_id, wrapped_rck, algorithm, created_at)`.

### 2.3 Signup key generation (client-side, FR-6.3)

1. On first enable of the vault (or at signup for paid tiers where vault is included): app generates `UMK = randombytes_buf(32)` and `identity_keypair = crypto_box_keypair()`.
2. User sets a **vault password** or opts into the **64-digit recovery phrase** flow immediately (mandatory — see §2.7 UX copy).
3. `KEK = crypto_pwhash(secret, salt, OPSLIMIT_MODERATE, MEMLIMIT_MODERATE)`.
4. Upload to server: `user_public_keys(user_id, box_pubkey, created_at)` and `user_key_backups(user_id, salt, wrapped_umk, wrapped_identity_privkey, version)` — an **opaque blob**; the server cannot unwrap it.
5. UMK and identity private key are persisted on-device in iOS Keychain (kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly) / Android Keystore (AES-GCM, `setIsStrongBoxBacked(true)` where available). **Never** in AsyncStorage, never in iCloud/Google device backups (`excludeFromBackup` / `android:allowBackup` exemptions for the keystore alias).
6. The server NEVER receives: UMK plaintext, identity private key, vault password, recovery phrase, KEK.

### 2.4 Sharing protocol (user → user)

```mermaid
sequenceDiagram
    participant S as Sharer device
    participant API as Choply API/DB
    participant R as Recipient device

    Note over S: User taps "Share to @priya"
    S->>S: unwrap collection DEK with UMK (local)
    S->>S: unwrap RCK for recipe with DEK (local)
    S->>API: GET /users/@priya/public-key
    API-->>S: priya.box_pubkey (server stores ONLY public keys)
    S->>S: wrapped = crypto_box_easy(RCK, priya.box_pubkey, sharer.privkey)
    S->>API: POST /recipes/{id}/grants<br/>{recipient, wrapped_rck, permission}
    API->>API: store envelope; ciphertext never decrypted
    API-->>R: push: "X shared a recipe"
    R->>API: GET grant
    API-->>R: recipe ciphertext + wrapped_rck
    R->>R: RCK = crypto_box_open_easy(wrapped, sharer.pubkey, priya.privkey)
    R->>R: recipe = crypto_secretbox_open_easy(ciphertext, RCK)
    Note over API: Server never saw plaintext recipe or plaintext RCK
```

Revocation = delete the envelope row (+ rotate RCK and re-encrypt the body if "revoke and re-secure" is chosen; v1 default is envelope deletion only — documented trade-off: a recipient who kept the RCK can still decrypt their cached copy).

### 2.5 Share links & web viewer (FR-6.1, FR-6.4)

- Link format (local): `http://localhost:8081/r/{token}#{base64url(RCK)}`; a custom domain is added only when owned.
- **The `#fragment` is never sent to any server** — browsers do not transmit the fragment in HTTP requests, and the web viewer JS reads it via `window.location.hash`. Server logs, CDN logs, and analytics never see it. Implementation rules:
  - The token path segment is an opaque 128-bit random ID, not derived from the key.
  - The viewer page MUST NOT include the hash in any `fetch`, `sendBeacon`, analytics event, or error report (Sentry `beforeSend` strips `location.hash`; PostHog autocapture disabled on `/r/*`).
  - Server stores: `share_links(id, recipe_id, token_hash, permission[view|cook_together], expires_at, revoked_at, created_by)`. **Only a hash of the token is stored** so a DB dump cannot mint viewer sessions.
  - Web viewer flow: `GET /r/{token}` → server returns recipe ciphertext (+ nonce) if link active → viewer JS decrypts in-browser with libsodium-wasm using the fragment key. No Choply account required (PRD acceptance: "shared link opens for recipient without a Choply account").
- Permissioned links (recipient must be logged in) instead box the RCK to the recipient's pubkey per §2.4 and carry **no key in the fragment**.
- Cook-together (FR-6.2): participants fetch the ciphertext + their envelope, decrypt locally, and subscribe to a polling channel carrying **task/timer/step state only** (no recipe content — recipe content is rendered from each participant's local decryption).
- CSP and hardening for the viewer: §6.7.

### 2.6 Workspace shared key & rotation (F7 tie-in)

- Each workspace has a `workspace DEK`. On workspace creation the Owner's device generates it and **boxes it to each member's identity public key** (`workspace_key_envelopes` — logically part of `recipe_key_envelopes` with `principal_type='workspace_member'`).
- **On member removal or leave:** any remaining member with `settings.manage_keys` (Owner/Admin) triggers rotation:
  1. Their device generates `workspace DEK v2`.
  2. Re-wraps every recipe RCK envelope from DEK v1 → DEK v2 (metadata operation, ~1 API call per batch of 500; bodies untouched).
  3. Boxes DEK v2 to each remaining member's pubkey.
  4. Server deletes v1 envelopes for the removed member and marks v1 retired.
- Removed members retain whatever they decrypted while members (inherent to E2E) — Enterprise policy can require "no local cache" mode (PowerSync bucket purge on removal webhook).
- **Ownership transfer:** current Owner's device re-wraps the workspace DEK admin envelope to the new Owner and transfers the `Owner` row; audit-logged (FR-7.6).

### 2.7 Recovery flow (FR-6.5) & key loss

- **Primary:** 64-digit recovery phrase shown once at vault setup; user confirms by re-entering 3 random groups. `recoveryKEK = Argon2id(phrase, salt)` wraps UMK + identity privkey → stored as opaque blob in `user_key_backups`.
- **Secondary:** vault-password-derived KEK backup (same blob format, different slot) — enables "new phone, same password" restore.
- **Restore on new device:** download blob → prompt phrase/password → Argon2id → unwrap UMK → re-store in new device's keystore → pull all envelopes → resume.
- **Key loss = data loss, by design.** If both phrase and password are lost and no logged-in device remains, vault recipes are **cryptographically unrecoverable — Choply support cannot help**. Mandatory UX copy (verbatim, PRD FR-6.5 "messaging must be explicit"):
  - Setup screen: *"Your recipes are end-to-end encrypted. If you lose this recovery phrase and sign out of all devices, your encrypted recipes are gone forever. We cannot recover them — not even Choply."*
  - Recovery-phrase screen: *"Write these 64 digits down and keep them somewhere safe. Don't screenshot them."* (screenshot attempt → warning, `FLAG_SECURE` on Android.)
  - Settings: persistent "Vault recovery: ✅ configured / ⚠️ not configured" status chip.

### 2.8 Migrating existing plaintext recipes when a user enables the vault

> **Incomplete (see `adr/0014-vault-migration-bulk-reseal.md`).** Raw-key bulk sealing has been removed and wrapped-DEK persistence tested, but complete snapshot/history preservation and concurrency protection remain unimplemented. Finalization fails closed with 409 to avoid data loss. Earlier agent-authored completion claims are retracted.

1. Enable vault → keys generated (§2.3).
2. Client-side background job: for each owned recipe, generate RCK, encrypt body, upload ciphertext + envelope, then call `POST /recipes/{id}/finalize-encryption` which deletes the plaintext columns transactionally and sets `encryption_state='vault'`.
3. Job is resumable (per-recipe state machine `plaintext → encrypting → vault`); partial state is safe.
4. Server-side features that relied on plaintext (full-text search) degrade per §2.9; user is shown the trade-off screen before confirming.

### 2.9 What is NOT encrypted (explicit trade-off)

| Field | Plaintext? | Why (server need) | Leakage accepted |
|---|---|---|---|
| `recipes.id`, owner/workspace ids, timestamps | Yes | Referential integrity, sync, audit | Existence/timing metadata |
| Ingredient/step **counts**, content length | Yes | Usage metering, caps, storage accounting | Approximate recipe size |
| `source_url`, platform, author attribution | Yes (hash + domain; full URL encrypted for vault recipes) | Dedup (FR-1.4), attribution display | Domain-level source pattern |
| `cuisine`, `diet_tags` | Optional per-recipe flag (`index_metadata`, default ON for personal, OFF for workspace-hotel type) | Server-side filtering/recommendations | Topic leakage if enabled |
| `title` | Optional per-recipe flag (`encrypt_title`, default OFF for workspace type Hotel/Restaurant) | Push notifications, calendar entries, reminders | Dish names if enabled |
| Share token, link expiry, permission | Yes (token hashed) | Link serving | — |
| Calendar slot times, pantry quantities | Yes (workspace-scoped, RLS-protected, not E2E) | Reminders, inventory checks, agents | Operational data — documented |

**Consequences to document in-app:** server-side full-text search does not cover vault bodies (search runs client-side over the PowerSync local decrypted cache); AI Discovery's "find similar" uses metadata only for vault recipes; **server-side agents (F4) cannot read vault recipes unless the user grants per-run, on-device decryption** — the agent payload is assembled on the client and sent for that run only. This is a standing product trade-off, not a bug.

**Community messages (Phase 7 additions):**
- **Search** runs on the device over a local index (`apps/mobile/lib/messageIndex.ts`). The index stores each decrypted message as AES-GCM ciphertext under a per-device key in the keystore-backed store (never plaintext on disk), capped per channel, and is dropped with the app data. The server never receives a query.
- **Link previews** are the one deliberate disclosure: the server cannot find links in E2E text, so the device extracts the URL and asks `GET /link-preview?url=`. Only the URL leaves the device (the same trade as any chat preview), the message text never does, and the fetch is limited to public http(s) hosts through the SSRF guards.
- **Calls** carry LiveKit media; the room token is minted server-side for channel members (or active subscribers) only.

---

## 3. RBAC (F7)

### 3.1 Permission catalog

Format `resource.action`. Checked in API middleware and Postgres RLS.

| Permission | Description |
|---|---|
| `recipes.create` | Add recipe to workspace library |
| `recipes.read` | View workspace recipes |
| `recipes.update` | Edit any workspace recipe |
| `recipes.delete` | Delete workspace recipes |
| `recipes.share` | Create share links / share to users |
| `pantry.create` / `pantry.read` / `pantry.update` / `pantry.delete` | Workspace inventory |
| `calendar.create` / `calendar.read` / `calendar.update` / `calendar.delete` | Workspace meal calendar |
| `members.invite` | Send email invites (FR-7.3) |
| `members.approve` | Accept/decline join requests (FR-7.4) |
| `members.remove` | Remove members (never Owner) |
| `members.role_change` | Change roles (cannot grant Owner; cannot modify Owner) |
| `settings.update` | Workspace name/avatar/type, notification prefs |
| `settings.manage_keys` | Trigger workspace key rotation |
| `billing.manage` | Plan, seats, invoices, payment methods |
| `audit.read` | Read workspace audit log (FR-7.7) |
| `agents.run` | Run workspace agents (F4) |
| `agents.autobuy` | Confirm auto-buy against workspace-linked payment (FR-4.2) |
| `workspace.delete` | Delete workspace (typed confirmation, 7-day soft delete) |
| `workspace.transfer` | Transfer ownership |

### 3.2 Built-in role matrix

| Permission | Owner | Admin | Editor | Member |
|---|:---:|:---:|:---:|:---:|
| recipes.create | ✓ | ✓ | ✓ | — |
| recipes.read | ✓ | ✓ | ✓ | ✓ |
| recipes.update | ✓ | ✓ | ✓ | — |
| recipes.delete | ✓ | ✓ | ✓ | — |
| recipes.share | ✓ | ✓ | ✓ | view-links only |
| pantry.* | ✓ | ✓ | ✓ | read |
| calendar.create/update | ✓ | ✓ | ✓ | own bookings |
| calendar.read/delete | ✓ | ✓ | ✓ / ✓ | read / — |
| members.invite | ✓ | ✓ | — | — |
| members.approve | ✓ | ✓ | — | — |
| members.remove | ✓ | ✓ (not Admins/Owner) | — | — |
| members.role_change | ✓ | ✓ (≤ Editor) | — | — |
| settings.update | ✓ | ✓ | — | — |
| settings.manage_keys | ✓ | ✓ | — | — |
| billing.manage | ✓ | — | — | — |
| audit.read | ✓ | ✓ | — | — |
| agents.run | ✓ | ✓ | ✓ | ✓ (metered) |
| agents.autobuy | ✓ | ✓ (if granted) | — | — |
| workspace.delete / transfer | ✓ | — | — | — |

- **Team tier** supports custom role bundles: Owner clones a built-in role and toggles permissions from the catalog (stored `workspace_roles(workspace_id, name, permissions jsonb)`); Enterprise adds org-level roles across multiple workspaces.
- Home workspaces on Pro/AI Pro+ (PRD §9.7: 2 and 5 members) use fixed Owner/Member roles only.

### 3.3 Enforcement layers (defense in depth)

1. **Client (UX only, never trusted):** hides/disables UI per role from the cached membership row.
2. **API middleware — `apps/api/src/middleware/workspaceRole.ts`:**
   ```ts
   // Hono middleware; runs after authMiddleware (verified Clerk JWT)
   export const requireWorkspacePermission = (perm: string) =>
     createMiddleware(async (c, next) => {
       const userId = c.get('userId');               // from verified JWT sub
       const workspaceId = c.req.param('workspaceId') ?? (await c.req.json()).workspace_id;
       const allowed = await db.select({ ok: sql`has_workspace_permission(${userId}::uuid, ${workspaceId}::uuid, ${perm})` })
         .then(r => r[0]?.ok === true);
       if (!allowed) throw new HTTPException(403, { message: 'FORBIDDEN', cause: perm });
       await next();
     });
   ```
   Every workspace-scoped route declares its permission; missing declaration = build error (route lint rule).
3. **Postgres RLS — the final enforcement.** Even if API middleware is bypassed (bug, future direct client→PostgREST path), rows are unreachable. Policies use SECURITY DEFINER helper functions (no recursion):

```sql
-- Helpers (SECURITY DEFINER, owned by postgres, search_path pinned)
create or replace function is_workspace_member(p_workspace uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from workspace_members
    where workspace_id = p_workspace and user_id = app_current_user_id() and removed_at is null);
$$;

create or replace function has_workspace_permission(p_user uuid, p_workspace uuid, p_perm text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from workspace_members wm
    join workspace_roles wr on wr.id = wm.role_id
    where wm.workspace_id = p_workspace and wm.user_id = p_user
      and wm.removed_at is null
      and (wr.permissions ? p_perm)
  );
$$;

-- recipes (workspace-scoped rows; personal rows match owner_id = app_current_user_id())
alter table recipes enable row level security;
create policy recipes_select on recipes for select using (
  owner_id = app_current_user_id()
  or (workspace_id is not null and is_workspace_member(workspace_id))
);
create policy recipes_insert on recipes with check (
  (owner_id = app_current_user_id() and workspace_id is null)
  or has_workspace_permission(app_current_user_id(), workspace_id, 'recipes.create')
);
create policy recipes_update on recipes for update using (
  owner_id = app_current_user_id()
  or has_workspace_permission(app_current_user_id(), workspace_id, 'recipes.update')
);
create policy recipes_delete on recipes for delete using (
  owner_id = app_current_user_id()
  or has_workspace_permission(app_current_user_id(), workspace_id, 'recipes.delete')
);

-- pantry_items
alter table pantry_items enable row level security;
create policy pantry_select on pantry_items for select using (
  owner_id = app_current_user_id() or (workspace_id is not null and is_workspace_member(workspace_id)));
create policy pantry_write on pantry_items for insert with check (
  owner_id = app_current_user_id() or has_workspace_permission(app_current_user_id(), workspace_id, 'pantry.create'));
create policy pantry_update on pantry_items for update using (
  owner_id = app_current_user_id() or has_workspace_permission(app_current_user_id(), workspace_id, 'pantry.update'));
create policy pantry_delete on pantry_items for delete using (
  owner_id = app_current_user_id() or has_workspace_permission(app_current_user_id(), workspace_id, 'pantry.delete'));

-- meal_calendar_entries
alter table meal_calendar_entries enable row level security;
create policy calendar_select on meal_calendar_entries for select using (
  owner_id = app_current_user_id() or (workspace_id is not null and is_workspace_member(workspace_id)));
create policy calendar_insert on meal_calendar_entries for insert with check (
  owner_id = app_current_user_id() or has_workspace_permission(app_current_user_id(), workspace_id, 'calendar.create'));
create policy calendar_update on meal_calendar_entries for update using (
  owner_id = app_current_user_id()
  or has_workspace_permission(app_current_user_id(), workspace_id, 'calendar.update')
  or (workspace_id is not null and booked_by = app_current_user_id()));  -- Member: own bookings
create policy calendar_delete on meal_calendar_entries for delete using (
  owner_id = app_current_user_id() or has_workspace_permission(app_current_user_id(), workspace_id, 'calendar.delete'));

-- audit_logs: read-only to privileged roles, insert-only from server role, never update/delete
alter table audit_logs enable row level security;
create policy audit_select on audit_logs for select using (
  has_workspace_permission(app_current_user_id(), workspace_id, 'audit.read'));
-- no update/delete policies for any role; inserts only via service key (server-side)
```

All other workspace-gated tables (`workspace_invites`, `workspace_join_requests`, `share_links`, `agent_runs`, `recipe_key_envelopes`) follow the same pattern; the full set is generated from one migration template so no table ships without RLS (CI check: `pg_tables` without `rowsecurity` → fail).

### 3.4 Invite & join-request security (FR-7.3, FR-7.4)

- **Invites:** `workspace_invites(token uuid pk, workspace_id, email citext, role_id, invited_by, expires_at default now()+7 days, accepted_at, declined_at)`. Token is single-use, expires in 7 days, resend rotates the token. Rate limits: 20 invites/workspace/day, 5 invites/sender/hour (429 with retry-after).
- **Invite delivery:** in-app Inbox + push (PRD FR-7.3); email is a notification, the accept action requires a logged-in session whose verified email matches the invite (case-insensitive citext). Unverified emails cannot accept.
- **Join requests:** workspace search returns **name + type + member count only** (never member emails) and is rate-limited (30 searches/user/day) to prevent enumeration. Requests: 5 pending per user max; duplicate pending request → idempotent 200.
- **Anti-enumeration:** accept/decline endpoints return identical responses whether the token exists, is expired, or belongs to someone else (404 "not found or expired"); timing jitter added. Workspace existence is never confirmed to non-members beyond the public search surface.
- **Seat enforcement:** accept path re-checks seat count in a transaction (`select ... for update` on the workspace row) — no TOCTOU over-sell.
- All transitions write `audit_logs` rows: `ws_invite_sent`, `ws_invite_resolved{accept|decline}`, `ws_join_request_resolved` (aligns with PRD §11 events).

### 3.5 Removal, transfer, deletion

- Removal: confirmation dialog → membership `removed_at` set → Realtime event purges that member's PowerSync buckets → **workspace key rotation (§2.6) is enqueued automatically** → notification to both parties (FR-7.6).
- Ownership transfer: requires Owner's password re-auth (Neon `reauthenticate`); transfers role + billing + key-admin envelope in one transaction.
- Workspace deletion: Owner + typed workspace name → `deleted_at = now()`, 7-day soft-delete (restorable by Owner), then hard purge job removes rows, R2 media, and envelopes.

### 3.6 Enterprise additions

- **SSO/SAML:** Clerk SAML 2.0 (was "Clerk SSO" — `adr/0012-clerk-auth.md`) per-org domain mapping; **SCIM provisioning shipped** — `/scim/v2/Users` + `/ScimGroups` bearer-token directory in `apps/api/src/routes/scim.ts` (25 contract tests). SSO-enforced workspaces disable password/OTP login for managed domains.
- **Audit retention:** Team 30 days, Enterprise 1–7 years (PRD §9.7) — implemented as partitioned `audit_logs` with per-workspace retention policy job; Enterprise exports to customer S3/R2 on schedule.
- Org admin console: cross-workspace role templates, seat pooling, DLP-style "no external share links" policy flag enforced in RLS (`share_links` insert checks workspace policy).

---

## 4. Authentication & Account Lifecycle

- **Clerk** providers at launch (reconciled from "Clerk"; `adr/0012-clerk-auth.md`): **phone OTP** (primary for India), **Google**, **Apple** (mandatory for iOS store). Email+password offered for web/Team invites.
- **Sessions:** Clerk JWT (RS256, 1h access) + client-SDK rotating refresh; the API verifies via Clerk JWKS on every request (`apps/api/src/middleware/auth.ts`, no unsigned/local parsing trust), then JIT-provisions `profiles` by `clerk_id`. Refresh-token reuse detection is Clerk-side (theft → family revoked).
- **Partner sessions:** clients never see a Gemini/OpenAI key. They fetch a **short-lived ephemeral token** from `POST /sessions` (middleware checks entitlement + minute balance), then connect media direct via LiveKit (PRD §10: media doesn't hairpin through our API).
- **Device management:** `auth.sessions` surfaced in Settings → Devices (model, last active, revoke). New-device login → email/push notice. Vault restore on a new device requires phrase/password (§2.7) — an attacker with only the session gets account data but **not** vault contents.
- **Account deletion:** user-initiated, requires re-auth. Flow: immediate logout everywhere → personal data erased → content anonymized where shared (workspace audit entries keep user UUID, name → "Deleted user") → **30-day purge** completes deletion across Postgres, R2, backups (backup expiry aligns within 30 days), and third parties (RevenueCat subscriber delete, PostHog/Sentry PII scrub). DPDP/GDPR erasure alignment (§7.4). Deletion of a sole Owner of a Team workspace is blocked until ownership is transferred (FR-7.6).

---

## 5. Payment & Agent Security

### 5.1 Auto-buy (FR-4.2) — hard rules

1. **Confirm-before-act, always:** every purchase requires an explicit, in-app, per-transaction confirmation screen showing items, quantities, prices, platform, and payment method. There is no "skip confirmation" setting. Mastra workflow `suspend/resume` enforces the server-side wait (agent literally cannot proceed without the confirmation event).
2. **Per-transaction cap:** default ₹2,000, user-configurable up to ₹15,000. Hard ceiling ₹15,000 = UPI Autopay mandate limit without additional factor authentication (RBI). Cart above cap → split or decline with explanation.
3. **Price drift:** if checkout total differs from the confirmed draft by >10%, re-confirmation is required (PRD F4 edge case).
4. **Workspace auto-buy:** requires `agents.autobuy` (§3.2) + the workspace's linked payment method; every run posts to the workspace audit log.
5. **Agent run hard caps (PRD §9.4):** per-plan daily/monthly run counts and per-run tool-call + wall-clock limits (Free: 3 nutrition runs/mo, no shopping; Pro: 30 runs/mo, 5 cart drafts; AI Pro+: high caps; enforced in the agent service before any tool executes). Over-cap → paywall event, never silent cutoff.

### 5.2 Linked-account & payment token storage

- Grocery-platform session tokens and Razorpay mandate tokens live in `linked_accounts(user_id, provider, ciphertext, key_id)` — AES-256-GCM, keys in a server-side KMS/envelope setup (envelope-encrypted vault in v1; migrate to Cloud KMS at Enterprise scale). **Never stored client-side, never in logs** (log scrubber patterns registered).
- Tokens are used only by the shopping-agent worker over TLS; scope-minimal; revoked on user unlink → purge job verifies deletion with the provider where the API exists.

### 5.3 UPI Autopay mandates (Razorpay)

- Mandate creation is user-initiated with UPI PIN authorization (AFA) at ₹15,000 max; Choply stores only Razorpay's `mandate_id`.
- RBI pre-debit notification (24–48h) is surfaced as a Choply push: "Auto-buy of up to ₹X will execute on {date} — review/pause."
- Pause/revoke mandate in-app → Razorpay revoke API → confirmed state shown.

### 5.4 Webhook verification

| Webhook | Verification |
|---|---|
| RevenueCat | `Authorization` header matches per-environment secret; body parsed only after match; replay guard via `event.id` dedupe table |
| Razorpay | `X-Razorpay-Signature` = HMAC-SHA256(body, webhook secret), constant-time compare; `event_id` dedupe |
| Clerk webhooks (was "Clerk hooks") | Svix `webhook-signature` (v1, t, v1 sigs) HMAC-SHA256 over `t.payload`, constant-time compare; `webhook_id` dedupe. No auth webhook is wired today — billing rails (above) are the only live webhook consumers |

All webhook handlers: raw-body verification before JSON parse, idempotent processing, 5xx → rely on provider retry, alerting on repeated signature failures (possible attack).

### 5.5 Entitlement integrity

- Entitlements derive from RevenueCat (stores) + Razorpay subscriptions, reconciled nightly. **The app never trusts local purchase state** — minute balance and caps are computed server-side (`entitlements` materialized view); the client only renders.
- Minute metering: session heartbeats decrement server-side; client tampering can at most lose the user's own minutes.

---

## 6. App & API Security

### 6.1 Transport

- Local development is HTTP on localhost only. When a domain exists: TLS 1.3 everywhere, HSTS on the web and API hosts, HTTP→HTTPS redirect only.
- **Certificate pinning** in the RN app (Expo config plugin, pin leaf + backup intermediate for API + PowerSync endpoints; LiveKit/Gemini media paths rely on WebRTC DTLS-SRTP + ephemeral tokens). Pin rotation runbook documented; remote kill-switch config to disable pinning if a pin emergency would otherwise brick the app (fail-open with loud telemetry, never silent).

### 6.2 Device integrity

- Basic root/jailbreak detection (SafetyNet Play Integrity / iOS DeviceCheck + jailbreak heuristics). Policy: warn + block auto-buy and vault restore on compromised devices; do not block recipe viewing (usability decision, documented).

### 6.3 API security

- **Rate limiting** (Cloudflare + in-API token bucket): auth endpoints 10/min/IP; ingestion enqueue 30/hr/user; discovery messages per plan; search 60/min/user; global per-IP ceilings. 429 + `Retry-After`.
- **Input validation: Zod everywhere** — shared schemas in `packages/shared` validate every API payload, webhook body, share-intent payload, and agent tool arguments. Unknown keys stripped (`strict()`).
- **CORS:** local development allows only `http://localhost:8081` (or the configured local web origin) and the RN app; no wildcard; credentials same-site only. Production origins are added when a domain exists.
- **Authorization:** §3.3 middleware + RLS; service-role key never reaches the client (only publishable anon key + user JWT).
- **Media scanning:** uploads (recipe photos, receipt photos, channel images) → ClamAV scan in ingestion worker → MIME sniffing (no extension trust) → EXIF GPS stripped by default → NSFW classifier on community content (FR-12.4) before publish.

### 6.4 Ingestion pipeline SSRF guards (CRITICAL — F1 fetches arbitrary user-supplied URLs)

The share-import and `fetch_page`/`social_fetch` tools accept arbitrary URLs. Mandatory controls in the fetch worker:

1. **Scheme allowlist:** `http`, `https` only (reject `file:`, `gopher:`, `ftp:`, `data:` etc.).
2. **DNS resolution + IP denylist:** resolve host, reject if any A/AAAA record is in: loopback (`127.0.0.0/8`, `::1`), private (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`), link-local (`169.254.0.0/16` incl. cloud metadata `169.254.169.254`, `fe80::/10`), CGNAT (`100.64/10`), multicast. **Re-validate after every redirect** (max 5 redirects) — this defeats DNS-rebinding and redirect-to-internal attacks. Pin the validated IP for the connection.
3. **Network isolation:** fetch workers run in a separate pool/namespace with **no route** to Postgres, Redis, internal APIs, or cloud metadata; egress-only.
4. **Resource caps:** 20s connect+read timeout, 100MB response cap, 60-min video duration rejection (FR-1 edge case), content-type allowlist per fetcher type.
5. **Allowlist fast-paths** for known platforms (YouTube, IG, TikTok oEmbed/CDN domains) via Apify/yt-dlp; generic path goes through full guard stack.
6. No cookies/ambient credentials on fetch; per-job ephemeral identity.

### 6.5 Secrets & keys in the app binary

No secrets in the binary (§8.1). The app ships only: Neon anon key (public by design, RLS-gated), RevenueCat public SDK key, PostHog public key. Everything else is server-side.

### 6.6 Partner session media path

- Ephemeral tokens (15-min TTL, single-use) minted by the API after entitlement check; media flows app ↔ LiveKit ↔ Gemini over DTLS-SRTP. Choply infra does not terminate media.
- Camera frames: processed in-session only; retention = none beyond provider session unless the user taps "save photo" (FR-3.13). Session-summary photos are user-initiated uploads → R2 with per-user prefix + signed URLs.

### 6.7 Shared-recipe web viewer hardening

- CSP: `default-src 'self'; script-src 'self'; img-src 'self' https: data:; connect-src 'self' http://localhost:8790; frame-ancestors 'none'; base-uri 'none'`.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` (don't leak the token via Referer), `Cross-Origin-Opener-Policy: same-origin`.
- Viewer JS renders decrypted text nodes only (no `dangerouslySetInnerHTML`); markdown sanitized; rate-limited per IP (60 views/min) to slow token guessing (token space is 128-bit regardless).
- Watermark option for workspace links: viewer overlays recipient email + timestamp (deterrence for recipe-IP leaks).

---

## 7. Privacy

### 7.1 Data-minimization defaults

- **Camera frames: process-only default (FR-3.13)** — never written to disk by Choply; "save photo" is an explicit per-session action.
- Voice-note audio: stored only because FR-1.6 attaches it to the recipe; delete recipe or "delete audio only" both offered; Indic STT (Sarvam) processes and returns transcript.
- Analytics events (PRD §11) carry ids and enums, never recipe text, pantry contents, or free-text chat.

### 7.2 Consent matrix

| Data use | Default | Toggle location | Notes |
|---|---|---|---|
| Vault encryption | On for paid tiers, offered Free | Settings → Vault | §2 |
| AI memory (F11): preferences | On | Settings → Memory (per-category: preferences / cook history / session summaries) | FR-11.4; per-category off + "forget everything" wipe |
| Personalization of Discovery from pantry/diet | Off (opt-in) | Settings → AI | FR-2.5 consent toggles |
| Camera in Partner sessions | Per-session choice | Pre-session sheet (FR-3.1) | voice-only fully supported |
| Product analytics (PostHog) | On (opt-out) | Settings → Privacy | no PII payloads |
| Crash reports (Sentry) | On (opt-out) | Settings → Privacy | PII scrubbing `beforeSend` |
| AI processing of vault recipes by server-side agents | Per-run grant | Agent confirmation sheet | §2.9 |

### 7.3 Data rights

- **Export:** Settings → Privacy → Export → JSON archive (recipes incl. decrypted vault content exported client-side, pantry, calendar, memory, cook history) within 72h; machine-readable.
- **Erasure:** §4 account deletion (30-day purge).
- **Correction:** in-app editing of profile, memory entries (FR-11.4), pantry.

### 7.4 Compliance checklists

**India DPDP Act 2023:** consent notice at signup (plain language, EN + HI at minimum) · purpose limitation per §7.2 · consent withdrawal as easy as grant (one-tap toggles) · data-principal rights (access/correction/erasure/grievance) with Grievance Officer contact in-app + privacy policy · breach notification readiness (to Data Protection Board + affected users) · no children's accounts (18+ or verifiable guardian consent; age gate in onboarding) · data localization: primary region India (Neon Mumbai) for Indian users — note DPDP does not mandate localization but sectoral rules may; cross-border transfer assessment for US AI providers documented.

**GDPR (alignment, EU users not launch target but architecture-ready):** lawful bases documented per processing purpose · DPO contact · records of processing · DPAs with all vendors (§8.4) · data-portability export · right to object (analytics opt-out) · breach notify ≤72h runbook step.

---

## 8. Compliance & Operations

### 8.1 Secrets management

- **Rule zero: no secrets in the app binary or repo.** CI fails on gitleaks/trufflehog findings.
- Server secrets live in: Cloudflare Workers secrets (API), GitHub Actions encrypted secrets, EAS secrets (build-time only). Access via least-privilege; rotation quarterly and on any suspected exposure.

| Env var | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | API + workers | Neon pooled connection; workers use explicit service policies, never a client role |
| `CLERK_SECRET_KEY` | API | server-side Clerk admin; never in the mobile bundle |
| `CLERK_JWKS_URL` | API | Clerk RS256 JWT verification |
| `GEMINI_API_KEY`, `OPENAI_API_KEY` | LiveKit agent host | live sessions (never client) |
| `SARVAM_API_KEY` | workers | Indic STT/TTS |
| `APIFY_API_TOKEN` | workers | social ingestion |
| `RAZORPAY_KEY_ID/SECRET` + `RAZORPAY_WEBHOOK_SECRET` | API | payments + webhook verify |
| `REVENUECAT_WEBHOOK_AUTH` | API | webhook verify |
| `LIVEKIT_API_KEY/SECRET` | API (token mint) | ephemeral session tokens |
| `LINKED_ACCOUNT_KEK` (or KMS ARN) | API + workers | §5.2 token encryption |
| `SENTRY_DSN` (server), `POSTHOG_KEY` | API/workers | observability |

### 8.2 CI security gates

GitHub Actions on every PR: `gitleaks` (secrets) · `pnpm audit` + Dependabot + OSV-Scanner (deps; high/critical = block) · `semgrep` TS rulesets (SAST) · RLS-coverage check (every table has RLS enabled — §3.3) · Zod-coverage lint (no unvalidated `c.req.json()` in API routes) · lockfile freeze (`--frozen-lockfile`). EAS builds pull secrets only from EAS secret store.

### 8.3 Incident response runbook (skeleton)

1. **Detect:** Sentry/PostHog alerts, webhook-signature failure spikes, cost telemetry anomaly, user report → #security-incidents channel.
2. **Triage (≤1h):** severity matrix — S1 = plaintext vault data exposure, payment misuse, auth bypass; S2 = PII exposure, RLS bug; S3 = limited abuse/cost.
3. **Contain:** revoke affected tokens/sessions (Neon global sign-out), rotate secrets, disable feature flag (remote config), block IPs at Cloudflare.
4. **Eradicate/recover:** patch, deploy via EAS Update if client-side, restore from PITR if data corrupted.
5. **Notify:** DPDP/GDPR breach clocks start at confirmation (§7.4); affected-user comms template pre-drafted; Enterprise customers per SLA contract.
6. **Postmortem (≤5 days):** blameless, timeline, root cause, action items tracked to closure; add regression test.

### 8.4 Backup & disaster recovery

- **Postgres (Neon):** daily physical backups + **PITR** (WAL) add-on enabled before M5 (B2B data) — RPO ≤ 5 min, RTO ≤ 4h. Quarterly restore drill into a staging project (automated script verifies row counts + RLS policies re-applied).
- **R2 media:** versioning on; lifecycle rules; cross-region replication for paid tiers at M6.
- **Ciphertext-only backups:** backups contain vault ciphertext + opaque key blobs — a backup leak is not a recipe-IP leak (by design, §2).
- DR runbook: region failover = new Neon project from PITR + DNS cutover; status page communication template.

### 8.5 Vendor register (data-sharing notes)

| Vendor | Role | Data shared | DPA/notes |
|---|---|---|---|
| **Neon** | DB, Auth, Realtime, Storage | All account/operational data; vault ciphertext only | DPA; region: Mumbai (India) primary |
| **Google Gemini (Live + Flash)** | Live sessions, extraction, structuring | Session audio/frames (transient), recipe text for extraction/agent runs | API terms: not used for training (paid tier); transient processing |
| **OpenAI (Realtime fallback, embeddings)** | Fallback live sessions, memory embeddings | Same class as Gemini when fallback active; embedding text | Zero-data-retention endpoint where available |
| **LiveKit Cloud** | Media transport | Encrypted media transit (DTLS-SRTP); LiveKit cannot decrypt session content end-to-end intent | DPA; regional pinning |
| **Sarvam** | Indic STT/TTS | Voice-note audio, TTS text | India-based; DPA; retention config minimal |
| **Apify** | Social ingestion | Public post URLs only; no user data | No user PII sent |
| **RevenueCat** | IAP entitlements | App-user id, purchase receipts | DPA; no recipe/content data |
| **Razorpay** | UPI/cards, mandates, invoicing | Payer identity, amounts, GST details | PCI-DSS handled by Razorpay; we never touch card data |
| **Cloudflare (Workers, R2)** | API edge, media storage | All API traffic transit; media at rest | DPA; R2 encrypted at rest |
| **PostHog / Sentry** | Analytics/crash | Pseudonymous ids + events; PII scrubbed | EU/self-host option at Enterprise scale |

---

*Implementation order: auth + RLS foundations land in M0–M1; the vault (§2) ships in M5 with F6 — see `12-Development-Roadmap.md`. Any change to this document requires updating PRD F6/F7 acceptance criteria and the data-model RLS migrations together.*
