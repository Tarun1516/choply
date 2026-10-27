// PowerSync offline-first layer (docs/05 §19, docs/03 D4, FR-1.8).
//
// This module is the single source of truth for what syncs to the device:
//   • SYNC_BUCKET_DEFS  — the bucket_definitions from docs/05 §19, kept verbatim
//   • OFFLINE_SCHEMA    — the device SQLite schema (real column names, Drizzle-mirrored)
//   • assertSyncableTable — runtime guard: server-only tables never touch the queue
//
// The @powersync/react-native SDK is optional at build time (dynamic import):
// with it installed — plus its native SQLite driver,
// @journeyapps/react-native-quick-sqlite — this delegates to the real client;
// without the driver (e.g. Expo Go, which cannot ship native modules) the app
// degrades to the SecureStore-backed stub while keeping the exact same call
// surface. NOTE: the driver ships native code, so the APK / dev-client must
// be rebuilt (expo run / EAS build) after installing it; Expo Go can never
// open the real DB.
import { isServerOnlyTable } from '@choply/shared';

// ── Bucket definitions (docs/05 §19 sketch, verbatim) ──

export interface SyncBucketDefinition {
  name: string;
  parameters: string;
  data: string[];
}

export const SYNC_BUCKET_DEFS: SyncBucketDefinition[] = [
  {
    name: 'user_data',
    parameters: 'SELECT auth.uid() AS user_id',
    data: [
      'SELECT * FROM profiles WHERE id = bucket.user_id',
      'SELECT * FROM user_settings WHERE user_id = bucket.user_id',
      'SELECT * FROM recipes WHERE owner_id = bucket.user_id',
      'SELECT * FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM recipes WHERE owner_id = bucket.user_id)',
      'SELECT * FROM recipe_steps       WHERE recipe_id IN (SELECT id FROM recipes WHERE owner_id = bucket.user_id)',
      'SELECT * FROM collections WHERE owner_id = bucket.user_id',
      'SELECT * FROM collection_recipes WHERE collection_id IN (SELECT id FROM collections WHERE owner_id = bucket.user_id)',
      'SELECT * FROM pantry_items WHERE owner_id = bucket.user_id',
      'SELECT * FROM calendar_entries WHERE owner_id = bucket.user_id',
      'SELECT * FROM calendar_reminders WHERE entry_id IN (SELECT id FROM calendar_entries WHERE owner_id = bucket.user_id)',
      'SELECT * FROM ingredients            -- reference data, full sync (~500 rows)',
      'SELECT * FROM ingredient_names       -- locale-filtered client-side',
      'SELECT * FROM memories WHERE owner_id = bucket.user_id AND (expires_at IS NULL OR expires_at > now())',
      'SELECT * FROM notification_preferences WHERE user_id = bucket.user_id',
    ],
  },
  {
    name: 'workspace_data',
    parameters: 'SELECT workspace_id FROM workspace_members WHERE user_id = auth.uid()',
    data: [
      'SELECT * FROM recipes WHERE workspace_id = bucket.workspace_id',
      'SELECT * FROM pantry_items WHERE workspace_id = bucket.workspace_id',
      'SELECT * FROM calendar_entries WHERE workspace_id = bucket.workspace_id',
      'SELECT * FROM workspace_members WHERE workspace_id = bucket.workspace_id',
    ],
  },
];

// ── Device schema (columns mirror packages/db/src/schema — vault ciphertext
//    bodies sync as-is; decryption happens on-device after UMK unlock). ──

export type ColumnType = 'text' | 'integer' | 'real';

export interface SyncTableSchema {
  name: string;
  columns: Record<string, ColumnType>;
}

const t = (cols: Record<string, ColumnType>): Record<string, ColumnType> => cols;

