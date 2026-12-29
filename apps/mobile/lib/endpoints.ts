// Typed endpoint functions per API domain (docs/06-API-Specification.md §2).
// Response shapes mirror apps/api route handlers.
import type { RecipeInput } from '@uneats/shared';
import { api } from './client';
import { newIdempotencyKey } from './idempotency';
import { loadMigrationPayload, runVaultMigration } from './vaultMigration';
import { appendFile } from './formFile';
import { isoDay } from './calendarView';

// ── me / profile ──
export interface MeSettings {
  prepPreferences?: string[];
  cuisinePreferences?: string[];
  dietaryRestrictions?: string[];
  /** @deprecated use `units` (server contract PATCH /me/settings). Kept for compat. */
  measurementSystem?: 'metric' | 'us';
  /** Server contract (docs/06 §2.1): metric|imperial. */
  units?: 'metric' | 'imperial';
  language?: string;
  /** @deprecated use voice.speechLocale. Kept for compat. */
  aiLanguage?: string;
  voice?: { partnerVoice?: string; speechLocale?: string };
  skillLevel?: 'beginner' | 'home' | 'pro';
  defaultServings?: number;
  /** Answers given during onboarding. */
  onboarding?: {
    goal?: 'save_recipes' | 'plan_meals' | 'waste_less' | 'learn_to_cook' | 'save_money';
    obstacle?: 'deciding' | 'time' | 'missing_ingredients' | 'scattered_recipes' | 'skills';
    heardFrom?: 'friend' | 'instagram' | 'youtube' | 'app_store' | 'search' | 'x_twitter' | 'other';
  };
}

export interface MeProfile {
  id: string;
  email: string | null;
  displayName: string | null;
  /** Public handle used for discovery in community search and the DM picker. */
  username?: string | null;
  avatarUrl: string | null;
  plan: string;
  settings: MeSettings | null;
  createdAt: string;
  workspaceMemberships: Array<{ workspaceId: string; role: string; name: string }>;
}

export function fetchMe() {
  return api.get<MeProfile>('/me');
}

/** B1.3 — collection (folder) summary returned by GET /collections. */
export interface CollectionSummary {
  id: string;
  name: string;
  coverUrl: string | null;
  recipeCount: number;
  createdAt: string;
  /** Only when the list was asked about one recipe. */
  contains?: boolean;
}

export function listCollections(recipeId?: string) {
  return api.get<{ data: CollectionSummary[] }>(`/recipes/collections${recipeId ? `?recipeId=${encodeURIComponent(recipeId)}` : ''}`);
}

/** FR-1.7 — create a folder/collection. */
export function createCollection(name: string, coverUrl?: string) {
  return api.post<{ id: string; name: string }>('/recipes/collections', { name, ...(coverUrl ? { coverUrl } : {}) }, newIdempotencyKey());
}

/** FR-1.7 — delete a collection (recipes themselves are untouched). */
export function deleteCollection(id: string) {
  return api.del<void>(`/recipes/collections/${id}`);
}

/** FR-1.7 — one recipe into a collection. */
export function addRecipeToCollection(collectionId: string, recipeIds: string[]) {
  return api.post<{ ok: true }>(`/recipes/collections/${collectionId}/recipes`, { recipeIds });
}

export function updateMe(profile: { displayName?: string; avatarUrl?: string; bio?: string; username?: string }) {
  return api.patch<MeProfile & { bio?: string | null }>('/me', profile);
}

export function updateMeSettings(settings: MeSettings) {
  return api.patch<{ ok: true }>('/me/settings', settings);
}

// ── recipes ──
export interface RecipeSummary {
  id: string;
  title: string;
  coverUrl: string | null;
  cuisine: string | null;
  /** Free-form user tags (0022). Drives the FR-1.7 tag filter/chips. */
  tags: string[];
  /** Dietary taxonomy attached by the extraction job. Drives the diet filter. */
  dietTags?: string[];
  course?: string | null;
  servings: number | null;
  totalMinutes: number | null;
  source: { type: string; [k: string]: unknown };
  lastCookedAt: string | null;
  cookCount: number;
  updatedAt: string;
}

/**
 * Read model for the recipe screen. `RecipeInput` (the zod POST body) marks
 * `vaultEncrypted` required-with-default; the read model widens it to optional
 * so a decrypted/legacy payload without the flag still typechecks.
 */
export interface RecipeDetail extends Omit<RecipeInput, 'vaultEncrypted'> {
  id: string;
  description?: string;
  updatedAt: string;
  /** changes.md §8 — where the name came from: the source video's own title
   *  ('video'), the model's guess ('generated') or the user's edit ('user'). */
  titleSource?: 'video' | 'generated' | 'user';
  /** Voice notes linked to this recipe (POST /recipes/from-voice → extract
   *  job sets voice_notes.recipe_id). Transcripts only — the API exposes no
   *  audio playback URL, so the client must not invent one. */
  voiceNotes?: Array<{ id: string; transcript: string | null; locale: string | null; createdAt: string }>;
  /** FR-6.3 vault read path: opaque ciphertext + the caller's wrapped-RCK
   *  envelope, present only when the recipe is sealed. Decrypted on-device
   *  by lib/vaultRead — the server never holds an unwrapped key. */
  vaultEncrypted?: boolean;
  bodyCiphertextB64?: string | null;
  titleCiphertextB64?: string | null;
  wrappedRckB64?: string | null;
}

export function listRecipes(cursor?: string, search?: string, filters?: { cuisine?: string; source?: string; vault?: string; tag?: string; collectionId?: string; diet?: string; sort?: 'recent' | 'az' | 'cooked' | 'last_cooked' }) {
  const q = new URLSearchParams();
  if (cursor) q.set('cursor', cursor);
  // B1.3 — server-side filters for FR-1.7: tag (matches diet_tags),
  // collectionId (joins collectionRecipes), and sort (recent | az |
  // cooked | last_cooked). Cuisine still rides inside ?q= so the server's
  // ilike match picks up case-insensitive title/cuisine — kept this way
  // for back-compat with the existing text-search path.
  const qText = [search, filters?.cuisine].filter(Boolean).join(' ');
  if (qText) q.set('q', qText);
  if (filters?.source) q.set('source', filters.source);
  if (filters?.vault) q.set('vault', filters.vault);
  if (filters?.tag) q.set('tag', filters.tag);
  if (filters?.collectionId) q.set('collectionId', filters.collectionId);
  if (filters?.diet) q.set('diet', filters.diet);
  if (filters?.sort) q.set('sort', filters.sort);
  return api.get<{ data: RecipeSummary[]; page: { nextCursor: string | null; hasMore: boolean } }>(`/recipes?${q}`);
}

/**
 * FR-8.6 — "Add to pantry" from a recipe. Creates one pantry row per
 * ingredient (scaled to `servings`), skipping optional and unit-less lines.
 * Partial success is normal, so the response reports added + skipped.
 */
export function addRecipeToPantry(input: {
  recipeId: string;
  servings?: number;
  includeOptional?: boolean;
  location?: 'fridge' | 'pantry' | 'freezer';
  quality?: 'fresh' | 'good' | 'use_soon' | 'poor';
  expiryDays?: number;
}): Promise<{
  data: PantryItem[];
  skipped: Array<{ name: string; reason: 'no_unit' | 'plan_limit' }>;
  addedCount: number;
  skippedCount: number;
  limitReached: boolean;
}> {
  return api.post('/pantry/items/from-recipe', input);
}

/** FR-9.3 — canonical ingredient search (server-backed autocomplete).
 *
 * The canonical ontology is what makes allergen data, nutrition, unit
 * conversion and localized names work. Without linking a line to it, all
 * four are silently wrong. The endpoint scopes results to the caller's
 * locale with the English name as a fallback. */
export function searchIngredients(params: { q: string; locale?: string; limit?: number }) {
  const query = new URLSearchParams({ q: params.q });
  if (params.locale) query.set('locale', params.locale);
  if (params.limit) query.set('limit', String(params.limit));
  return api.get<{ data: Array<{ id: string; name: string; locale: string; canonicalKey: string; category: string | null }> }>(
    `/pantry/ingredients/search?${query.toString()}`,
  );
}

export function fetchRecipe(id: string) {
  return api.get<RecipeDetail>(`/recipes/${id}`);
}

export function createRecipe(input: RecipeInput) {
  return api.post<RecipeDetail>('/recipes', input);
}

export function updateRecipe(id: string, input: Partial<RecipeInput>) {
  return api.patch<RecipeDetail>(`/recipes/${id}`, input);
}

export function deleteRecipe(id: string) {
  return api.del<{ ok: true }>(`/recipes/${id}`);
}

/** Server response for POST /recipes/:id/scale (docs/06 §2.2). Note the server
 *  does NOT return a `recipe` object — it returns the rescaled ingredients plus
 *  notes and (AI Pro+) batching advice. Callers previously spread `res.recipe`,
 *  which was a silent no-op. */
export interface ScaleResult {
  servings: number;
  ingredients: Array<{ name: string; quantity?: number | null; unit?: string | null; ingredientId?: string | null }>;
  notes?: string[];
  /** `batchingAdvice()` returns a COUNT of batches; the server sends a number. */
  batches?: number;
}

export function scaleRecipe(id: string, targetServings: number) {
  // API contract (scaleRecipeSchema): { servings } — the server loads the
  // recipe itself, so the client never sends its copy.
  return api.post<ScaleResult>(`/recipes/${id}/scale`, { servings: targetServings });
}

/**
 * Vault re-seal (docs/10 §2.8): commit an on-device edit of a sealed recipe.
 * The client decrypts → edits → re-seals the full snapshot under a fresh RCK;
 * the server only verifies the concurrency token computed over the PRE-EDIT
 * ciphertext (no plaintext ever crosses the wire) and swaps archive +
 * envelope in one transaction. A 409 means another device edited first.
 */
export function resealRecipe(input: {
  id: string;
  archiveCiphertextB64: string;
  wrappedArchiveKeyB64: string;
  titleCiphertextB64?: string;
  token: string;
}) {
  return api.post<RecipeDetail & { resealed?: boolean }>(
    `/recipes/${input.id}/reseal`,
    {
      archiveCiphertextB64: input.archiveCiphertextB64,
      wrappedArchiveKeyB64: input.wrappedArchiveKeyB64,
      ...(input.titleCiphertextB64 ? { titleCiphertextB64: input.titleCiphertextB64 } : {}),
      token: input.token,
    },
    newIdempotencyKey(),
  );
}

/**
 * A4 / docs/10 §2.8 (client-only): called from onboarding for Pro+ users who
 * just set up their recovery phrase. Keys are resolved account-scoped via
 * loadMigrationPayload (authenticated /me → SecureStore UMK + server envelope);
 * the legacy globalThis handoff is gone. Each recipe is sealed ON-DEVICE; the
 * server only ever sees the UMK-wrapped DEK and per-recipe ciphertext + wrapped
 * RCK. Returns true if the loop ran, false if key material was unavailable
 * (caller should silently skip rather than alert). Per-recipe failures are
 * counted, not thrown — the next pass resumes the remaining work list.
 */
export async function migrateExistingRecipes(): Promise<boolean> {
  const payload = await loadMigrationPayload();
  if (!payload) return false;
  try {
    await runVaultMigration({
      api,
      dekB64: payload.dekB64,
      wrappedDekB64: payload.wrappedDekB64,
    });
    return true;
  } catch {
    return false;
  }
}

export type ImportStatusFilter = 'queued' | 'processing' | 'ready' | 'failed' | 'not_a_recipe';

export interface ImportJobView {
  id: string;
  kind: 'url' | 'text' | 'media' | 'voice';
  status: ImportStatusFilter | string;
  failureReason?: string | null;
  recipeId?: string | null;
  createdAt: string;
  rawPayload?: string | null;
  platform?: string | null;
  /** FR-1.3: ready but extraction confidence < 0.85 — show the review chip. */
  needsReview?: boolean;
}

/** All imports for the caller (newest first), optionally filtered by state (FR-1.3). */
export function listImports(status?: ImportStatusFilter) {
  const q = status ? `?status=${status}` : '';
  return api.get<{ data: ImportJobView[]; page: { nextCursor: string | null; hasMore: boolean } }>(`/imports${q}`);
}

/** Re-enqueue a failed/not-a-recipe import after manual fix (FR-1.3). */
export function retryImport(id: string) {
  return api.post<{ importId: string; status: string }>(`/imports/${id}/retry`, {}, newIdempotencyKey());
}

/** FR-1.3 manual fallback: save a failed/not-a-recipe import as an editable bookmark recipe. */
export function bookmarkImport(id: string, title: string) {
  return api.post<{ recipeId: string }>(`/imports/${id}/bookmark`, { title }, newIdempotencyKey());
}

