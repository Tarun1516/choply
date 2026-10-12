// Typed endpoint functions per API domain (docs/06-API-Specification.md §2).
// Response shapes mirror apps/api route handlers.
import type { RecipeInput } from '@choply/shared';
import { api } from './client';
import { loadMigrationPayload, runVaultMigration } from './vaultMigration';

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
  skillLevel?: 'beginner' | 'intermediate' | 'advanced';
  defaultServings?: number;
}

export interface MeProfile {
  id: string;
  email: string | null;
  displayName: string | null;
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
}

export function listCollections() {
  return api.get<{ data: CollectionSummary[] }>('/collections');
}

export function updateMe(profile: { displayName?: string; avatarUrl?: string; bio?: string }) {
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

export function listRecipes(cursor?: string, search?: string, filters?: { cuisine?: string; source?: string; vault?: string; tag?: string; collectionId?: string; sort?: 'recent' | 'az' | 'cooked' | 'last_cooked' }) {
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
  ingredients: Array<{ name: string; quantity?: number | null; unit?: string | null }>;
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
  return api.post<{ importId: string; status: string }>(`/imports/${id}/retry`, {}, `${id}-retry-${Date.now()}`);
}

/** FR-1.3 manual fallback: save a failed/not-a-recipe import as an editable bookmark recipe. */
export function bookmarkImport(id: string, title: string) {
  return api.post<{ recipeId: string }>(`/imports/${id}/bookmark`, { title }, `${id}-bookmark-${Date.now()}`);
}

/** FR-1.7 bulk actions: delete / add-to-collection / remove-from-collection. */
export function bulkRecipes(ids: string[], op: 'delete' | 'addToCollection' | 'removeFromCollection', collectionId?: string) {
  return api.post<{ op: string; applied: number; skipped: string[] }>('/recipes/bulk', { ids, op, collectionId }, `bulk-${op}-${Date.now()}`);
}

// ── pantry ──
export interface PantryItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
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
  // RN fetch accepts { uri, name, type } file parts.
  form.append('audio', { uri: audioUri, name: 'pantry.webm', type: 'audio/webm' } as unknown as Blob);
  const q = new URLSearchParams();
  if (opts?.locale) q.set('locale', opts.locale);
  if (opts?.durationS) q.set('durationS', String(opts.durationS));
  const res = await fetch(`${token?.baseUrl ?? ''}/pantry/from-voice${q.toString() ? `?${q}` : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: form,
  });
  if (!res.ok) throw new Error(`Voice add failed (${res.status})`);
  return (await res.json()) as { transcript: string; voiceNoteId: string; items: Array<{ name: string; quantity: number | null; unit: string | null }> };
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
export function consumePantry(id: string, value: number, unit = 'g') {
  return api.post<{ data: PantryItem[] }>(
    '/pantry/consume',
    { items: [{ pantryItemId: id, quantity: { value, unit } }] },
    `consume-${id}-${Date.now()}`,
  );
}

// ── calendar ──
export interface CalendarEntry {
  id: string;
  recipeId: string;
  title: string | null;
  coverUrl: string | null;
  date: string;
  slot: string;
  servings: number;
  notes?: string;
  inventoryFlags: unknown[];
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
  note?: string;
  recurrence?: { rule: string };
}) {
  return api.post<{ id: string }>('/calendar/entries', input, `cal-${input.recipeId}-${input.date}-${input.slot}`);
}

/** FR-5.1 — build a compact RRULE from UI choices. */
export function buildRrule(input: {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  byDay?: Array<'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'>;
  interval?: number;
  count?: number;
}): string {
  const seg = [`FREQ=${input.freq}`];
  if (input.interval && input.interval > 1) seg.push(`INTERVAL=${input.interval}`);
  if (input.byDay?.length) seg.push(`BYDAY=${input.byDay.join(',')}`);
  if (input.count) seg.push(`COUNT=${input.count}`);
  return seg.join(';');
}

/** FR-5.1 — per-occurrence exception on a recurring series (skip/move). */
export function addCalendarException(
  entryId: string,
  input: { date: string; action: 'skip' | 'move' | 'modify'; moveToDate?: string; moveToSlot?: string; servings?: number },
) {
  return api.post<{ ok: boolean }>(`/calendar/entries/${entryId}/exceptions`, input);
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
  return api.post<{ id: string; name: string; type: string; plan: string; seats: number; role: string }>('/workspaces', input, `ws-${Date.now()}`);
}

/** FR-7.4 join-request discovery: search workspaces by name (no member/content leak). */
export function searchWorkspaces(name: string) {
  return api.get<{ data: Array<{ id: string; name: string; type: string; memberCount: number; joinPolicy: string }> }>(
    `/workspaces/search?name=${encodeURIComponent(name)}`,
  );
}

/** FR-7.4 send a join request to a workspace. */
export function requestJoinWorkspace(id: string, message?: string) {
  return api.post<{ requestId: string }>(`/workspaces/${id}/join-requests`, message ? { message } : {}, `jr-${id}-${Date.now()}`);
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
    candidates: Array<{ memoryId: string; recipeId: string | null; title: string | null; cookedAt: string; snippet: string; score: number }>;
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
}

export function listChannels(search?: string, mineOnly = false) {
  const q = new URLSearchParams();
  if (search) q.set('q', search);
  if (mineOnly) q.set('mine', 'true');
  return api.get<{ data: ChannelBrief[] }>(`/channels?${q}`);
}

 export function createChannel(input: { name: string; description?: string; visibility: string; coverUrl?: string }) {
  return api.post<{ id: string; name: string; description: string | null; coverUrl: string | null; visibility: string }>('/channels', input, `ch-${Date.now()}`);
}

export function joinChannel(id: string) {
  return api.post<{ ok: true }>(`/channels/${id}/join`, {});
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
  return api.post<{ reportId: string }>('/reports', input, `report-${input.targetId}-${Date.now()}`);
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

export function pinPost(postId: string, pinned: boolean) {
  return api.post<{ pinned: boolean }>(`/posts/${postId}/pin`, { pinned });
}

// ── partner ──
export interface PartnerSession {
  id: string;
  state: string;
  recipeId: string;
  servings: number | null;
  language: string;
  /** Camera enabled for this session (FR-3.1/FR-3.11). */
  camera?: boolean | null;
  startedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  minutesConsumed: string;
  /** -1 = unlimited* fair-use (enterprise). */
  minutesRemaining?: number;
  summary?: unknown;
  /** Present while the session is live — join the room for realtime audio +
   * choply.control subtitles/task ticks (docs/06 §3.2). */
  livekit?: { url: string; roomName: string; participantToken: string } | null;
  gemini?: { model?: string; configured?: boolean } | null;
  tasks?: Array<{ id: string; position?: number; taskOrder?: number; label: string; status: string; kind?: string }>;
  timers?: SessionTimer[];
}

export function startPartnerSession(input: { recipeId: string; servings?: number; language: string; camera: boolean; voice?: string; dietaryTweaks?: string }) {
  return api.post<PartnerSession>('/partner/sessions', input, `ps-${Date.now()}`);
}

export function fetchPartnerSession(id: string) {
  return api.get<PartnerSession>(`/partner/sessions/${id}`);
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
  ingredients: Array<{ name: string; quantity?: number | null; unit?: string | null }>;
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
    `draft-${Date.now()}`,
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

/** Minute heartbeat — metered consumption (PRD §9.3). */
export function heartbeatPartnerSession(id: string, minutes: number) {
  return api.post<{ minutesUsed: number; minutesRemaining: number; lowMinutesWarning: boolean; exhausted: boolean }>(
    `/partner/sessions/${id}/heartbeat`,
    { type: 'heartbeat', payload: { minutes } },
  );
}

export function fetchMinutesBalance() {
  return api.get<{ data: Array<{ key: string; used: number; limit: number | null }> }>('/partner/minutes-balance');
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
  return api.post<SessionTimer>(`/partner/sessions/${id}/timers`, { label, durationSec }, `tmr-${id}-${Date.now()}`);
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
    `replan-${id}-${Date.now()}`,
  );
}

/** FR-3.6 own-recipe next-step intelligence (AI Pro+/Team; ask-first when unsure). */
export function requestNextStep(id: string, input?: { userNote?: string; confirmed?: boolean }) {
  return api.post<{ guess: string; confidence: number; reasoning?: string; askFirst: boolean; insertedTaskOrder: number | null }>(
    `/partner/sessions/${id}/next-step`,
    input ?? {},
    `nextstep-${id}-${Date.now()}`,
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
  return api.post<{ serves: number; basis: string }>(`/recipes/${recipeId}/predict-servings`, {}, `pred-${recipeId}-${Date.now()}`);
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
  return api.post<CookTogetherMessage>(`/cook-together/${id}/messages`, { body }, `ctm-${id}-${Date.now()}`);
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
    `ct-${sessionId}-${Date.now()}`,
  );
}

/** FR-6.2 join a shared session with its id + join code. */
export function joinCookTogether(id: string, joinCode: string) {
  return api.post<{ realtimeChannel: string }>(`/cook-together/${id}/join`, { joinCode }, `ctj-${id}-${Date.now()}`);
}

/** FR-7.6 ownership transfer (ADR-0008 password re-auth). */
export function transferOwnership(workspaceId: string, userId: string, password: string) {
  return api.post<{ ok: boolean; newOwnerId: string }>(`/workspaces/${workspaceId}/members/${userId}/transfer-owner`, { password });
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
  return api.post<RazorpayOrder>('/billing/razorpay/order', { planTier, term }, `rzp-${Date.now()}`);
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
  features: string[];
}

/**
 * Public pricing (PRD §8 mirror) — no auth required.
 * `GET /billing/plans` responds `{ data: PlanView[], addons }` (docs/06 §2.14);
 * normalize here so callers get a stable `plans` array.
 */
export async function listPlans() {
  const res = await api.get<{ data?: PlanView[]; plans?: PlanView[]; addons: Array<{ id: string; priceInr: number }> }>('/billing/plans');
  return { plans: res.data ?? res.plans ?? [], addons: res.addons ?? [] };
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
  const base = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1';
  const origin = base.replace(/\/v1\/?$/, '');
  return relative.startsWith('http') ? relative : `${origin}${relative}`;
}

// ── Workspace settings (FR-7.1 settings.update) ──
export function updateWorkspace(id: string, patch: { name?: string; avatarUrl?: string | null; searchable?: boolean }) {
  return api.patch<{ id: string; name: string; avatarUrl: string | null; searchable: boolean }>(`/workspaces/${id}`, patch);
}