export const OFFLINE_SCHEMA: SyncTableSchema[] = [
  { name: 'profiles', columns: t({ id: 'text', display_name: 'text', avatar_url: 'text', phone: 'text', email: 'text', home_workspace_id: 'text', vault_enabled: 'integer' }) },
  { name: 'user_settings', columns: t({ user_id: 'text', ui_locale: 'text', ai_voice_locale: 'text', units: 'text', dietary_prefs: 'text', skill_level: 'text', expiry_warning_days: 'integer' }) },
  { name: 'recipes', columns: t({ id: 'text', owner_id: 'text', workspace_id: 'text', created_by: 'text', source_type: 'text', source_url: 'text', title: 'text', title_ciphertext: 'text', body_ciphertext: 'text', body: 'text', vault_encrypted: 'integer', servings: 'real', cuisine: 'text', total_minutes: 'integer', cover_url: 'text', thumbnail_url: 'text', deleted_at: 'text', updated_at: 'text' }) },
  { name: 'recipe_ingredients', columns: t({ recipe_id: 'text', line_order: 'integer', ingredient_id: 'text', name: 'text', quantity: 'real', unit: 'text', group_header: 'text', optional: 'integer', ciphertext: 'text' }) },
  { name: 'recipe_steps', columns: t({ recipe_id: 'text', step_order: 'integer', text: 'text', timer_seconds: 'integer', media_url: 'text', expected_state: 'text', reference_timestamp_s: 'real', ciphertext: 'text' }) },
  { name: 'collections', columns: t({ id: 'text', owner_id: 'text', workspace_id: 'text', name: 'text', cover_url: 'text', deleted_at: 'text' }) },
  { name: 'collection_recipes', columns: t({ collection_id: 'text', recipe_id: 'text' }) },
  { name: 'pantry_items', columns: t({ id: 'text', owner_id: 'text', workspace_id: 'text', ingredient_id: 'text', custom_name: 'text', quantity: 'real', unit: 'text', quality: 'text', mfg_date: 'text', expiry_date: 'text', status: 'text', location: 'text', low_threshold: 'real', brand: 'text', barcode: 'text' }) },
  { name: 'calendar_entries', columns: t({ id: 'text', owner_id: 'text', workspace_id: 'text', recipe_id: 'text', date: 'text', slot: 'text', servings: 'real', note: 'text', inventory_flags: 'text', cooked: 'integer', cooked_session_id: 'text', deleted_at: 'text' }) },
  { name: 'calendar_reminders', columns: t({ id: 'text', entry_id: 'text', fires_at: 'text', kind: 'text', state: 'text' }) },
  { name: 'ingredients', columns: t({ id: 'text', canonical_key: 'text', category: 'text', default_unit: 'text' }) },
  { name: 'ingredient_names', columns: t({ ingredient_id: 'text', locale: 'text', name: 'text' }) },
  { name: 'memories', columns: t({ id: 'text', owner_id: 'text', kind: 'text', content: 'text', structured: 'text', occurred_at: 'text', expires_at: 'text' }) },
  { name: 'notification_preferences', columns: t({ user_id: 'text', per_type_opt_outs: 'text' }) },
  { name: 'workspace_members', columns: t({ workspace_id: 'text', user_id: 'text', role_key: 'text' }) },
];

/**
 * Server-only tables must never be queued for device write/sync
 * (docs/05 §19 footer). Throws loudly in dev; silently drops would hide bugs.
 */
export function assertSyncableTable(table: string): void {
  if (isServerOnlyTable(table)) {
    throw new Error(`Security: '${table}' is server-only and must never sync to the device`);
  }
}

// ── On-device SQLite driver ──
//
// The installed @powersync/react-native (1.35.x) opens its DB through a
// default factory that requires '@journeyapps/react-native-quick-sqlite'
// (its peer dep — see its README in node_modules). expo-sqlite is NOT a
// supported driver for this SDK version (zero references in its dist), so
// quick-sqlite is the driver. Its JS entry throws at import time when the
// native module is absent, which is exactly the Expo Go signal we use to
// fall back to the stub client.

/** On-device filename for the PowerSync SQLite database. */
export const POWERSYNC_DB_FILENAME = 'choply.db';

/** SQLite driver module required by the installed PowerSync SDK version. */
export const SQLITE_DRIVER_SPECIFIER = '@journeyapps/react-native-quick-sqlite';

/** Minimal structural surface we need from the PowerSync SDK module. */
export interface PowerSyncSchemaParts {
  // Loose constructor types: the real Schema/Table classes (from the dynamic
  // SDK import) satisfy these, and so do test doubles.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Schema: new (tables: any) => { toJSON(): unknown };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Table: new (columns: any, options?: any) => unknown;
  column: Record<ColumnType, unknown>;
}

/**
 * Builds a real PowerSync `Schema` from OFFLINE_SCHEMA.
 * PowerSync auto-adds the `id` primary key (a custom `id` column throws in
 * validate()), so `id` entries are excluded from the per-table column maps.
 */
export function buildPowerSyncSchema(parts: PowerSyncSchemaParts): { toJSON(): unknown } {
  const tables = Object.fromEntries(
    OFFLINE_SCHEMA.map((t) => [
      t.name,
      new parts.Table(
        Object.fromEntries(
          Object.entries(t.columns)
            .filter(([name]) => name !== 'id')
            .map(([name, type]) => [name, parts.column[type]]),
        ),
      ),
    ]),
  );
  return new parts.Schema(tables);
}