/** FR-1.7 bulk actions: delete / add-to-collection / remove-from-collection. */
export function bulkRecipes(
  ids: string[],
  op: 'delete' | 'addToCollection' | 'removeFromCollection' | 'moveToCollection' | 'addTag' | 'removeTag' | 'export',
  collectionId?: string,
  tags?: string[],
  /** For a move: the one folder to leave. Without it, the recipe leaves them all. */
  fromCollectionId?: string,
) {
  // FR-1.7: bulk export returns a portable JSON archive in `export`.
  return api.post<{ op: string; applied: number; skipped: string[]; export?: { format: string; exportedAt: string; recipes: unknown[] } }>(
    '/recipes/bulk',
    { ids, op, collectionId, tags, fromCollectionId },
    newIdempotencyKey(),
  );
}

// ── auto-buy (FR-4.2) ──
export interface AutobuySettings {
  enabled: boolean;
  perTransactionCapInr: number;
  requireConfirmation: boolean;
  defaultPaymentMethodId: string | null;
  upiMandateId: string | null;
}

export function getAutobuySettings() {
  return api.get<AutobuySettings>('/me/autobuy');
}

export function updateAutobuySettings(input: { enabled?: boolean; perTransactionCapInr?: number; requireConfirm?: boolean }) {
  return api.patch<{ ok: true }>('/me/autobuy', input);
}

// ── pantry ──
export interface PantryItem {
  id: string;
  name: string;
  /** Wire shape from pantry.ts toView(): quantity is an object, not a number. */
  quantity: { value: number; unit: string };
  status: string;
  expiryDate: string | null;
  location: string;
  quality: string;
  /** FR-8.1 — the fields below were returned by the API but absent from this
   *  type, so the mobile client could not render or edit them. */
  mfgDate?: string | null;
  brand?: string | null;
  barcode?: string | null;
  purchasePriceInr?: number | null;
  lowThreshold: number | null;
  updatedAt: string;
}

/** Views the API derives (docs/06 §2.8). 'all' maps to the plain items list. */
export type PantryView = 'in_stock' | 'missing' | 'run_out' | 'expired' | 'expiring' | 'all';

export function listPantry(view: PantryView) {
  // API accepts exactly: in_stock|missing|run_out|expired|expiring_soon.
  if (view === 'all') return api.get<{ data: PantryItem[]; page: { nextCursor: string | null; hasMore: boolean } }>(`/pantry/items`);
  const apiView = view === 'expiring' ? 'expiring_soon' : view;
  return api.get<{ data: PantryItem[]; page: { nextCursor: string | null; hasMore: boolean } }>(`/pantry/views/${apiView}`);
}

export interface PantryInput {
  name: string;
  quantity: number;
  unit: string;
  expiryDate?: string;
  /** FR-8.1 fresh | good | use_soon | poor — drives the Ghee/Chili semantics. */
  quality?: 'fresh' | 'good' | 'use_soon' | 'poor';
  /** FR-8.1 fridge | pantry | freezer. */
  location?: 'fridge' | 'pantry' | 'freezer';
  /** FR-8.1 manufacturing date (distinct from expiry). */
  mfgDate?: string;
  /** FR-8.1 brand + barcode are optional and feed the Budget/Basket agents. */
  brand?: string;
  barcode?: string;
  /** FR-8.1 purchase price in RUPEES (the API converts to paise) — feeds the
   *  Budget Agent (FR-4.4). Named `Inr` to match the wire contract. */
  purchasePriceInr?: number;
  lowThreshold?: number;
}

export function addPantryItem(input: PantryInput) {
  return api.post<{ data: PantryItem[] }>('/pantry/items', {
    name: input.name,
    quantity: { value: input.quantity, unit: input.unit || 'g' },
    quality: input.quality ?? 'good',
    location: input.location ?? 'pantry',
    mfgDate: input.mfgDate,
    brand: input.brand,
    barcode: input.barcode,
    // API takes rupees and stores minor units; sending paise here made the
    // Budget Agent read 100x the real price.
    purchasePriceInr: input.purchasePriceInr,
    expiryDate: input.expiryDate,
    lowStockThreshold: input.lowThreshold,
  });
}

export function updatePantryItem(
  id: string,
  patch: Partial<{
    quantity: number;
    unit: string;
    expiryDate: string | null;
    quality: string;
    status: string;
    lowThreshold: number | null;
    // FR-8.1 — these are all accepted by PATCH /pantry/items/:id.
    location: string | null;
    mfgDate: string | null;
    brand: string | null;
    barcode: string | null;
    purchasePriceInr: number | null;
  }> & { currentUnit?: string },
) {
  const body: Record<string, unknown> = {};
  if (patch.quantity !== undefined) body.quantity = { value: patch.quantity, unit: patch.currentUnit ?? patch.unit ?? 'g' };
  else if (patch.unit) body.unit = patch.unit;
  if (patch.expiryDate !== undefined) body.expiryDate = patch.expiryDate ?? undefined;
  if (patch.quality) body.quality = patch.quality;
  if (patch.status) body.status = patch.status;
  if (patch.lowThreshold !== undefined) body.lowStockThreshold = patch.lowThreshold ?? undefined;
  // Null means "clear this field", so forward undefined-vs-null faithfully
  // rather than collapsing both to undefined.
  for (const key of ['location', 'mfgDate', 'brand', 'barcode', 'purchasePriceInr'] as const) {
    if (patch[key] !== undefined) body[key] = patch[key];
  }
  return api.patch<{ data: PantryItem[] }>(`/pantry/items/${id}`, body);
}

/** FR-8.3 voice entry: upload an audio clip → transcript + structured line
 *  items for review. The API meters it against the shared voice-note quota. */
export async function pantryFromVoice(
  audioUri: string,
  opts?: { locale?: string; durationS?: number },
): Promise<{ transcript: string; voiceNoteId: string; items: Array<{ name: string; quantity: number | null; unit: string | null }> }> {
  const token = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
  const bearer = token ? await token.getToken() : null;
  const form = new FormData();
  await appendFile(form, 'audio', audioUri, 'pantry.webm');
  const q = new URLSearchParams();
  if (opts?.locale) q.set('locale', opts.locale);
  if (opts?.durationS) q.set('durationS', String(opts.durationS));
  const res = await fetch(`${token?.baseUrl ?? ''}/pantry/from-voice${q.toString() ? `?${q}` : ''}`, {
    method: 'POST',
    // No Content-Type: fetch writes it, with the boundary the server needs.
    headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: form,
  });
  if (!res.ok) throw new Error(`Voice add failed (${res.status})`);
  return (await res.json()) as { transcript: string; voiceNoteId: string; items: Array<{ name: string; quantity: number | null; unit: string | null }> };
}

/** Photos of one product → one pantry item, written by the server. */
export async function scanProduct(photoUris: string[], idempotencyKey: string) {
  const opts = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
  const bearer = await opts.getToken();
  const form = new FormData();
  for (const [i, uri] of photoUris.entries()) await appendFile(form, 'image', uri, `product-${i + 1}.jpg`);
  form.append('today', isoDay(new Date()));
  const res = await fetch(`${opts.baseUrl}/pantry/scan`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: form,
  });
  const body = (await res.json().catch(() => null)) as
    | { item: PantryItem; expiryEstimated: boolean; error?: { message?: string } }
    | null;
  if (!res.ok || !body) {
    // `status` tells the caller the server answered, so a retry needs a new key.
    throw Object.assign(new Error(body?.error?.message ?? `Scan failed (${res.status})`), { status: res.status });
  }
  return body;
}

/** A video FILE shared from another app → a recipe import. The raw bytes are
 *  the body: Expo's fetch cannot send React Native's `{ uri }` form parts. */