/** Injectable module loaders — defaults do guarded dynamic imports so the
 *  test suite can pass mocked modules instead of touching native code. */
export interface PowerSyncDeps {
  loadPowerSyncModule?: () => Promise<unknown>;
  loadSQLiteDriver?: () => Promise<unknown>;
}

/**
 * Resolves the native SQLite driver. Returns null when the native module is
 * absent (Expo Go / JS-only envs) so callers fall back to the stub client.
 */
export async function resolveSQLiteDriver(
  load?: () => Promise<unknown>,
): Promise<unknown | null> {
  try {
    if (load) return await load();
    return await import(SQLITE_DRIVER_SPECIFIER as string).catch(() => null);
  } catch {
    return null;
  }
}

/** Test-only reset for the getPowerSync() singleton. */
export function __resetPowerSyncForTests(): void {
  _client = null;
  _clientFailed = false;
}

// ── Client surface ──

export interface PowerSyncClient {
  /** Attach a sync connector (opaque handle — the Supabase connector was
   *  removed with the Clerk cutover; pass-through when provided). */
  connect(connector?: unknown): Promise<void>;
  disconnect(): Promise<void>;
  /** Queue a write that replays when online (FR-1.8 LWW field-level on flush). */
  queueWrite(table: string, op: 'insert' | 'update' | 'delete', payload: Record<string, unknown>): Promise<void>;
  flush(api?: { fetch: typeof fetch; baseUrl: string; token: () => Promise<string | null> }): Promise<number>;
  /** Offline read helper — SQLite when available, null otherwise. */
  getCached<T>(table: string, id: string): Promise<T | null>;
  /** One-off read query over the synced dataset (FR-9.3 ingredient names).
   *  Returns null when the real SQLite DB is unavailable (stub fallback). */
  lookup<T>(sql: string, params?: unknown[]): Promise<T | null>;
}

let _client: PowerSyncClient | null = null;
let _clientFailed = false;

export async function getPowerSync(deps?: PowerSyncDeps): Promise<PowerSyncClient> {
  if (_client) return _client;
  if (_clientFailed) {
    // A previous attempt already determined the native module is unusable —
    // reuse (or build) the durable stub so queued writes still survive.
    if (!_client) _client = createStubClient();
    return _client;
  }
  // Try the real @powersync/react-native first, together with its native
  // SQLite driver. Only when BOTH load do we build the real client so the
  // app behaves as a true offline-first client. If either dynamic import
  // fails (e.g. running on Expo Go where the native module is unavailable)
  // we fall back to the SecureStore-backed stub client whose queue survives
  // restarts and replays with Idempotency-Key + LWW merge.
  const loadModule =
    deps?.loadPowerSyncModule ??
    (() => import('@powersync/react-native' as string).catch(() => null));
  try {
    const [mod, driver] = await Promise.all([loadModule(), resolveSQLiteDriver(deps?.loadSQLiteDriver)]);
    if (!driver) throw new Error('SQLite driver unavailable (Expo Go?) — stub fallback');
    if (mod && typeof (mod as { PowerSyncDatabase?: unknown }).PowerSyncDatabase === 'function') {
      _client = await createRealClient(mod as { PowerSyncDatabase: new (opts: { schema: unknown; database: unknown }) => unknown });
      return _client;
    }
    throw new Error('PowerSync SDK unavailable — stub fallback');
  } catch (err) {
    // The native module failed to load — log once, then degrade.
     
    console.warn('[powersync] real client unavailable, using stub fallback:', err);
    _clientFailed = true;
  }
  _clientFailed = true;
  _client = createStubClient();
  return _client;
}

/** Builds a real PowerSync client wired to the documented bucket definitions
 *  and the on-device schema. Opens a real on-device SQLite DB at
 *  POWERSYNC_DB_FILENAME through the native quick-sqlite driver. Throws when
 *  the SDK module or driver cannot actually open the DB so getPowerSync()
 *  falls back to the stub client. */
async function createRealClient(mod: { PowerSyncDatabase: new (opts: { schema: unknown; database: unknown }) => unknown }): Promise<PowerSyncClient> {
  const schema = buildPowerSyncSchema(mod as unknown as PowerSyncSchemaParts);
  const psdb = new mod.PowerSyncDatabase({
    schema,
    database: { dbFilename: POWERSYNC_DB_FILENAME },
  }) as unknown as {
    connect: (c: unknown) => Promise<void>;
    disconnect: () => Promise<void>;
    get<T>(sql: string, params?: unknown[]): Promise<T | null>;
    writeTransaction: (cb: (tx: unknown) => Promise<void>) => Promise<void>;
  };
  let connector: unknown | null = null;
  // SecureStore-backed replay queue for the real client. PowerSync uploads
  // rows written through its own SQLite path; queued offline edits that were
  // captured on a failed network attempt are not in that path, so they need an
  // explicit network replay (same queue file the stub uses).
  const queue: QueuedWrite[] = [];
  let queueHydrated = false;
  const hydrateQueue = async (): Promise<void> => {
    if (queueHydrated) return;
    queueHydrated = true;
    queue.push(...(await loadQueue()));
  };
  return {
    async connect(client?: unknown) {
      connector = client ?? null;
      // The PowerSync backend streams bucket rows; connecting is a no-op
      // in test/dev until the sync service URL is provisioned.
      await psdb.connect(connector);
    },
    async disconnect() {
      await psdb.disconnect();
    },
    async lookup<T>(sql: string, params?: unknown[]) {
      try {
        // PowerSyncDatabase.get throws on zero rows — treat as "no match".
        return await psdb.get<T>(sql, params);
      } catch {
        return null;
      }
    },
    async queueWrite(table, op, payload) {
      assertSyncableTable(table);
      // Mirror into the shared SecureStore queue first: if PowerSync's upload
      // path is interrupted (app killed mid-write, socket closed), the edit is
      // still replayable on next launch.
      await hydrateQueue();
      queue.push({ table, op, payload, at: new Date().toISOString() });
      await persistQueue(queue);
      // Forward to the local PowerSync table — server reconciliation rides
      // PowerSync's built-in upload queue with field-level LWW. Column names
      // come from the allow-listed OFFLINE_SCHEMA (never raw interpolation).
      const def = OFFLINE_SCHEMA.find((t) => t.name === table);
      if (!def) throw new Error(`[powersync] '${table}' is not in OFFLINE_SCHEMA`);
      const id = String((payload as { id?: unknown })?.id ?? newId());
      const valueCols = Object.keys(def.columns).filter((c) => c !== 'id' && c in payload);
      const txExecute = async (
        tx: unknown,
        sql: string,
        params: unknown[],
      ): Promise<void> => {
        await (tx as { execute: (sql: string, params?: unknown[]) => Promise<unknown> }).execute(sql, params);
      };
      await psdb.writeTransaction(async (tx) => {
        if (op === 'delete') {
          await txExecute(tx, `DELETE FROM "${table}" WHERE id = ?`, [id]);
          return;
        }
        if (op === 'update') {
          if (valueCols.length > 0) {
            await txExecute(
              tx,
              `UPDATE "${table}" SET ${valueCols.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`,
              [...valueCols.map((c) => toSQLiteValue((payload as Record<string, unknown>)[c])), id],
            );
          }
          await txExecute(
            tx,
            `INSERT OR IGNORE INTO "${table}" ("id"${valueCols.length > 0 ? `, ${valueCols.map((c) => `"${c}"`).join(', ')}` : ''}) VALUES (?${valueCols.map(() => ', ?').join('')})`,
            [id, ...valueCols.map((c) => toSQLiteValue((payload as Record<string, unknown>)[c]))],
          );
          return;
        }
        await txExecute(
          tx,
          `INSERT OR REPLACE INTO "${table}" ("id"${valueCols.length > 0 ? `, ${valueCols.map((c) => `"${c}"`).join(', ')}` : ''}) VALUES (?${valueCols.map(() => ', ?').join('')})`,
          [id, ...valueCols.map((c) => toSQLiteValue((payload as Record<string, unknown>)[c]))],
        );
      });
    },
    async flush(api?: { fetch: typeof fetch; baseUrl: string; token: () => Promise<string | null> }) {
      // PowerSync only uploads rows that went through its own SQLite write
      // path. The offline edit queue is a SEPARATE SecureStore queue, so it
      // has to be replayed over the network explicitly — returning 0 here (as
      // this did) silently discarded every queued offline edit on any device
      // where the native module loaded.
      await hydrateQueue();
      return replayQueue(queue, api);
    },
    async getCached<T>(table: string, id: string) {
      // Offline read from the on-device DB; SecureStore keeps the
      // last-known-good fallback so the UI shows something on a cold launch.
      try {
        if (OFFLINE_SCHEMA.some((t) => t.name === table)) {
          const row = await psdb.get<T | null>(`SELECT * FROM "${table}" WHERE id = ? LIMIT 1`, [id]);
          if (row) return row;
        }
      } catch {
        /* fall through to the SecureStore snapshot */
      }
      return (await getCachedFromSecureStore<T>(table, id)) ?? null;
    },
  };
}

/** Coerce a payload value to something SQLite can bind. */
function toSQLiteValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  return value;
}