export async function importSharedVideo(
  videoUri: string,
  mimeType: string,
  idempotencyKey: string,
): Promise<{ importId: string; status: string }> {
  const token = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
  const bearer = token ? await token.getToken() : null;
  const { File } = await import('expo-file-system');
  const bytes = await new File(videoUri).bytes();
  const res = await fetch(`${token?.baseUrl ?? ''}/imports/video`, {
    method: 'POST',
    headers: {
      'Content-Type': mimeType,
      'Idempotency-Key': idempotencyKey,
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: bytes as unknown as BodyInit,
  });
  const body = (await res.json().catch(() => null)) as
    | { importId: string; status: string; error?: { code?: string; message?: string } }
    | null;
  if (!res.ok || !body) {
    throw Object.assign(new Error(body?.error?.message ?? `Upload failed (${res.status})`), {
      isEntitlement: res.status === 402,
    });
  }
  return body;
}

/** FR-1.5 per-step media: upload a step photo → URL for steps[].mediaUrl. */
export async function uploadStepMedia(photoUri: string): Promise<{ url: string; key: string }> {
  const token = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
  const bearer = token ? await token.getToken() : null;
  const form = new FormData();
  form.append('media', { uri: photoUri, name: 'step.jpg', type: 'image/jpeg' } as unknown as Blob);
  const res = await fetch(`${token?.baseUrl ?? ''}/recipes/media`, {
    method: 'POST',
    headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: form,
  });
  if (!res.ok) throw new Error(`Photo upload failed (${res.status})`);
  return (await res.json()) as { url: string; key: string };
}

/** FR-8.3 quick-add from a recipe: files the recipe's ingredients into pantry
 *  drafts client-side (each POST /pantry/items is metered by the plan cap). */
export function listRecipeIngredients(recipeId: string) {
  return api.get<RecipeDetail>(`/recipes/${recipeId}`).then((r) =>
    r.ingredients.map((i) => ({ name: i.name, quantity: i.quantity ?? null, unit: i.unit ?? null })),
  );
}

/** Consume via POST /pantry/consume (audited pantry_transactions, FR-8.5). */
/** FR-8.4 — consume stock. POST /pantry/consume requires an Idempotency-Key
 *  (idempotency() middleware); without it the server rejects with 400. */
export function consumePantry(id: string, value: number, unit = 'g') {
  return api.post<{ data: PantryItem[] }>(
    '/pantry/consume',
    { items: [{ pantryItemId: id, quantity: { value, unit } }] },
    newIdempotencyKey(),
  );
}

/** FR-8.1/8.4 — remove an item from stock entirely (soft delete). */
export function deletePantryItem(id: string) {
  return api.del<void>(`/pantry/items/${id}`);
}

// ── calendar ──
export interface CalendarEntry {
  id: string;
  recipeId: string;
  title: string | null;
  coverUrl: string | null;
  date: string;
  slot: string;
  /** Time frame as minutes from midnight; null = the slot's default mealtime. */
  startMinute?: number | null;
  endMinute?: number | null;
  servings: number;
  notes?: string;
  inventoryFlags: Array<{ kind: string; ingredientName: string; have?: { value: number; unit: string }; need?: { value: number; unit: string }; expiryDate?: string }>;
  cookedAt: string | null;
  createdBy: string | null;
  /**
   * Present when this entry is an occurrence of a recurring series. The server
   * mints ids as `${seriesId}~${occurrenceDate}` so occurrences are
   * distinguishable, and the move route splits that back apart.
   */
  recurrenceRule?: string | null;
  /** Source occurrence date, recovered from the composite id. */
  occurrenceDate?: string | null;
}

export function listCalendar(from: string, to: string) {
  return api.get<{ data: CalendarEntry[] }>(`/calendar?from=${from}&to=${to}`);
}

/** FR-5.1: book a recipe onto a meal slot (mobile booking path). */
/**
 * FR-5.1 — book a meal. `recurrence.rule` is the compact RRULE subset the API
 * accepts (FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=1;COUNT=n). The server had a
 * parser, a materialiser and a recurring-range read path from the start — the
 * client simply never sent the field, so every booked meal was one-off.
 */
export function bookMeal(input: {
  recipeId: string;
  date: string;
  slot: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  servings?: number;
  notes?: string;
  startMinute?: number;
  endMinute?: number;
  recurrence?: { rule: string };
  /** The instants to remind at; leaving it out keeps the server's defaults. */
  remindAt?: string[];
}) {
  return api.post<{ id: string }>('/calendar/entries', input, `cal-${input.recipeId}-${input.date}-${input.slot}-${input.startMinute ?? ''}`);
}

/** FR-5.1 — build a compact RRULE from UI choices. */
export function buildRrule(input: {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  byDay?: Array<'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'>;
  interval?: number;
  count?: number;
  /** Last day of the series (YYYY-MM-DD), inclusive. */
  until?: string;
}): string {
  const seg = [`FREQ=${input.freq}`];
  if (input.interval && input.interval > 1) seg.push(`INTERVAL=${input.interval}`);
  if (input.byDay?.length) seg.push(`BYDAY=${input.byDay.join(',')}`);
  if (input.count) seg.push(`COUNT=${input.count}`);
  if (input.until) seg.push(`UNTIL=${input.until}`);
  return seg.join(';');
}

/** FR-5.1 — per-occurrence exception on a recurring series (skip/move/modify).
 *  Wire contract is `{ occurrenceDate, kind, movedToDate, movedToSlot,
 *  servingsOverride }` (calendarExceptionSchema). The previous payload used
 *  `{ date, action, moveToDate }`, which every request rejected at validation —
 *  so skipping a single occurrence of a series never worked. */
export function addCalendarException(
  entryId: string,
  input: {
    occurrenceDate: string;
    kind: 'skipped' | 'moved' | 'modified';
    movedToDate?: string;
    movedToSlot?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
    servingsOverride?: number;
  },
) {
  return api.post<{ ok: boolean }>(`/calendar/entries/${entryId}/exceptions`, input);
}

/** FR-5.1 — delete a planned entry (soft delete server-side). */
export function deleteCalendarEntry(id: string) {
  return api.del<void>(`/calendar/entries/${id}`);
}

/** FR-5.1 — per-slot notes on a planned entry (calendarEntryPatchSchema). */
export function updateCalendarEntryNotes(id: string, notes: string) {
  return api.patch<CalendarEntry>(`/calendar/entries/${id}`, { notes });
}

/** FR-5.4: mark a planned meal cooked → server decrements pantry + ledger.
 *  Uses POST /entries/:id/cooked (PATCH ignores the cooked field). */
export function markEntryCooked(id: string) {
  return api.post<{ cooked: boolean; decremented: number }>(`/calendar/entries/${id}/cooked`, {}, `cooked-${id}`);
}

/** FR-5.1 move path: re-home a planned entry onto a new date+slot via
 *  PATCH /calendar/entries/:id/move (moveCalendarEntrySchema). */
export type MoveScope = 'this' | 'following' | 'all';
export function moveCalendarEntry(
  id: string,
  input: {
    date: string;
    slot: 'breakfast' | 'lunch' | 'dinner' | 'snack';
    scope?: MoveScope;
    occurrenceDate?: string;
  },
) {
  return api.patch<CalendarEntry>(`/calendar/entries/${id}/move`, input);
}

// ── workspaces ──
export interface WorkspaceBrief {
  id: string;
  name: string;
  type: string;
  plan: string;
  seats: number;
  role: string;
}

export function listWorkspaces() {
  return api.get<{ data: WorkspaceBrief[] }>('/workspaces');
}

/** type must be one of home|cloud_kitchen|hotel|restaurant (API enum). */
export function createWorkspace(input: { name: string; type: 'home' | 'cloud_kitchen' | 'hotel' | 'restaurant' }) {
  return api.post<{ id: string; name: string; type: string; plan: string; seats: number; role: string }>('/workspaces', input, newIdempotencyKey());
}

/** FR-7.4 join-request discovery: search workspaces by name (no member/content leak). */
export function searchWorkspaces(name: string) {
  return api.get<{ data: Array<{ id: string; name: string; type: string; memberCount: number; joinPolicy: string }> }>(
    `/workspaces/search?name=${encodeURIComponent(name)}`,
  );
}

/** FR-7.4 send a join request to a workspace. */
export function requestJoinWorkspace(id: string, message?: string) {
  return api.post<{ requestId: string }>(`/workspaces/${id}/join-requests`, message ? { message } : {}, newIdempotencyKey());
}

/** FR-7.6 delete a workspace (Owner + typed name confirmation, 7-day soft-delete). */
export function deleteWorkspace(id: string, confirmName: string) {
  return api.requestRaw(`/workspaces/${id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmName }),
  }).then(async (res) => {
    if (!res.ok) {
      const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new Error(j?.error?.message ?? `Delete failed (${res.status})`);
    }
    return (await res.json()) as { purgeAt: string };
  });
}

// ── inbox ──
export interface InboxItem {
  id: string;
  kind: string;
  title: string | null;
  body: string | null;
  payload: unknown;
  readAt: string | null;
  createdAt: string;
}

export function listInbox(options: { unread?: boolean; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (options.unread) params.set('unread', 'true');
  if (options.limit) params.set('limit', String(options.limit));
  const q = params.toString();
  return api.get<{ data: InboxItem[]; page: { nextCursor: string | null; hasMore: boolean } }>(`/inbox${q ? `?${q}` : ''}`);
}

export function markInboxRead(id: string) {
  return api.post<{ ok: true }>(`/inbox/${id}/read`, {});
}

// Workspace invite resolution — the API exposes accept/decline, not /respond.
export function respondWorkspaceInvite(inviteId: string, action: 'accept' | 'decline') {
  return api.post<{ workspaceId?: string }>(`/workspaces/invites/${inviteId}/${action}`, {}, `inv-${inviteId}-${action}`);
}

export function respondJoinRequest(requestId: string, action: 'accept' | 'decline') {
  return api.post<{ ok?: boolean }>(`/workspaces/join-requests/${requestId}/${action}`, {}, `jr-${requestId}-${action}`);
}

// ── memory ──
export interface MemoryItem {
  id: string;
  tombstone?: boolean;
  category: string;
  text: string | null;
  recipeId: string | null;
  cookedAt: string;
  source: string | null;
  /** Explicit pin (POST /memories/:id/pin). Pins never widen plan retention —
   *  they only override automatic exclusions. Absent (older servers) → unpinned. */
  pinned?: boolean;
}

export function listMemories(category?: string) {
  return api.get<{ data: MemoryItem[] }>(`/memories${category ? `?category=${category}` : ''}`);
}

/** FR-11.2 partial-clue recall: "that paneer thing from two years ago…" →
 *  candidates with name + timestamp, ranked semantic + lexical + recency. */
export function recallMemories(query: string, limit = 5) {
  return api.post<{
    candidates: Array<{
      memoryId: string;
      recipeId: string | null;
      title: string | null;
      cookedAt: string;
      snippet: string;
      score: number;
      /** FR-11.3 "why I suggested this" — per-signal match breakdown. */
      matchedOn?: { semantic: number; recency: number; frequency: number; ingredientOverlap: number };
      matchedIngredients?: string[];
    }>;
  }>('/memories/recall', { query, limit });
}

export function deleteMemory(id: string) {
  return api.del<{ ok: true }>(`/memories/${id}`);
}

/** Explicit pin toggle (CONTEXT §Memory): POST /memories/:id/pin flips
 *  structured.pinned and returns the new state. Fail-closed: a 404 means a
 *  foreign/gone memory — the caller keeps existing UI state. */
export function pinMemory(id: string) {
  return api.post<{ id: string; pinned: boolean }>(`/memories/${id}/pin`, {});
}

/** Edit a memory's text and/or category via PATCH /memories/:id. Only the
 *  supplied fields are sent; the server ignores anything else. */
export function updateMemory(id: string, patch: { text?: string; category?: string }) {
  return api.patch<MemoryItem>(`/memories/${id}`, patch);
}

// ── ai chats ──
export interface ChatBrief {
  id: string;
  title: string;
  lastMessageAt: string;
  messageCount: number;
}

export function listChats() {
  return api.get<{ data: ChatBrief[]; page: { nextCursor: string | null; hasMore: boolean } }>('/ai/chats');
}

// ── ai proposals (FR-2.3/2.4: accept/decline + discarded-proposal recovery) ──
export interface ProposalBrief {
  id: string;
  chatId: string;
  chatTitle: string | null;
  status: string;
  title: string | null;
  createdAt: string;
}

export function listProposals(status: 'proposed' | 'discarded' | 'accepted' = 'discarded') {
  return api.get<{ data: ProposalBrief[] }>(`/ai/proposals?status=${status}`);
}

/** FR-2.3: file an AI-proposed recipe into the library (import caps apply). */
export function acceptProposal(id: string) {
  return api.post<{ recipeId: string }>(`/ai/proposals/${id}/accept`, {}, `prop-accept-${id}`);
}

export function declineProposal(id: string) {
  return api.post(`/ai/proposals/${id}/decline`, {}, `prop-decline-${id}`);
}

// ── agents ──
export interface AgentBrief {
  type: string;
  name: string;
  description: string;
  available: boolean;
  requiresPlan?: string;
  runsRemaining: number | null;
  hardCap: number | null;
  resetAt: string | null;
}

export function listAgents() {
  return api.get<{ data: AgentBrief[] }>('/agents');
}

/** NF8 (new_features.md): start an agent run (202) and poll its result. */
export function startAgentRun(type: string, input: Record<string, unknown>) {
  return api.post<{ runId: string; status: string }>(`/agents/${type}/runs`, { input }, newIdempotencyKey());
}
export interface AgentRunDetail {
  id: string;
  type: string;
  status: string;
  output: Record<string, unknown> | null;
  toolCalls: Array<{ tool: string; detail: string; at: string }>;
  awaitingConfirm?: boolean;
}
export function fetchAgentRun(runId: string) {
  return api.get<AgentRunDetail>(`/agents/runs/${runId}`);
}
/** FR-4.1 — approve/deny a run paused at `awaiting_confirm` (e.g. cart checkout). */
export function confirmAgentRun(runId: string, approve: boolean) {
  return api.post<{ ok: boolean; status: string }>(`/agents/runs/${runId}/confirm`, { approve });
}

// ── community ──
export interface ChannelBrief {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  visibility: string;
  memberCount: number;
  isMember: boolean;
  role: string | null;
  kind?: 'channel' | 'group' | 'dm';
  /** Community this channel belongs to; null for a standalone channel. */
  communityId?: string | null;
  /** "Anyone can message": false = announcement-only channel. */
  membersCanPost?: boolean;
}

/**
 * Channel directory (GET /channels).
 *
 * `search` is sent as `?q=` and matched **server-side**, case-insensitively,
 * over channel name + description. The API trims the term, ignores an
 * empty/whitespace-only value (so the listing is unchanged), and clamps it to
 * 80 characters. Visibility is decided by the API (public channels, your own,
 * and ones you belong to) — a keyword can never reach another cook's private
 * channel.
 */
export function listChannels(search?: string, mineOnly = false) {
  const q = new URLSearchParams();
  if (search) q.set('q', search);
  if (mineOnly) q.set('mine', 'true');
  return api.get<{ data: ChannelBrief[] }>(`/channels?${q}`);
}

 export function createChannel(input: { name: string; description?: string; visibility: string; coverUrl?: string; membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean }) {
  return api.post<{ id: string; name: string; description: string | null; coverUrl: string | null; visibility: string; inviteLink?: string }>('/channels', input, newIdempotencyKey());
}

export function joinChannel(id: string) {
  return api.post<{ ok?: true; status?: 'pending' }>(`/channels/${id}/join`, {});
}

// ── Community spaces (Discord/Slack-shaped) ───────────────────────────────
// Communities group channels; groups are private multi-person conversations;
// DMs are 1:1 conversations. All three use the same channel feed on the server,
// so these endpoints return the same brief shape as the channel directory.

export interface CommunityBrief {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  visibility: string;
  isMember: boolean;
  role: string | null;
  memberCount?: number;
  channels: number;
  /** Role settings (owner/manager view of the space). */
  membersCanAdd?: boolean;
  membersCanRemove?: boolean;
  readOnlyMembers?: boolean;
}

export interface SpaceChannelBrief extends ChannelBrief {
  kind: 'channel' | 'group' | 'dm';
  communityId: string | null;
  /** The other cook in a 1:1 DM (used to pick group members). */
  peerId?: string | null;
  /** "Anyone can message": false = announcement-only channel. */
  membersCanPost?: boolean;
}

export function listCommunities(search?: string) {
  const q = search ? `?q=${encodeURIComponent(search)}` : '';
  return api.get<{ data: CommunityBrief[] }>(`/communities${q}`);
}

export function createCommunity(input: { name: string; description?: string; visibility: 'public' | 'private'; membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean }) {
  return api.post<{ id: string; name: string; description: string | null; visibility: string }>('/communities', input, newIdempotencyKey());
}

export function joinCommunity(id: string) {
  return api.post<{ ok: true }>(`/communities/${id}/join`, {});
}

export interface CommunityMember {
  userId: string;
  role: string;
  displayName: string;
  avatarUrl: string | null;
}

/** The roster of one community, plus whether the caller may add people. */
export function listCommunityMembers(id: string) {
  return api.get<{ data: CommunityMember[]; canManage: boolean }>(`/communities/${id}/members`);
}

/** Invite a cook into a community by role (owners/managers only). This is the
 *  only way into a PRIVATE community. */
export function addCommunityMember(id: string, userId: string, role: 'member' | 'moderator' | 'owner' = 'member') {
  return api.post<{ ok: true; userId: string; role: string }>(`/communities/${id}/members`, { userId, role }, newIdempotencyKey());
}

export function leaveCommunity(id: string) {
  return api.post<{ ok: true }>(`/communities/${id}/leave`, {});
}

/** One message (with its channelId), for opening a thread from outside the feed. */
export function getPost<T = unknown>(postId: string) {
  return api.get<T & { channelId: string }>(`/posts/${postId}`);
}

/** One shared file as the server knows it: names and types stay encrypted. */
export interface SharedMedia {
  id: string;
  postId: string;
  parentId: string | null;
  channelId: string;
  senderId: string;
  mimeCiphertext: string;
  nameCiphertext: string;
  fileKeySealed: string;
  byteSize: number;
  createdAt: string;
}

/** Files shared in my conversations, newest first; `before` pages older. */
export function listSharedMedia(filter: { channelId?: string; communityId?: string; before?: string } = {}) {
  const query = Object.entries(filter).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  return api.get<{ data: SharedMedia[]; page: { nextCursor: string | null } }>(`/media${query ? `?${query}` : ''}`);
}

export function listCommunityChannels(id: string) {
  return api.get<{ data: SpaceChannelBrief[] }>(`/communities/${id}/channels`);
}

export function createCommunityChannel(communityId: string, input: { name: string; description?: string; visibility: string; membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean }) {
  return api.post<SpaceChannelBrief & { inviteLink?: string }>(`/communities/${communityId}/channels`, input, newIdempotencyKey());
}

export function listDirectConversations(kind?: 'dm' | 'group') {
  return api.get<{ data: SpaceChannelBrief[] }>(`/channels/direct${kind ? `?kind=${kind}` : ''}`);
}

export function createGroup(input: { name: string; memberIds?: string[] }) {
  return api.post<SpaceChannelBrief>('/channels/group', input, newIdempotencyKey());
}

export function openDirectMessage(userId: string) {
  return api.post<SpaceChannelBrief>('/channels/dm', { userId });
}

export function searchCooks(query: string) {
  return api.get<{ data: Array<{ id: string; username: string | null; displayName: string; avatarUrl: string | null }> }>(
    `/users/search?q=${encodeURIComponent(query)}`,
  );
}

// ── Community safety (FR-12.4) ───────────────────────────────────────────
// The moderation backend (report queue, user blocks, pin/remove/ban, NSFW
// auto-screen) has been complete for a while, but the client exposed none of
// it, so a user could neither report abuse nor block an author. These are the
// missing client halves.

export type ReportTargetType = 'post' | 'comment' | 'channel' | 'user';
/** Must stay in lockstep with `reportSchema` and ReportDialog's REASONS. */
export type ReportReason = 'spam' | 'nsfw' | 'harassment' | 'ip' | 'other';

export function reportContent(input: {
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  details?: string;
}) {
  return api.post<{ reportId: string }>('/reports', input, newIdempotencyKey());
}

export function blockUser(userId: string) {
  return api.post<{ blocked: boolean }>(`/users/${userId}/block`, {}, `block-${userId}`);
}

export function unblockUser(userId: string) {
  return api.del<{ blocked: boolean }>(`/users/${userId}/block`);
}

/** Moderator action on a post (remove / restore). Moderator role required. */
export function moderatePost(postId: string, action: 'remove' | 'restore') {
  // DELETE with a body — `api.del` takes no body, so this goes through
  // `request` directly.
  return api.request<{ ok: boolean }>(`/posts/${postId}/moderate`, {
    method: 'DELETE',
    body: JSON.stringify({ action }),
  });
}

/** FR-12.4 — pin/unpin a post. The endpoint TOGGLES server-side and takes no
 *  body, so `pinned` is advisory only (kept for call-site readability). */
export function pinPost(postId: string) {
  return api.post<{ id: string; pinned: boolean }>(`/posts/${postId}/pin`, {});
}

// ── partner ──

/** FR-3.14 capture cadence (changes.md §3–§6). */
export type FrameMode = 'continuous' | 'ondemand' | 'phase_auto';
export type PartnerPhase = 'waiting' | 'active' | 'qa';

export interface PartnerSession {
  id: string;
  state: string;
  /** GET /partner/sessions/:id returns `status`; POST returns `state`. */
  status?: string;
  recipeId: string;
  servings: number | null;
  language: string;
  /** Camera enabled for this session (FR-3.1/FR-3.11). */
  camera?: boolean | null;
  startedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  /** Quota units consumed this session (real minutes × the mode's burn rate). */
  minutesConsumed: string;
  /** GET /partner/sessions/:id returns `minutesUsed` (same value). */
  minutesUsed?: number;
  /** -1 = unlimited* fair-use (enterprise). */
  minutesRemaining?: number;
  /** Capture cadence for this session (changes.md §3). */
  frameMode?: FrameMode;
  /** Current `phase_auto` phase, when the router has applied one (§10). */
  phase?: PartnerPhase | null;
  /** Quota burn rate for the current mode (1.6 / 1.0 / 0.7). */
  quotaBurnRate?: number;
  /** REAL minutes the remaining quota buys in the current mode (HUD). */
  estimatedRealMinutesRemaining?: number;
  summary?: unknown;
  /** Present while the session is live — join the room for realtime audio +
   * uneats.control subtitles/task ticks (docs/06 §3.2). */
  livekit?: { url: string; roomName: string; participantToken: string } | null;
  gemini?: { model?: string; configured?: boolean } | null;
  tasks?: Array<{ id: string; position?: number; taskOrder?: number; label: string; status: string; kind?: string }>;
  timers?: SessionTimer[];
}

export function startPartnerSession(input: {
  recipeId: string;
  servings?: number;
  language: string;
  camera: boolean;
  voice?: string;
  dietaryTweaks?: string;
  frameMode?: FrameMode;
  /** docs/10 §2.9 — vault recipes compile the session task list from the
   *  client's on-device decryption; the server never reads sealed content. */
  clientRecipe?: {
    title?: string;
    servings?: number;
    ingredients: Array<{ name: string; quantity?: number; unit?: string; group?: string; ingredientId?: string }>;
    steps: Array<{ position: number; text: string; timerMinutes?: number }>;
  };
}) {
  return api.post<PartnerSession>('/partner/sessions', input, newIdempotencyKey());
}

export function fetchPartnerSession(id: string) {
  return api.get<PartnerSession>(`/partner/sessions/${id}`);
}

/** Full durable task rows for the session (NF1 video sync needs stepRef). */
export function fetchPartnerSessionTasks(id: string) {
  return api.get<{ data: Array<{ id: string; taskOrder: number; kind: string; label: string; status: string; stepRef: number | null }> }>(`/partner/sessions/${id}/tasks`);
}

/** PATCH frame-mode — an IN-STREAM parameter update. The caller must NOT tear
 *  down the LiveKit room; reconnecting burns the socket cap and forces a
 *  resume-token round-trip (changes.md §3). Server debounces at 5s. */
export interface FrameModePatchResult {
  applied: boolean;
  debounced: boolean;
  retryAfterMs?: number;
  frameMode: FrameMode;
  from?: FrameMode;
  quotaBurnRate?: number;
  estimatedRealMinutesRemaining?: number;
}
export function patchSessionFrameMode(id: string, frameMode: FrameMode) {
  return api.patch<FrameModePatchResult>(`/partner/sessions/${id}/frame-mode`, { frameMode });
}

/** `phase_auto` routing tick — the capture loop asks the server which phase
 *  is in force before it captures (changes.md §10). */
export interface PhaseTickResult {
  phase: PartnerPhase;
  changed: boolean;
  debouncing: boolean;
  routed: boolean;
  /** ms between frames, or null for no automatic frames (qa / ondemand). */
  frameIntervalMs: number | null;
  frameMode: FrameMode;
}
export function tickPartnerPhase(id: string) {
  return api.post<PhaseTickResult>(`/partner/sessions/${id}/phase`, {}, newIdempotencyKey());
}

/** FR-3.11 summary card — composed server-side from durable state on end. */
export interface PartnerSummaryCard {
  cookedTitle: string | null;
  duration: number;
  tasksCompleted: number;
  tasksTotal: number;
  substitutions: Array<{ fromIngredient: string; toIngredient: string } | null>;
  rating: number | null;
  notes: string | null;
}

export function endPartnerSession(id: string, reason: 'user' | 'auto' | 'error') {
  return api.post<PartnerSession & {
    minutesUsed: number;
    minutesRemaining: number;
    summary: PartnerSummaryCard;
    disclaimer: string;
    pantryDecrementProposal?: { items: Array<{ name: string; quantity: number | null; unit: string | null }> };
  }>(`/partner/sessions/${id}/end`, { reason });
}

/** FR-11.4 — "forget everything": hard-delete memory rows (and their
 *  embeddings) for the caller. Omit `categories` to wipe all of them.
 *  Router is mounted at `/memories` (apps/api/src/index.ts) — the handler
 *  path is `/wipe`, so the full path is `/memories/wipe`. */
export function wipeMemories(categories?: string[]) {
  return api.post<{ deleted: number }>('/memories/wipe', {
    confirm: true,
    ...(categories?.length ? { categories } : {}),
  });
}

/** FR-1.6 — the structured draft the API returns from
 *  `POST /recipes/from-voice?structure=true`. Editable before it is filed. */
export interface VoiceDraft {
  isRecipe?: boolean;
  title: string;
  summary?: string | null;
  servings?: number | null;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  cuisine?: string | null;
  ingredients: Array<{ name: string; quantity?: number | null; unit?: string | null; ingredientId?: string | null }>;
  steps: Array<{ position?: number; text: string }>;
}

/** Save a reviewed voice-note draft as a real recipe. */
export function saveDraftRecipe(draft: VoiceDraft, voiceNoteId?: string) {
  return api.post<{ id: string; title: string }>(
    '/recipes',
    {
      title: draft.title.trim() || 'Untitled recipe',
      description: draft.summary ?? '',
      servings: draft.servings ?? undefined,
      prepMinutes: draft.prepMinutes ?? undefined,
      cookMinutes: draft.cookMinutes ?? undefined,
      cuisine: draft.cuisine ?? undefined,
      ingredients: draft.ingredients
        .filter((i) => i.name.trim())
        .map((i) => ({ name: i.name.trim(), quantity: i.quantity ?? undefined, unit: i.unit ?? undefined })),
      steps: draft.steps
        .filter((st) => st.text.trim())
        .map((st, idx) => ({ position: idx + 1, text: st.text.trim() })),
      source: { type: 'voice' },
      ...(voiceNoteId ? { voiceNoteId } : {}),
    },
    newIdempotencyKey(),
  );
}

/** FR-3.11 — persist the post-hoc rating of a finished session. */
export function rateSession(id: string, rating: number, notes?: string) {
  return api.patch<{ ok: boolean; rating: number }>(`/partner/sessions/${id}/rating`, {
    rating,
    ...(notes ? { notes } : {}),
  });
}

/** FR-3.10: persist a rotated Gemini resumption handle for cross-restart resume. */
export function saveResumeToken(id: string, token: string) {
  return api.patch<{ ok: boolean }>(`/partner/sessions/${id}/resume-token`, { token });
}

/** FR-5.4 one-tap pantry confirm after a cook (idempotent server-side). */
export function applyPantryDecrement(id: string) {
  return api.post<{ applied: boolean; already: boolean; decremented: number }>(
    `/partner/sessions/${id}/apply-pantry-decrement`,
    {},
    `pantry-dec-${id}`,
  );
}

export function fetchSessionTasks(id: string) {
  // API rows carry `label` (session_tasks.label), not `text`.
  return api.get<{ data: Array<{ id: string; taskOrder: number; label: string; status: string; kind?: string }> }>(`/partner/sessions/${id}/tasks`);
}

/** Minute heartbeat — metered consumption (PRD §9.3). `minutes` is REAL
 *  elapsed time; the server converts to quota units at the mode's burn rate
 *  (changes.md §6), so `minutesRemaining` is a quota balance. */
export function heartbeatPartnerSession(id: string, minutes: number) {
  return api.post<{
    minutesUsed: number;
    minutesRemaining: number;
    quotaBurnRate: number;
    realMinutesUsed: number;
    lowMinutesWarning: boolean;
    exhausted: boolean;
  }>(`/partner/sessions/${id}/heartbeat`, { type: 'heartbeat', payload: { minutes } });
}

export interface MinutesBalance {
  plan: string;
  /** Per-seat included minutes (Team: 100). */
  includedMinutes: number;
  usedMinutes: number;
  addonMinutes: number;
  remainingMinutes: number;
  /** Included + addons, after pooling. -1 = unlimited*. */
  totalMinutes: number;
  pooled: boolean;
  seats: number;
  /** REAL minutes each capture mode buys with the remaining quota (§5 sheet). */
  projections: { continuous: number; phase_auto: number; ondemand: number };
  resetsAt: string | null;
  workspaceId: string | null;
}

export function fetchMinutesBalance() {
  return api.get<MinutesBalance>('/partner/minutes-balance');
}

// ── partner timers / conversation / replan / vision (FR-3.4/3.5/3.8) ──

export interface SessionTimer {
  id: string;
  label: string;
  endsAt: string | null;
  status: string;
}

/** Set a named timer — server persists; the sweep fires it (FR-3.8). */
export function setSessionTimer(id: string, label: string, durationSec: number) {
  return api.post<SessionTimer>(`/partner/sessions/${id}/timers`, { label, durationSec }, newIdempotencyKey());
}

export function cancelSessionTimer(id: string, timerId: string) {
  return api.patch<SessionTimer>(`/partner/sessions/${id}/timers/${timerId}`, { state: 'cancelled' });
}

/** Type-instead-of-speak degraded conversation (FR-3.2). */
export function sendSessionMessage(id: string, text: string) {
  return api.post<{ reply: string }>(`/partner/sessions/${id}/messages`, { text });
}

/** FR-3.5 substitution replanning of pending tasks (allergen-aware: may return requiresConfirm). */
export function replanSession(
  id: string,
  substitution: { fromIngredient: string; toIngredient: string; quantityRatio?: number; technique?: string; allergens?: string[]; note?: string; confirmed?: boolean },
) {
  return api.post<{
    announcement: string;
    rewritten?: number;
    rewrittenTaskOrders?: number[];
    insertedPrep?: string[];
    invalidatedTimerOrders?: number[];
    cancelledTimers?: number;
    requiresConfirm?: boolean;
    allergens?: string[];
    tasks: Array<{ id: string; taskOrder: number; label: string; status: string }>;
  }>(
    `/partner/sessions/${id}/replan`,
    substitution,
    newIdempotencyKey(),
  );
}

/** FR-3.6 own-recipe next-step intelligence (AI Pro+/Team; ask-first when unsure). */
export function requestNextStep(id: string, input?: { userNote?: string; confirmed?: boolean }) {
  return api.post<{ guess: string; confidence: number; reasoning?: string; askFirst: boolean; insertedTaskOrder: number | null }>(
    `/partner/sessions/${id}/next-step`,
    input ?? {},
    newIdempotencyKey(),
  );
}

/** FR-3.4 client-driven vision path-check — frame processed, never stored. */
export async function checkSessionFrame(id: string, frameBase64: string): Promise<{ onPath: boolean; confidence: number; observation: string }> {
  const res = await api.requestRaw(`/partner/sessions/${id}/frame-check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ frameBase64 }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message ?? 'Frame check failed');
  return json as { onPath: boolean; confidence: number; observation: string };
}