async function getCachedFromSecureStore<T>(table: string, id: string): Promise<T | null> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return null;
    const raw = await SecureStore.getItemAsync(`choply.cache.${table}.${id}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

const QUEUE_KEY = 'choply.offline.writes';
const SHARES_KEY = 'choply.offline.shares';

interface QueuedWrite {
  table: string;
  op: 'insert' | 'update' | 'delete';
  payload: Record<string, unknown>;
  at: string;
}

function newId(): string {
  // Hermes has no global crypto.randomUUID — timestamp + rand is enough for
  // client-side dedupe keys (server issues canonical ids).
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** LWW stamp for a queued write: explicit row updatedAt wins, else queue time.
 *  ISO-8601 strings compare chronologically, so lexicographic >= is enough. */
function writeStamp(w: QueuedWrite): string {
  const u = (w.payload as { updatedAt?: unknown })?.updatedAt;
  return typeof u === 'string' ? u : w.at;
}

function rowKey(w: QueuedWrite): string | null {
  const id = (w.payload as { id?: unknown })?.id;
  return typeof id === 'string' && id ? `${w.table}:${id}` : null;
}

function mergePayloads(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a, ...b };
  const ac = a.changes;
  const bc = b.changes;
  if (ac && typeof ac === 'object' && bc && typeof bc === 'object') {
    out.changes = { ...(ac as Record<string, unknown>), ...(bc as Record<string, unknown>) };
  }
  return out;
}

/** LWW coalesce (FR-1.8): repeated updates to the same row collapse into one
 *  write carrying the latest fields by updatedAt. Inserts/deletes keep their
 *  original order — an insert followed by an update must still replay as
 *  POST then PATCH, otherwise the PATCH would 404 on a row that was never
 *  created. */
function coalesceUpdates(queue: QueuedWrite[]): QueuedWrite[] {
  const merged: QueuedWrite[] = [];
  const updateIdx = new Map<string, number>();
  for (const w of queue) {
    const key = w.op === 'update' ? rowKey(w) : null;
    if (!key) {
      merged.push(w);
      continue;
    }
    const at = updateIdx.get(key);
    if (at === undefined) {
      updateIdx.set(key, merged.length);
      merged.push(w);
      continue;
    }
    const prev = merged[at]!;
    if (writeStamp(w) >= writeStamp(prev)) {
      merged[at] = { table: w.table, op: w.op, payload: mergePayloads(prev.payload, w.payload), at: w.at };
    } else {
      merged[at] = { ...prev, payload: mergePayloads(w.payload, prev.payload) };
    }
  }
  return merged;
}

async function persistQueue(queue: QueuedWrite[]): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (SecureStore) await SecureStore.setItemAsync(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    /* storage unavailable — writes stay in-memory */
  }
}

async function loadQueue(): Promise<QueuedWrite[]> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return [];
    const raw = await SecureStore.getItemAsync(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedWrite[]) : [];
  } catch {
    return [];
  }
}

/** Route table for the offline replay (FR-1.8). Anything absent here is
 *  retained in the queue rather than dropped, so an unmapped table never
 *  silently loses a write. */
const REPLAY_ROUTES: Record<string, { insert?: string; update?: (id: string) => string }> = {
  recipes: { insert: '/recipes', update: (id) => `/recipes/${id}` },
  pantry_items: { insert: '/pantry/items', update: (id) => `/pantry/items/${id}` },
  calendar_entries: { insert: '/calendar/entries', update: (id) => `/calendar/entries/${id}` },
};

/**
 * Replay queued offline writes (FR-1.8).
 *
 * Extract of the stub client's inline implementation, hoisted so BOTH the
 * SecureStore-backed client and the real @powersync/react-native client use
 * the same replay. The real client's flush() previously returned a hardcoded
 * `0` on the grounds that "PowerSync uploads on its own" — but the offline
 * edit queue is our own SecureStore queue, not PowerSync's, so on any device
 * with the native module present every queued offline edit was accepted,
 * persisted, and then never sent.
 *
 * Inserts POST to the collection route; updates PATCH the row route with only
 * the changed fields so the merge is field-level last-writer-wins. Queued
 * updates to the same row coalesce first (last write wins by `at`). Each
 * request carries an Idempotency-Key from (table,id,at,op) so a retry dedupes
 * server-side per docs/06 §1.5. 402/409 mean the server refused durably
 * (entitlement cap / duplicate) — counted as flushed so they don't retry
 * forever.
 */
async function replayQueue(
  queue: QueuedWrite[],
  api?: { fetch: typeof fetch; baseUrl: string; token: () => Promise<string | null> },
): Promise<number> {
  if (queue.length === 0) return 0;
  let flushed = 0;
  const remaining: QueuedWrite[] = [];
  for (const w of coalesceUpdates(queue)) {
    const spec = REPLAY_ROUTES[w.table];
    if (!spec || !api) {
      remaining.push(w);
      continue;
    }
    try {
      const token = await api.token();
      if (!token) {
        remaining.push(w);
        continue;
      }
      const isUpdate = w.op === 'update' && typeof w.payload?.id === 'string';
      const url = `${api.baseUrl}${isUpdate ? spec.update!(w.payload.id as string) : spec.insert}`;
      const res = await api.fetch(url, {
        method: isUpdate ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `${w.table}:${String(w.payload?.id ?? w.at)}:${w.op}`,
        },
        body: JSON.stringify(isUpdate ? w.payload.changes ?? w.payload : w.payload),
      });
      if (res.ok || res.status === 402 || res.status === 409) flushed++;
      else remaining.push(w);
    } catch {
      remaining.push(w);
    }
  }
  queue.length = 0;
  queue.push(...remaining);
  await persistQueue(queue);
  return flushed;
}

function createStubClient(): PowerSyncClient {
  const queue: QueuedWrite[] = [];
  let hydrated = false;

  const hydrate = async () => {
    if (hydrated) return;
    hydrated = true;
    queue.push(...(await loadQueue()));
  };

  return {
    async connect(_connector?: unknown) {
      await hydrate();
      // Real PowerSync opens SQLite + starts bucket sync here.
    },
    async disconnect() {
      queue.length = 0;
      hydrated = false;
    },
    async queueWrite(table, op, payload) {
      assertSyncableTable(table);
      await hydrate();
      queue.push({ table, op, payload, at: new Date().toISOString() });
      await persistQueue(queue);
    },
    async flush(api?: { fetch: typeof fetch; baseUrl: string; token: () => Promise<string | null> }) {
      await hydrate();
      return replayQueue(queue, api);
    },
    async getCached<T>(table: string, id: string) {
      return (await getCachedFromSecureStore<T>(table, id)) ?? null;
    },
    async lookup(_sql: string, _params?: unknown[]) {
      // Stub has no SQLite dataset — callers fall back to the authored name.
      return null;
    },
  };
}

export interface OfflineShare {
  id: string;
  kind: 'url' | 'text' | 'media';
  payload: string;
  /** MIME type for queued media (cached file URI in payload). */
  mime?: string;
  createdAt: string;
}

/**
 * FR-1.8 — queue a write when the network path fails.
 *
 * The offline write queue, the replay loop and the coalescing logic all existed,
 * but nothing ever called `queueWrite`: every screen either threw on a failed
 * request or swallowed it. So "edit a recipe on the train" silently did nothing
 * and the cook lost the edit. Call this from mutation sites when the primary
 * request fails; the change is persisted durably and replayed on reconnect.
 *
 * Only server-ownable tables are accepted (`assertSyncableTable`), and only
 * `update`/`insert` are meaningful for the field-level LWW merge — deletes are
 * accepted too but the replay route map only POSTs/PATCHes, so a queued delete
 * is retained until the caller confirms it another way.
 */
export async function queueOfflineWrite(
  table: string,
  op: 'insert' | 'update' | 'delete',
  payload: Record<string, unknown>,
): Promise<boolean> {
  try {
    const client = await getPowerSync();
    await client.queueWrite(table, op, payload);
    return true;
  } catch {
    // Server-only table, storage unavailable, or schema mismatch — the caller
    // has already surfaced the failure; don't throw a second error here.
    return false;
  }
}

/** Number of writes still waiting to replay (badge for an "N pending" hint). */
export async function pendingOfflineWriteCount(): Promise<number> {
  try {
    const queue = await loadQueue();
    return queue.length;
  } catch {
    return 0;
  }
}

export async function enqueueOfflineShare(kind: OfflineShare['kind'], payload: string, mime?: string): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return;
    const raw = await SecureStore.getItemAsync(SHARES_KEY);
    const items: OfflineShare[] = raw ? (JSON.parse(raw) as OfflineShare[]) : [];
    items.push({ id: newId(), kind, payload, mime, createdAt: new Date().toISOString() });
    await SecureStore.setItemAsync(SHARES_KEY, JSON.stringify(items));
  } catch {
    /* storage unavailable — share is lost, same as a dropped OS share */
  }
}

export async function flushOfflineShares(apiBaseUrl: string, getToken: () => Promise<string | null>): Promise<number> {
  // Replays offline shares after login; returns count flushed.
  try {
    const SecureStore = (await import('expo-secure-store' as string).catch(() => null)) as never as { getItemAsync: (k: string) => Promise<string | null>; setItemAsync: (k: string, v: string) => Promise<void>; deleteItemAsync: (k: string) => Promise<void> } | null;
    if (!SecureStore) return 0;
    const raw = await SecureStore.getItemAsync(SHARES_KEY);
    if (!raw) return 0;
    const items: OfflineShare[] = JSON.parse(raw);
    let flushed = 0;
    const remaining: OfflineShare[] = [];
    for (const item of items) {
      const token = await getToken();
      if (!token) { remaining.push(item); break; }
      // FR-1.1: queued media replays as a text-kind data-URL import (same as
      // the online path); url/text replay with their own shapes.
      let body: Record<string, unknown> | null = null;
      if (item.kind === 'url') body = { kind: 'url', url: item.payload };
      else if (item.kind === 'text') body = { kind: 'text', text: item.payload };
      else if (item.kind === 'media') {
        try {
          const FS = (await import('expo-file-system').catch(() => null)) as never as {
            readAsStringAsync: (uri: string, opts?: { encoding?: string }) => Promise<string>;
          } | null;
          if (!FS) { remaining.push(item); continue; }
          const b64 = await FS.readAsStringAsync(item.payload, { encoding: 'base64' });
          body = { kind: 'text', text: `data:${item.mime ?? 'image/jpeg'};base64,${b64}` };
        } catch {
          remaining.push(item);
          continue;
        }
      }
      if (!body) { remaining.push(item); continue; }
      const res = await fetch(`${apiBaseUrl}/imports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': item.id },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        flushed++;
        // Drop the cached media file after a successful replay.
        if (item.kind === 'media') {
          try {
            const FS = (await import('expo-file-system').catch(() => null)) as never as { deleteAsync: (uri: string) => Promise<void> } | null;
            await FS?.deleteAsync(item.payload);
          } catch { /* cache cleanup is best-effort */ }
        }
      } else {
        remaining.push(item);
      }
    }
    if (remaining.length === 0) await SecureStore.deleteItemAsync(SHARES_KEY);
    else await SecureStore.setItemAsync(SHARES_KEY, JSON.stringify(remaining));
    return flushed;
  } catch {
    return 0;
  }
}

// ── Active session resume (FR-3.10): "Resume session?" after app kill ──

const ACTIVE_SESSION_KEY = 'choply.session.active';

/** Task-position snapshot: which step the cook was on when we last saw them. */
export interface ActiveSessionSnapshot {
  sessionId: string;
  /** Active taskOrder at save time; null when unknown (legacy id-only saves). */
  taskOrder: number | null;
  updatedAt: string;
}

/** Serialize for SecureStore. Plain ids stay supported via the parser below. */
export function serializeActiveSession(input: string | ActiveSessionSnapshot): string {
  if (typeof input === 'string') {
    return JSON.stringify({ v: 1, sessionId: input, taskOrder: null, updatedAt: new Date().toISOString() });
  }
  return JSON.stringify({ v: 1, sessionId: input.sessionId, taskOrder: input.taskOrder ?? null, updatedAt: input.updatedAt });
}

/** Parse both the v1 JSON envelope and legacy plain-id values (pre-position). */
export function parseActiveSessionSnapshot(raw: string | null | undefined): ActiveSessionSnapshot | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('{')) {
    return { sessionId: trimmed, taskOrder: null, updatedAt: '' };
  }
  try {
    const parsed = JSON.parse(trimmed) as { sessionId?: unknown; taskOrder?: unknown; updatedAt?: unknown };
    if (typeof parsed.sessionId !== 'string' || !parsed.sessionId) return null;
    return {
      sessionId: parsed.sessionId,
      taskOrder: typeof parsed.taskOrder === 'number' && Number.isFinite(parsed.taskOrder) ? parsed.taskOrder : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

/** Persist the live session id + (optionally) the active task position.
 *  Old callers pass just the id — that still works (taskOrder: null). */
export async function saveActiveSession(sessionId: string, opts?: { taskOrder?: number | null }): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (SecureStore) {
      await SecureStore.setItemAsync(
        ACTIVE_SESSION_KEY,
        serializeActiveSession({
          sessionId,
          taskOrder: opts?.taskOrder ?? null,
          updatedAt: new Date().toISOString(),
        }),
      );
    }
  } catch {
    /* best-effort */
  }
}