/** FR-10.1 serving prediction. */
export function predictServings(recipeId: string) {
  return api.post<{ serves: number; basis: string }>(`/recipes/${recipeId}/predict-servings`, {}, newIdempotencyKey());
}

// ── cook-together chat (FR-6.2, B6.1) ──
// Matches apps/api/src/routes/sharing.ts: GET ?limit=&before= →
// {data: Message[], page}; POST → flat message (201). Live updates ride the
// 5s REST poll in the chat screens (same precedent as the partner session).

export interface CookTogetherMessage {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  kind: string;
  createdAt: string;
}

/** B6.1 — Cook-together chat (FR-6.2 v1). The server route accepts
 *  ?limit=&before=; this helper speaks that dialect and tolerates the
 *  {data, page} envelope. (An older draft used ?since=; the server moved
 *  to before-cursor pagination so we can support both old and new
 *  share-link guests without breaking either.) */
export function listCookTogetherMessages(sessionId: string, opts?: { limit?: number; before?: string }) {
  const q = new URLSearchParams();
  if (opts?.limit) q.set('limit', String(opts.limit));
  if (opts?.before) q.set('before', opts.before);
  const qs = q.toString();
  return api.get<{ data: CookTogetherMessage[]; page: { nextCursor: string | null; hasMore: boolean } }>(`/cook-together/${sessionId}/messages${qs ? `?${qs}` : ''}`);
}