export async function getActiveSessionSnapshot(): Promise<ActiveSessionSnapshot | null> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    return parseActiveSessionSnapshot(await SecureStore?.getItemAsync(ACTIVE_SESSION_KEY));
  } catch {
    return null;
  }
}

export async function getActiveSessionId(): Promise<string | null> {
  return (await getActiveSessionSnapshot())?.sessionId ?? null;
}

export async function clearActiveSession(): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (SecureStore) await SecureStore.deleteItemAsync(ACTIVE_SESSION_KEY);
  } catch {
    /* best-effort */
  }
}

// ── Offline read cache (FR-1.8): last-known library snapshot in SecureStore ──

const RECIPE_CACHE_KEY = 'choply.offline.recipes';
const RECIPE_CACHE_MAX_BYTES = 400_000;

export async function cacheRecipes(recipes: unknown[]): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return;
    let json = JSON.stringify(recipes);
    // Keep the newest entries if the snapshot would overflow storage limits.
    while (json.length > RECIPE_CACHE_MAX_BYTES && Array.isArray(recipes) && recipes.length > 1) {
      recipes = recipes.slice(0, Math.max(1, Math.floor(recipes.length * 0.75)));
      json = JSON.stringify(recipes);
    }
    if (json.length <= RECIPE_CACHE_MAX_BYTES) await SecureStore.setItemAsync(RECIPE_CACHE_KEY, json);
  } catch {
    /* cache write is best-effort */
  }
}