/** Append a chat message (server stamps sender + createdAt). */
export function postCookTogetherMessage(id: string, body: string) {
  return api.post<CookTogetherMessage>(`/cook-together/${id}/messages`, { body }, newIdempotencyKey());
}

/** FR-6.2 shared live state: host's task list, timers and step position
 *  (v1 poll transport; Realtime subscribe is the documented upgrade path). */export interface CookTogetherState {
  state: string;
  currentPosition: number;
  tasks: Array<{ id: string; position: number; label: string; status: string }>;
  timers: Array<{ id: string; label: string; endsAt: string | null; status: string }>;
}

export function getCookTogetherState(id: string) {
  return api.get<CookTogetherState>(`/cook-together/${id}/state`);
}

/** FR-6.2 host a shared session from a live partner session → join code. */
export function startCookTogether(sessionId: string) {
  return api.post<{ id: string; sessionId: string; joinCode: string; realtimeChannel: string }>(
    '/cook-together',
    { sessionId },
    newIdempotencyKey(),
  );
}

/** FR-6.2 join a shared session with its id + join code. */
export function joinCookTogether(id: string, joinCode: string) {
  return api.post<{ realtimeChannel: string }>(`/cook-together/${id}/join`, { joinCode }, newIdempotencyKey());
}

/** FR-7.6 ownership transfer (ADR-0008 password re-auth). */
export function transferOwnership(workspaceId: string, userId: string, password: string) {
  return api.post<{ ok: boolean; newOwnerId: string }>(`/workspaces/${workspaceId}/members/${userId}/transfer-owner`, { password });
}

/** FR-7.2 — change a member's role (Owner/Admin only, members.manage). */
export function changeMemberRole(workspaceId: string, userId: string, role: string) {
  return api.patch<{ ok: boolean }>(`/workspaces/${workspaceId}/members/${userId}/role`, { role });
}

/** FR-7.6 — remove a member, or leave the workspace yourself (userId === you). */
export function removeMember(workspaceId: string, userId: string) {
  return api.del<void>(`/workspaces/${workspaceId}/members/${userId}`);
}

/** FR-7.6 — explicit workspace vault-key rotation (Owner only). */
export function rotateWorkspaceKey(workspaceId: string) {
  return api.post<{ ok: boolean; vaultKeyEpoch: number }>(`/workspaces/${workspaceId}/rotate-key`, {});
}

// ── billing purchase rail (Razorpay order → payment page) ──

export interface RazorpayOrder {
  orderId: string;
  amountMinor: number;
  currency: string;
  keyId: string;
  paymentUrl: string;
}

export function createRazorpayOrder(planTier: 'pro' | 'ai_pro_plus' | 'team', term: 'monthly' | 'yearly') {
  // The API returns order details; checkout completes on Razorpay's hosted
  // page (payment.captured webhook then grants the subscription).
  return api.post<RazorpayOrder>('/billing/razorpay/order', { planTier, term }, newIdempotencyKey());
}

/** Recurring plan checkout (UPI AutoPay / card e-mandate): creates a Razorpay
 *  subscription whose activated/charged webhooks grant and auto-renew the
 *  tier, instead of a one-time order that silently lapses at period end. */
export interface RazorpaySubscription {
  subscriptionId: string;
  status: string;
  amountMinor: number;
  currency: string;
  keyId: string;
  paymentUrl: string;
  /** False when the debit exceeds UPI AutoPay's ₹15,000 per-debit limit
   *  (team yearly) — the hosted page must authorise a card/e-mandate. */
  upiAutopayEligible: boolean;
  /** Days free before the first charge; 0 when there is no trial. */
  trialDays?: number;
}

export function createRazorpaySubscription(
  planTier: 'pro' | 'ai_pro_plus' | 'team',
  term: 'weekly' | 'monthly' | 'yearly',
  offer?: 'closing',
) {
  return api.post<RazorpaySubscription>('/billing/razorpay/subscription', { planTier, term, offer }, newIdempotencyKey());
}

/** One-time lifetime purchase: the hosted page to pay on. */
export function createRazorpayLifetime() {
  return api.post<{ paymentUrl: string }>('/billing/razorpay/lifetime', { planTier: 'pro' }, newIdempotencyKey());
}

/** What this account may still be offered. Null fields mean "not eligible". */
export interface BillingOffers {
  lifetimeOwned: boolean;
  trial: { days: number; term: 'yearly'; tiers: string[] } | null;
  closingOffer: {
    planTier: 'pro';
    term: 'yearly';
    percentOff: number;
    firstYearInr: number;
    regularInr: number;
  } | null;
}

export function fetchBillingOffers() {
  return api.get<BillingOffers>('/billing/offers');
}

export interface SubscriptionView {
  id: string;
  planTier: string;
  rail: string;
  status: string;
  term: 'weekly' | 'monthly' | 'yearly' | 'lifetime';
  currentPeriodEnd: string | null;
  /** Null while a cancellation is pending (there is no next charge). */
  nextChargeAt: string | null;
  cancelAtPeriodEnd: boolean;
}

export function fetchSubscription() {
  return api.get<{ plan: string; subscription: SubscriptionView | null }>('/billing/subscription');
}

export interface CancelSubscriptionResult {
  cancelled: boolean;
  rail: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  /** Present for store-managed subscriptions (409) — open it to cancel there. */
  manageUrl?: string | null;
  message?: string;
}

/**
 * Razorpay cancels at cycle end server-side. Store-managed (RevenueCat) rails
 * answer 409 with a `manageUrl`, so bypass the generic error path here and let
 * the caller deep-link instead of surfacing a failure.
 */
export async function cancelSubscription(): Promise<CancelSubscriptionResult> {
  const res = await api.requestRaw('/billing/subscription/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const body = (await res.json()) as CancelSubscriptionResult & { error?: { message?: string } };
  if (!res.ok && res.status !== 409) {
    throw new Error(body.error?.message ?? body.message ?? `Request failed with status ${res.status}`);
  }
  return body;
}

// ── billing ──
export interface UsageCounter {
  key: string;
  used: number;
  limit: number;
  resetsAt: string | null;
}

export function fetchUsage() {
  return api.get<{ periodStart: string | null; counters: UsageCounter[] }>('/billing/usage');
}

/** POST /me/avatar — pick a photo, upload to R2, set the profile avatar.
 *  Falls back to the typed error path; the URL column also accepts manual
 *  entry via PATCH /me for deployments without media storage. */
export async function uploadAvatar(localUri: string): Promise<{ avatarUrl: string }> {
  const form = new FormData();
  // React Native's fetch accepts { uri, name, type } as a FormData part.
  form.append('media', { uri: localUri, name: 'avatar.jpg', type: 'image/jpeg' } as unknown as Blob);
  // requestRaw (not post) — post() JSON-stringifies, which would destroy the
  // multipart boundary. requestRaw leaves the Content-Type unset so fetch
  // generates it with the boundary.
  const res = await api.requestRaw('/me/avatar', { method: 'POST', body: form });
  const json = (await res.json()) as { avatarUrl?: string; error?: { message?: string } };
  if (!res.ok) throw new Error(json.error?.message ?? `Request failed with status ${res.status}`);
  return { avatarUrl: json.avatarUrl! };
}

/** A4: vault-key presence — onboarding gate. */
export function getMeKeys() {
  return api.get<{ hasPublicKey: boolean; boxPubkey: string | null; hasBackup: boolean; backupVersion: number | null }>('/me/keys');
}

/**
 * Typed mirror of the PRD §9 entitlement matrix, exactly as served by
 * `GET /billing/entitlements` (docs/06 §2.14). Field names MUST track
 * `buildEntitlements` in apps/api/src/services/billingService.ts.
 */
export interface EntitlementsView {
  plan: string;
  source: string;
  expiresAt?: string;
  entitlements: {
    socialImportsPerMonth: number;
    voiceNotesPerMonth: number;
    discoveryMsgsPerDay: number;
    partnerMinutesPerMonth: number;
    agentCaps: Record<string, number>;
    pantryItems: number;
    shareLinks: number;
    reminders: number;
    calendarWindowDays: number;
    memoryRetentionDays: number;
    chatRetentionDays: number;
    workspaces: number;
    seatsPerWorkspace: number;
    auditRetentionDays: number;
    visionMode: string;
    aiVoices: string[];
  };
}

export function fetchEntitlements() {
  return api.get<EntitlementsView>('/billing/entitlements');
}

export interface PlanView {
  id: string;
  monthlyInr: number;
  yearlyInr: number;
  /** Null where the tier is not sold that way. */
  weeklyInr?: number | null;
  lifetimeInr?: number | null;
  features: string[];
}

/**
 * Public pricing (PRD §8 mirror) — no auth required.
 * `GET /billing/plans` responds `{ data: PlanView[], addons }` (docs/06 §2.14);
 * normalize here so callers get a stable `plans` array.
 *
 * Every price field is coerced to a finite number. A plan object missing
 * `monthlyInr`/`yearlyInr` used to reach the paywall and render
 * "₹undefined/mo" for every tier, so the boundary guarantees the shape the
 * screens assume instead of trusting it.
 */
export async function listPlans() {
  const res = await api.get<{ data?: PlanView[]; plans?: PlanView[]; addons: Array<{ id: string; priceInr: number }> }>('/billing/plans');
  const price = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const plans = (res.data ?? res.plans ?? []).map((p) => ({
    ...p,
    monthlyInr: price(p.monthlyInr),
    yearlyInr: price(p.yearlyInr),
    weeklyInr: typeof p.weeklyInr === 'number' ? p.weeklyInr : null,
    lifetimeInr: typeof p.lifetimeInr === 'number' ? p.lifetimeInr : null,
    features: Array.isArray(p.features) ? p.features : [],
  }));
  return { plans, addons: res.addons ?? [] };
}

// ── Voice-note playback (FR-1.6) ──
export interface VoicePlayback {
  /** API-relative stream URL (`/v1/public/voice/:id/audio?token=…`). */
  url: string;
  expiresAt: string;
  transcript: string | null;
  locale: string | null;
  durationS: number | null;
  sttProvider: string | null;
}

export function requestVoicePlayback(noteId: string) {
  return api.request<VoicePlayback>(`/voice-notes/${noteId}/playback`, { method: 'POST' });
}

/** Absolute URL for an API-relative media path (expo-av needs a full origin). */
export function resolveApiUrl(relative: string): string {
  const base = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8790/v1';
  const origin = base.replace(/\/v1\/?$/, '');
  return relative.startsWith('http') ? relative : `${origin}${relative}`;
}

// ── Workspace settings (FR-7.1 settings.update) ──
export function updateWorkspace(id: string, patch: { name?: string; avatarUrl?: string | null; searchable?: boolean }) {
  return api.patch<{ id: string; name: string; avatarUrl: string | null; searchable: boolean }>(`/workspaces/${id}`, patch);
}
// ── §9.8 new_features.md (NF1–NF8, B1/B2) ──

// NF3 — savings receipt.
export interface SavingsSnapshot {
  periodStart: string;
  foodSavedMinor: number;
  wasteLostMinor: number;
  mealsCooked: number;
  orderingBaselineMinor: number;
  streakWeeks: number;
  netSavedMinor: number;
  vsOrderingSavedMinor: number;
  computedAt: string;
}
export function listSavings(months = 1) {
  return api.get<{ data: SavingsSnapshot[]; monthsUnlocked: number }>(`/savings?months=${months}`);
}
export function refreshSavings() {
  return api.post<{ periodStart: string; refreshed: boolean }>('/savings/refresh', {});
}
export async function savingsPdfUrl(): Promise<string> {
  const res = await api.requestRaw('/savings/pdf', { method: 'GET' });
  if (!res.ok) throw new Error(`savings pdf failed: ${res.status}`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// NF4 — Cooking IQ (insights ride /memories?category=technique_insight).
export interface TechniqueStat {
  recipeId: string;
  recipeTitle: string | null;
  timesCooked: number;
  avgSessionSeconds: number | null;
  substitutionCount: number;
  visionOnPathRate: number | null;
  avgRating: number | null;
  lastCookedAt: string | null;
  insightsAvailable: boolean;
}
export function listTechniqueStats() {
  return api.get<{ data: TechniqueStat[] }>('/cooking-iq');
}

// NF7 — health guardian profiles.
export interface DietaryProfile {
  id: string;
  memberName: string;
  kind: 'allergy' | 'condition' | 'preference';
  allergens: string[];
  conditions: string[];
  severity: 'fatal' | 'moderate' | 'mild' | null;
  note: string | null;
  active: boolean;
}
export function listDietaryProfiles() {
  return api.get<{ data: DietaryProfile[] }>('/dietary/profiles');
}
export function createDietaryProfile(p: Omit<DietaryProfile, 'id'>) {
  return api.post<DietaryProfile>('/dietary/profiles', p);
}
export function updateDietaryProfile(id: string, p: Partial<Omit<DietaryProfile, 'id'>>) {
  return api.patch<DietaryProfile>(`/dietary/profiles/${id}`, p);
}
export function deleteDietaryProfile(id: string) {
  return api.del<{ ok?: boolean }>(`/dietary/profiles/${id}`);
}
export function evaluateDietary(ingredients: string[]) {
  return api.post<{ conflicts: Array<{ profileId: string; memberName: string; kind: string; severity: string | null; matchedOn: string[] }> }>(
    '/dietary/evaluate',
    { ingredients },
  );
}

// NF5 — community substitution graph.
export interface Substitution {
  id: string;
  fromKey: string;
  toKey: string;
  ratioText: string | null;
  techniqueDelta: string | null;
  flavorNote: string | null;
  source: string;
  status: string;
  useCount: number;
  upvotes: number;
}
export function browseSubstitutions(from?: string) {
  return api.get<{ data: Substitution[] }>(`/substitutions${from ? `?from=${encodeURIComponent(from)}` : ''}`);
}
export function lookupSubstitution(from: string, to: string) {
  return api.get<{ hit: boolean; substitution: Substitution | null }>(
    `/substitutions/lookup?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
}
export function contributeSubstitution(p: { fromKey: string; toKey: string; ratioText?: string; techniqueDelta?: string; flavorNote?: string }) {
  return api.post<Substitution>('/substitutions', p);
}
export function voteSubstitution(id: string) {
  return api.post<{ id: string; upvotes: number }>(`/substitutions/${id}/vote`, {});
}

// NF2 — heirloom capture.
export interface HeirloomRecording {
  id: string;
  status: 'transcribing' | 'structuring' | 'ready' | 'failed';
  language: string;
  title: string | null;
  durationSec: number;
  transcript: string | null;
  draft: {
    title?: string;
    description?: string;
    servings?: number | null;
    ingredients?: Array<{ name: string; quantity: number | null; unit: string | null }>;
    steps?: Array<{ text: string; timerSeconds: number | null }>;
  } | null;
  recipeId: string | null;
  hasAudio: boolean;
  errorMessage: string | null;
  createdAt: string;
}
export function listHeirlooms() {
  return api.get<{ data: HeirloomRecording[] }>('/heirlooms');
}
export function fetchHeirloom(id: string) {
  return api.get<HeirloomRecording>(`/heirlooms/${id}`);
}
export function createHeirloom(p: { language: string; durationSec: number; title?: string }) {
  return api.post<{ id: string; status: string }>('/heirlooms', p);
}
export async function uploadHeirloomAudio(id: string, uri: string, mimeType = 'audio/webm') {
  // React Native's fetch accepts { uri, name, type } as a FormData part.
  const form = new FormData();
  form.append('audio', { uri, name: 'recording.webm', type: mimeType } as unknown as Blob);
  const res = await api.requestRaw(`/heirlooms/${id}/audio`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`heirloom upload failed: ${res.status}`);
  return (await res.json()) as { id: string; status: string; queued: boolean };
}
export function confirmHeirloom(id: string, p: { title: string; body: Record<string, unknown>; language: string; servings?: number; cuisine?: string }) {
  return api.post<{ recipeId: string }>(`/heirlooms/${id}/confirm`, p);
}
export function reprocessHeirloom(id: string) {
  return api.post<{ id: string; status: string }>(`/heirlooms/${id}/reprocess`, {});
}
export function deleteHeirloom(id: string) {
  return api.del<{ ok?: boolean }>(`/heirlooms/${id}`);
}

// NF6 — creator monetization.
export interface CreatorProduct {
  id: string;
  type: 'collection' | 'cookalong_ticket';
  title: string;
  description: string | null;
  priceMinor: number;
  collectionId: string | null;
  cookalongId: string | null;
  active: boolean;
  owned?: boolean;
}
export function applyAsCreator(p: { payoutHandleType: 'upi' | 'bank'; payoutHandle: string; bio?: string }) {
  return api.post<{ id: string; status: string }>('/creator/apply', p);
}
export function fetchCreatorMe() {
  return api.get<{ profile: { id: string; status: string; feeBps: number; bio: string | null } | null; products: CreatorProduct[]; earningsDueMinor: number }>('/creator/me');
}
export function listCreatorProducts(creatorUserId: string) {
  return api.get<{ data: CreatorProduct[] }>(`/creator/${creatorUserId}/products`);
}
export function createCreatorProduct(p: { type: 'collection' | 'cookalong_ticket'; title: string; description?: string; priceInr: number; collectionId?: string; cookalongId?: string }) {
  return api.post<CreatorProduct>('/creator/products', p);
}
export function purchaseCreatorProduct(productId: string) {
  return api.post<{ purchaseId: string; orderId: string; amountMinor: number; keyId: string | null }>(`/creator/products/${productId}/purchase`, {});
}
export function confirmCreatorPurchase(purchaseId: string, p: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) {
  return api.post<{ purchaseId: string; status: string }>(`/creator/purchases/${purchaseId}/confirm`, p);
}
export function listMyPurchases() {
  return api.get<{ data: Array<{ id: string; status: string; amountMinor: number; productId: string; productTitle: string | null; productType: string | null; collectionId: string | null }> }>('/creator/purchases');
}
export function fetchCreatorEarnings() {
  return api.get<{ data: Array<{ id: string; grossMinor: number; feeMinor: number; netMinor: number; payoutStatus: string }>; dueMinor: number }>('/creator/earnings');
}

// B1/B2 — ops dashboards (Team/Enterprise).
export interface ComplianceRow {
  sessionId: string;
  recipeId: string | null;
  cookUserId: string;
  onPathRate: number | null;
  durationDeltaSec: number | null;
  substitutionCount: number;
  score: number | null;
  computedAt: string;
}
export function fetchCompliance(workspaceId: string) {
  return api.get<{ data: ComplianceRow[]; byCook: Array<{ cookUserId: string; sessions: number; avgScore: number | null; avgOnPathRate: number | null }>; byDish: Array<{ recipeId: string; sessions: number; avgScore: number | null }> }>(
    `/ops/compliance?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}
export function fetchDishCosts(workspaceId: string) {
  return api.get<{ data: Array<{ recipeId: string; periodStart: string; costMinor: number; servings: number; costPerServingMinor: number | null; wasteMinor: number; unpricedCount: number; sessionCount: number }> }>(
    `/ops/dish-costs?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
}
export function createOrg(name: string) {
  return api.post<{ id: string; name: string }>('/ops/orgs', { name });
}
export function listOrgs() {
  return api.get<{ data: Array<{ id: string; name: string; role: string; outletCount: number }> }>('/ops/orgs');
}
export function fetchOrgComparison(orgId: string) {
  return api.get<{ orgId: string; outlets: Array<{ workspaceId: string; workspaceName: string | null; sessions: number; avgScore: number | null }> }>(`/ops/orgs/${orgId}/comparison`);
}

// NF1 — video-sync telemetry.
export function reportVideoSync(sessionId: string, recipeId: string, stepOrder?: number) {
  return api.post<{ ok: boolean }>(`/partner/sessions/${sessionId}/video-events`, { recipeId, ...(stepOrder != null ? { stepOrder } : {}) });
}

// ── Frontend integration wrappers (added to connect the redesigned screens) ──
// Every function below calls a route that already exists in apps/api/src/routes.
// No backend endpoints were invented for these.

/** Create an AI discovery chat → POST /ai/chats (discovery.ts:39). */
export function createChat(title?: string) {
  return api.post<{ id: string }>('/ai/chats', title ? { title } : {});
}

export interface DiscoveryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sourceCards?: Array<{ title: string; site: string; url: string }>;
  createdAt: string;
}

/** Chat history → GET /ai/chats/:id/messages (discovery.ts:52). */
export function listChatMessages(chatId: string) {
  return api.get<{ data: DiscoveryMessage[]; page: { nextCursor: string | null; hasMore: boolean } }>(
    `/ai/chats/${chatId}/messages`,
  );
}

/** Send a chat message. The route streams SSE; return the raw Response so the
 *  UI can read it. POST /ai/chats/:id/messages (discovery.ts:80). */
export function sendChatMessage(chatId: string, content: string, contextRecipeId?: string) {
  return api.requestRaw(`/ai/chats/${chatId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, ...(contextRecipeId ? { contextRecipeId } : {}) }),
  });
}

export interface CommunityPost {
  id: string;
  author: { id: string; displayName: string; avatarUrl: string | null; cookedCount: number };
  kind: string;
  recipeId: string | null;
  text: string | null;
  mediaUrls: string[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  pinned: boolean;
  createdAt: string;
}

/** Channel feed → GET /channels/:id/posts (community.ts:246). */
export function listChannelPosts(channelId: string) {
  return api.get<{ data: CommunityPost[]; page: { nextCursor: string | null; hasMore: boolean } }>(
    `/channels/${channelId}/posts`,
  );
}

/** Publish a text post → POST /channels/:id/posts (community.ts:293). */
export function createChannelPost(channelId: string, text: string) {
  return api.post<{ id: string }>(`/channels/${channelId}/posts`, { kind: 'text', text });
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName?: string | null;
  authorAvatarUrl?: string | null;
  author?: { id: string; displayName: string; avatarUrl: string | null } | null;
  body: string;
  createdAt: string;
}

/** FR-12.1 comments: thread under a post (community.ts:487). */
export function listPostComments(postId: string) {
  return api.get<{ data: PostComment[] }>(`/posts/${postId}/comments`);
}

/** FR-12.1 comment on a post (community.ts). */
export function addComment(postId: string, text: string) {
  return api.post<{ id: string }>(`/posts/${postId}/comments`, { text }, newIdempotencyKey());
}

/** FR-12.1 like/unlike — idempotent per user (community.ts:533/546). */
export function likePost(postId: string) {
  return api.post<{ likeCount: number }>(`/posts/${postId}/like`, {}, `like-${postId}`);
}

export function unlikePost(postId: string) {
  return api.del<{ likeCount: number }>(`/posts/${postId}/like`);
}

/**
 * FR-1.6 voice-note → recipe. The route takes a RAW audio body (Content-Type
 * audio/*), not multipart — see apps/api/src/routes/recipes.ts POST /recipes/from-voice.
 * Returns the created/extraction job reference.
 */
export async function recipeFromVoice(uri: string, mimeType = 'audio/m4a') {
  // §1.5: from-voice is job-enqueueing, so it requires an Idempotency-Key.
  const idempotencyKey = newIdempotencyKey();
  const res = await api.requestRaw('/recipes/from-voice', {
    method: 'POST',
    headers: { 'Content-Type': mimeType, 'Idempotency-Key': idempotencyKey },
    body: { uri, name: 'voice-note.m4a', type: mimeType } as unknown as BodyInit,
  });
  if (!res.ok) {
    let message = `Voice import failed (${res.status})`;
    try { const b = await res.json(); if (b?.message) message = b.message; } catch { /* non-JSON */ }
    throw new Error(message);
  }
  return (await res.json()) as { id?: string; recipeId?: string; importId?: string; status?: string };
}

// ── Community social layer (Phase 3) ─────────────────────────────────────
/** One row of an invite-link log, for a channel or a community. */
export interface InviteLink {
  id: string;
  expiresAt: string | null;
  maxUses: number | null;
  uses: number;
  createdAt: string;
  createdByName: string;
  mine: boolean;
  /** False once its creator may no longer add people. */
  working: boolean;
  canRevoke: boolean;
  /** The link itself, only when this cook is allowed to copy it. */
  link: string | null;
}
export interface InviteLinkList {
  data: InviteLink[];
  /** Who may copy a link here: every member, or only whoever made it. */
  audience: 'members' | 'creator';
}
export type CommunityInvite = InviteLink;

/** Create an invite link. */
export function createCommunityInvite(communityId: string, input: { expiresInDays?: number; maxUses?: number } = {}) {
  return api.post<{ id: string; token: string; link: string; expiresAt: string | null; maxUses: number | null }>(
    `/communities/${communityId}/invites`, input, newIdempotencyKey(),
  );
}

export function listCommunityInvites(communityId: string) {
  return api.get<InviteLinkList>(`/communities/${communityId}/invites`);
}

export function revokeCommunityInvite(inviteId: string) {
  return api.del(`/communities/invites/${inviteId}`);
}

export function joinCommunityByInvite(token: string) {
  return api.post<{ ok: true; communityId: string }>(`/communities/join/${encodeURIComponent(token)}`, {});
}

// ── Cook directory, DM privacy, DM requests ───────────────────────────────
// Every cook is discoverable by their username (or display name) and DMs are
// governed by the recipient's choice: anyone | mutual | request.

export interface CookHit {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
}

export function searchCooksByUsername(query: string) {
  return api.get<{ data: CookHit[] }>(`/users/search?q=${encodeURIComponent(query)}`);
}

export type DmPolicy = 'anyone' | 'mutual' | 'request';

export function getDmPolicy() {
  return api.get<{ dmPolicy: DmPolicy }>('/me/dm-policy');
}

export function setDmPolicy(dmPolicy: DmPolicy) {
  return api.patch<{ dmPolicy: DmPolicy }>('/me/dm-policy', { dmPolicy });
}

export interface DmRequest {
  id: string;
  channelId: string;
  userId: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  createdAt: string;
}

export function listDmRequests(outgoing = false) {
  return api.get<{ data: DmRequest[] }>(`/dm-requests${outgoing ? '?outgoing=1' : ''}`);
}

export function dmRequestCount() {
  return api.get<{ pending: number }>('/dm-requests/count');
}

/** Accept opens the conversation; decline closes it; block also stops the
 *  sender from ever messaging again. */
export function respondDmRequest(requestId: string, action: 'accept' | 'decline' | 'block') {
  return api.post<{ ok: true; channelId: string; action: string }>(`/dm-requests/${requestId}/${action}`, {});
}

// ── Channel roles, settings, removal requests and share links ────────────

export interface ChannelDetail {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  visibility: string;
  kind: string;
  communityId: string | null;
  ownerId: string;
  memberCount: number;
  membersCanAdd: boolean;
  membersCanRemove: boolean;
  readOnlyMembers: boolean;
  /** "Anyone can message": false = only owner/admins may post. */
  membersCanPost: boolean;
  /** Sealed key coverage: devices with the key vs. member devices. */
  keyCoverage?: { memberDevices: number; sealedDevices: number };
  /** 'owner' | 'admin' | 'member' | null */
  viewerRole: string | null;
  canManage: boolean;
  isOwner: boolean;
  isFirstAdmin: boolean;
  canAdd: boolean;
  canRemove: boolean;
  canPost: boolean;
  /** Public channels: people who join by themselves wait for approval. */
  joinApproval?: boolean;
  canInvite?: boolean;
  /** An open public channel: every member may copy its links. */
  linksOpenToMembers?: boolean;
  /** Not yet let into a public channel that approves people. */
  joinRequired?: boolean;
  joinPending?: boolean;
  muted?: boolean;
  /** When the mute ends; null while muted means "for ever". */
  mutedUntil?: string | null;
}

export function getChannelDetail(channelId: string) {
  return api.get<ChannelDetail>(`/channels/${channelId}`);
}

export function updateChannelSettings(channelId: string, patch: {
  name?: string; description?: string;
  membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean; membersCanPost?: boolean;
  joinApproval?: boolean;
}) {
  return api.patch<ChannelDetail>(`/channels/${channelId}`, patch);
}

/** Cooks waiting to be let into a channel (owner and admins). */
export function listChannelJoinRequests(channelId: string) {
  return api.get<{ data: Array<{ userId: string; displayName: string; requestedAt: string }> }>(`/channels/${channelId}/requests`);
}

export function resolveChannelJoinRequest(channelId: string, userId: string, approve: boolean) {
  return api.post(`/channels/${channelId}/requests/${userId}/${approve ? 'approve' : 'deny'}`, {});
}

export function updateCommunitySettings(communityId: string, patch: {
  name?: string; description?: string;
  membersCanAdd?: boolean; membersCanRemove?: boolean; readOnlyMembers?: boolean;
}) {
  return api.patch<{ id: string; name: string; description: string | null; visibility: string; membersCanAdd: boolean; membersCanRemove: boolean; readOnlyMembers: boolean }>(
    `/communities/${communityId}`, patch,
  );
}

/** Add a cook to a channel ('admin' is the UI word for the moderator role). */
export function addChannelMember(channelId: string, userId: string, role: 'member' | 'admin' = 'member') {
  return api.post<{ ok: true; userId: string; role: string; displayName: string; username: string | null }>(
    `/channels/${channelId}/members`, { userId, role },
  );
}

/** Promote/demote between member and admin. */
export function setChannelMemberRole(channelId: string, userId: string, role: 'member' | 'admin') {
  return api.patch<{ ok: true; userId: string; role: string }>(`/channels/${channelId}/members/${userId}`, { role });
}

export function removeChannelMember(channelId: string, userId: string) {
  return api.del(`/channels/${channelId}/members/${userId}`);
}

export interface RemovalRequest {
  id: string;
  channelId: string;
  targetId: string;
  targetName: string;
  requestedBy: string;
  requesterName: string;
  reason: string | null;
  status: string;
  level1By: string | null;
  level1ByName: string | null;
  level1At: string | null;
  level2By: string | null;
  level2At: string | null;
  awaiting: 'owner' | 'first_admin' | 'done';
  createdAt: string;
}

export function listRemovalRequests(channelId: string) {
  return api.get<{ data: RemovalRequest[]; viewer: { isOwner: boolean; isFirstAdmin: boolean; role: string | null } }>(
    `/channels/${channelId}/removal-requests`,
  );
}

export function requestMemberRemoval(channelId: string, targetId: string, reason: string) {
  return api.post<{ id: string; status: string }>(`/channels/${channelId}/removal-requests`, { targetId, reason });
}

export function approveRemovalRequest(channelId: string, requestId: string) {
  return api.post<{ ok: true; status: string }>(`/channels/${channelId}/removal-requests/${requestId}/approve`, {});
}

export function rejectRemovalRequest(channelId: string, requestId: string) {
  return api.post<{ ok: true; status: string }>(`/channels/${channelId}/removal-requests/${requestId}/reject`, {});
}

/** Create a share link for ONE channel. */
export function createChannelInvite(channelId: string) {
  return api.post<{ id: string; token: string; link: string; expiresAt: string | null; maxUses: number | null }>(
    `/channels/${channelId}/invites`, {},
  );
}

export function listChannelInvites(channelId: string) {
  return api.get<InviteLinkList>(`/channels/${channelId}/invites`);
}

export function revokeChannelInvite(inviteId: string) {
  return api.del(`/channels/invites/${inviteId}`);
}

/** What a channel link points at (before joining). */
export function previewChannelInvite(token: string) {
  return api.get<{ channelId: string; name: string; kind: string; communityId: string | null }>(
    `/channel-invites/preview/${encodeURIComponent(token)}`,
  );
}

/** Accept a channel invite: joins ONLY the channel the token was minted for. */
export function joinChannelByInvite(token: string) {
  return api.post<{ ok: true; channelId: string; status?: 'joined' | 'pending' }>(`/channels/join/${encodeURIComponent(token)}`, {});
}

/** Reddit-style vote. value 1 up, -1 down, 0 clears; the same value toggles. */
export function votePost(postId: string, value: 1 | -1 | 0) {
  return api.post<{ score: number; myVote: number }>(`/posts/${postId}/vote`, { value });
}

export function savePost(postId: string) {
  return api.post<{ ok: true; saved: true }>(`/posts/${postId}/save`, {});
}

export function unsavePost(postId: string) {
  return api.del<{ ok: true; saved: false }>(`/posts/${postId}/save`);
}

export function muteChannel(channelId: string, until: string | null = null) {
  return api.post<{ ok: true; muted: true; until: string | null }>(`/channels/${channelId}/mute`, { until });
}

/** "Delete for me": hides one message from this cook only. */
export function hideMessage(postId: string) {
  return api.post<void>(`/posts/${postId}/hide`, {});
}

export function unmuteChannel(channelId: string) {
  return api.del<{ ok: true; muted: false }>(`/channels/${channelId}/mute`);
}

export interface AppNotification {
  id: string;
  kind: string;
  channelId: string | null;
  postId: string | null;
  actorId: string | null;
  readAt: string | null;
  createdAt: string;
}

export function listNotifications() {
  return api.get<{ data: AppNotification[]; unread: number }>('/notifications');
}

export function markNotificationRead(id: string) {
  return api.post<{ ok: true }>(`/notifications/${id}/read`, {});
}

export function markAllNotificationsRead() {
  return api.post<{ ok: true }>('/notifications/read-all', {});
}

// ── Notification center (the bell) ─────────────────────────────────────────
// One merged feed from the API: routed notifications (inbox_items) and
// community mentions/replies/DMs (notifications), already de-duplicated
// server-side. Rows are content-free: they name the event and the target, and
// the message is decrypted only when the cook opens the conversation.

export interface FeedNotification {
  id: string;
  source: 'inbox' | 'community';
  kind: string;
  title: string;
  body: string;
  channelId: string | null;
  channelName: string | null;
  actorName: string | null;
  readAt: string | null;
  createdAt: string;
}

/** One conversation on the notification screen: its newest message from
 *  someone else (still encrypted) and how many are unread. */
export interface FeedConversation {
  channelId: string;
  name: string;
  kind: string;
  unread: number;
  lastAt: string;
  last: {
    postId: string;
    clientId: string | null;
    parentId: string | null;
    senderId: string;
    senderName: string;
    ciphertext: string | null;
    body: string | null;
    hasAttachments: boolean;
  };
}

export function listFeedNotifications() {
  return api.get<{ data: FeedNotification[]; messages?: FeedConversation[]; unread: number }>('/inbox/notifications');
}

export function getUnreadNotificationCount() {
  return api.get<{ unread: number }>('/inbox/notifications/unread-count');
}

export function markFeedNotificationRead(id: string) {
  return api.post<{ ok: true }>(`/inbox/notifications/${id}/read`, {});
}

export function markAllFeedNotificationsRead() {
  return api.post<{ ok: true }>('/inbox/notifications/read-all', {});
}

/** `read` (default) clears what was already seen; `all` empties the list. */
export function clearFeedNotifications(section: 'read' | 'all' = 'read') {
  return api.del<{ ok: true; cleared: string }>(`/inbox/notifications?section=${section}`);
}

export function getKarma() {
  return api.get<{ karma: number; upvotes: number; downvotes: number }>('/me/karma');
}

/** Who is in a conversation (mention autocomplete, member lists). */
export function listChannelMembers(channelId: string) {
  return api.get<{ data: Array<{ id: string; displayName: string; username?: string | null; avatarUrl: string | null; role: string }> }>(
    `/channels/${channelId}/members`,
  );
}

// ── Learning layer (Phase 6): courses, lessons, events ───────────────────
export interface CourseBrief {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  published: boolean;
  lessonCount: number;
}

export interface LessonView {
  id: string;
  title: string;
  bodyCiphertext: string | null;
  encryptionMeta: string | null;
  /** The author, bound into the AAD: needed to decrypt the body. */
  createdBy: string | null;
  orderIndex: number;
  published: boolean;
  estimatedMinutes: number | null;
  completedAt: string | null;
}

export function listChannelCourses(channelId: string) {
  return api.get<{ data: CourseBrief[] }>(`/channels/${channelId}/courses`);
}

export function getCourse(courseId: string) {
  return api.get<{
    id: string; title: string; description: string | null; coverUrl: string | null;
    published: boolean; canManage: boolean; lessons: LessonView[];
  }>(`/courses/${courseId}`);
}

export function createCourse(channelId: string, input: { title: string; description?: string; coverUrl?: string }) {
  return api.post<{ id: string; title: string; published: boolean }>(`/channels/${channelId}/courses`, input, newIdempotencyKey());
}

export function updateCourse(courseId: string, input: { title?: string; description?: string; published?: boolean }) {
  return api.patch<{ ok: true }>(`/courses/${courseId}`, input);
}

export function createLesson(courseId: string, input: {
  /** Client-chosen row id: encrypt the body against it (the AAD binds it). */
  id?: string;
  title: string; bodyCiphertext?: string; encryptionMeta?: string; estimatedMinutes?: number; orderIndex?: number;
}) {
  return api.post<{ id: string; title: string; orderIndex: number }>(`/courses/${courseId}/lessons`, input, newIdempotencyKey());
}

export function updateLesson(lessonId: string, input: {
  title?: string; bodyCiphertext?: string; encryptionMeta?: string; orderIndex?: number; published?: boolean; estimatedMinutes?: number;
}) {
  return api.patch<{ ok: true }>(`/lessons/${lessonId}`, input);
}

export function completeLesson(lessonId: string) {
  return api.post<{ ok: true; completedAt: string | null }>(`/lessons/${lessonId}/complete`, {});
}

export interface CommunityEventView {
  id: string; title: string; description: string | null; startsAt: string; endsAt: string | null;
  goingCount: number;
  myStatus: 'going' | 'maybe' | 'not_going' | null;
  myRemindAt: string | null;
}

/** RSVP with an optional reminder, in minutes before the start. */
export function rsvpEvent(eventId: string, input: { status: 'going' | 'maybe' | 'not_going'; remindMinutes?: number | null }) {
  return api.put<{ ok: true; status: string; remindAt: string | null }>(`/events/${eventId}/rsvp`, input);
}

/** Dispatch any due reminders for the caller into their inbox (idempotent). */
export function runEventReminders() {
  return api.post<{ ok: true; sent: number }>('/events/reminders/run', {});
}

export function listChannelEvents(channelId: string) {
  return api.get<{ data: CommunityEventView[] }>(`/channels/${channelId}/events`);
}

export function createChannelEvent(channelId: string, input: { title: string; description?: string; startsAt: string; endsAt?: string }) {
  return api.post<{ id: string; title: string; startsAt: string }>(`/channels/${channelId}/events`, input, newIdempotencyKey());
}

/** Join an event's LiveKit room: a short-lived token, minted server-side. */
export function joinChannelEvent(eventId: string) {
  return api.post<{ url: string; roomName: string; participantToken: string; expiresIn: number }>(`/events/${eventId}/join`, {});
}

export interface GifResult { id: string; title: string; url: string; previewUrl: string }

/** GIF search for the composer. `available: false` means this deployment has
 *  no GIF provider key, so the picker should not be offered. */
export function searchGifs(q: string) {
  return api.get<{ available: boolean; data: GifResult[]; error?: string }>(`/gifs?q=${encodeURIComponent(q)}`);
}

export interface LeaderboardRow {
  rank: number; userId: string; displayName: string; avatarUrl: string | null;
  score: number; posts: number; likes: number; lessons: number;
}

export function fetchChannelLeaderboard(channelId: string) {
  return api.get<{ data: LeaderboardRow[] }>(`/channels/${channelId}/leaderboard`);
}

export interface DirectoryRow {
  userId: string; displayName: string; avatarUrl: string | null;
  role: string; karma: number; badges: string[];
}

export function fetchChannelDirectory(channelId: string) {
  return api.get<{ data: DirectoryRow[] }>(`/channels/${channelId}/directory`);
}

// ── Creator subscriptions / paid channels (Phase 5) ──────────────────────
// The server owns the money: the client shows the itemized split it is given
// (from @uneats/shared on the API side) and can never activate a subscription
// itself. Activation happens after Razorpay's checkout and the server's
// signature + payment verification.

export interface SubscriptionItemization {
  amountMinor: number;
  platformMinor: number;
  gatewayMinor: number;
  creatorMinor: number;
}

export interface ChannelPlan {
  id: string;
  name: string;
  priceMinor: number;
  interval: string;
  trialDays?: number;
  itemization: SubscriptionItemization;
}

/** Plans on a channel plus my access state (locked / active). */
export function fetchChannelSubscription(channelId: string) {
  return api.get<{
    active: boolean;
    currentPeriodEnd?: string;
    cancelAtPeriodEnd?: boolean;
    trialing?: boolean;
    plans: ChannelPlan[];
  }>(`/channels/${channelId}/subscription`);
}

/** Create a plan on a channel. Owner + approved creator only (the API checks). */
export function createChannelPlan(channelId: string, input: { name: string; priceMinor: number; interval: 'month' | 'year'; trialDays?: number }) {
  return api.post<{ id: string; name: string; priceMinor: number; interval: string; itemization: SubscriptionItemization }>(
    `/channels/${channelId}/plans`, input, newIdempotencyKey(),
  );
}

export function updateChannelPlan(channelId: string, planId: string, input: { active?: boolean; name?: string; priceMinor?: number; trialDays?: number }) {
  return api.patch<{ ok: true }>(`/channels/${channelId}/plans/${planId}`, input);
}

/** The owner's plan list, including paused plans (the public one hides them). */
export function listChannelPlansForOwner(channelId: string) {
  return api.get<{ data: Array<ChannelPlan & { active: boolean }> }>(`/channels/${channelId}/plans/manage`);
}

/** Start a checkout: a Razorpay order plus the itemization to show first. */
export function createSubscriptionCheckout(planId: string) {
  return api.post<{ orderId: string; amountMinor: number; keyId: string; itemization: SubscriptionItemization }>(
    '/subscriptions/checkout', { planId }, newIdempotencyKey(),
  );
}

/** Confirm a completed Razorpay checkout. The server verifies the signature
 *  and the payment before writing anything. */
export function verifySubscription(input: { planId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) {
  return api.post<{ subscriptionId: string; currentPeriodEnd: string; active: boolean }>('/subscriptions/verify', input);
}

export function cancelChannelSubscription(subscriptionId: string) {
  return api.post<{ ok: true; cancelAtPeriodEnd: true; currentPeriodEnd: string }>(`/subscriptions/${subscriptionId}/cancel`, {});
}

export interface MySubscription {
  id: string;
  channelId: string;
  planId: string;
  status: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
}

export function listMySubscriptions() {
  return api.get<{ data: MySubscription[] }>('/subscriptions/me');
}

export interface CreatorDashboard {
  mrrMinor: number;
  activeSubscribers: number;
  churnedThisMonth: number;
  earnedMinor: number;
  paidOutMinor: number;
  pendingPayoutMinor: number;
  plans: Array<{ id: string; name: string; priceMinor: number; interval: string; active: boolean }>;
}

export function fetchCreatorDashboard() {
  return api.get<CreatorDashboard>('/creator/me/dashboard');
}

export function fetchCreatorPayouts() {
  return api.get<{ data: Array<{ id: string; amountMinor: number; status: string; paidAt: string | null; reference: string | null }>; pendingPayoutMinor: number }>('/creator/me/payouts');
}

/** Unread message counts per channel (a count of newer posts; no content). */
export function listUnreadCounts() {
  return api.get<{ data: Array<{ channel_id: string; unread: number }> }>('/channels/unread');
}

// ── Moderation (Phase 4) ─────────────────────────────────────────────────
export interface ModerationReport {
  id: string;
  reason: string;
  details: string | null;
  state: string;
  createdAt: string;
  triagedBy: string | null;
  triagedAt: string | null;
  reporters: number;
  post: { id: string; channelId: string; authorId: string; hiddenByFlags: boolean; deletedAt: string | null; createdAt: string };
}

/** The reports a moderator may act on, for one channel or community. */
export function moderationQueue(scope: { channelId?: string; communityId?: string; state?: string }) {
  const q = new URLSearchParams();
  if (scope.channelId) q.set('channelId', scope.channelId);
  if (scope.communityId) q.set('communityId', scope.communityId);
  if (scope.state) q.set('state', scope.state);
  return api.get<{ data: ModerationReport[] }>(`/moderation/queue?${q}`);
}

export function triageReport(reportId: string) {
  return api.post<{ ok: true; triaged: true }>(`/moderation/reports/${reportId}/triage`, {});
}

export function actOnReport(reportId: string, input: {
  action: 'dismiss' | 'remove_content' | 'reinstate';
  sanction?: { kind: 'warn' | 'silence' | 'suspend' | 'ban'; reason?: string; expiresAt?: string };
}) {
  return api.post<{ ok: true; state: string; sanctionId: string | null }>(`/moderation/reports/${reportId}/action`, input);
}

export interface SanctionRow {
  id: string;
  userId: string;
  channelId: string | null;
  communityId: string | null;
  kind: string;
  reason: string | null;
  expiresAt: string | null;
  liftedAt: string | null;
  createdAt: string;
  active: boolean;
}

export function applySanction(input: {
  userId: string; channelId?: string; communityId?: string;
  kind: 'warn' | 'silence' | 'suspend' | 'ban'; reason?: string; expiresAt?: string;
}) {
  return api.post<{ id: string; kind: string }>('/moderation/sanctions', input);
}

export function listSanctions(userId?: string) {
  return api.get<{ data: SanctionRow[] }>(`/moderation/sanctions${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`);
}

export function liftSanction(id: string) {
  return api.post<{ ok: true; lifted: true }>(`/moderation/sanctions/${id}/lift`, {});
}

export function getCommunityRules(communityId: string) {
  return api.get<{ data: string[] }>(`/moderation/communities/${communityId}/rules`);
}

export function saveCommunityRules(communityId: string, rules: string[]) {
  return api.put<{ ok: true; count: number }>(`/moderation/communities/${communityId}/rules`, { rules });
}