export async function getCachedRecipes<T>(): Promise<T[] | null> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return null;
    const raw = await SecureStore.getItemAsync(RECIPE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as T[]) : null;
  } catch {
    return null;
  }
}

// ── Offline read cache (FR-1.8): per-recipe detail snapshot ────────────────
//
// The library LIST has had a cache fallback for a while, but opening a recipe
// only ever hit the network, so "cached recipes are viewable offline" (FR-1.8)
// failed on the very screen that matters most. Keyed per id so one recipe's
// snapshot does not evict another's.

const RECIPE_DETAIL_KEY = (id: string) => `choply.offline.recipe.${id}`;
const RECIPE_DETAIL_MAX_BYTES = 200_000;
const RECIPE_DETAIL_MAX_ENTRIES = 40;

export async function cacheRecipeDetail(id: string, recipe: unknown): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return;
    const json = JSON.stringify(recipe);
    if (json.length > RECIPE_DETAIL_MAX_BYTES) return;
    await SecureStore.setItemAsync(RECIPE_DETAIL_KEY(id), json);
    await pruneRecipeDetailCache(SecureStore);
  } catch {
    /* best-effort */
  }
}

export async function getCachedRecipeDetail<T>(id: string): Promise<T | null> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return null;
    const raw = await SecureStore.getItemAsync(RECIPE_DETAIL_KEY(id));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/**
 * SecureStore keys() + deleteItemAsync are not available on every platform, so
 * pruning is best-effort: an unbounded cache would eventually make every write
 * slower, but losing the pruning path is not worth a crash.
 */
async function pruneRecipeDetailCache(SecureStore: {
  getItemAsync(k: string): Promise<string | null>;
  setItemAsync(k: string, v: string): Promise<void>;
  deleteItemAsync?(k: string): Promise<void>;
}): Promise<void> {
  try {
    if (typeof (SecureStore as { getAllKeysAsync?: unknown }).getAllKeysAsync !== 'function') return;
    const keys = (await (SecureStore as unknown as { getAllKeysAsync(): Promise<string[]> }).getAllKeysAsync())
      .filter((k) => k.startsWith('choply.offline.recipe.'));
    if (keys.length <= RECIPE_DETAIL_MAX_ENTRIES) return;
    const doomed = keys.slice(0, keys.length - RECIPE_DETAIL_MAX_ENTRIES);
    for (const k of doomed) await SecureStore.deleteItemAsync?.(k);
  } catch {
    /* ignore */
  }
}

/**
 * Remove every offline recipe snapshot (FR-1.8). Called on sign-out: without
 * this, the next account to sign in on the device could read the previous
 * account's cached recipes.
 */
export async function purgeRecipeCaches(): Promise<void> {
  try {
    const SecureStore = await import('expo-secure-store').catch(() => null);
    if (!SecureStore) return;
    await SecureStore.deleteItemAsync(RECIPE_CACHE_KEY);
    const gk = (SecureStore as unknown as { getAllKeysAsync?: () => Promise<string[]> }).getAllKeysAsync;
    if (typeof gk !== 'function') return;
    const keys = (await (SecureStore as unknown as { getAllKeysAsync(): Promise<string[]> }).getAllKeysAsync())
      .filter((k) => k.startsWith('choply.offline.recipe.'));
    for (const k of keys) await SecureStore.deleteItemAsync(k);
  } catch {
    /* best-effort */
  }
}
