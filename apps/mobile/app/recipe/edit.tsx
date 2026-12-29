// Recipe editor (FR-1.5): full manual create — title, cover photo, description,
// servings, prep/cook time, cuisine/course, diet tags, per-step timers, notes —
// plus the link-import path. Every field writes to the createRecipe contract
// (packages/shared/src/schemas/recipe.ts).
import { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Alert, Pressable, Image, Modal, KeyboardAvoidingView, Platform, TextInput } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import UnitPicker from '@/components/UnitPicker';
import QuantityField from '@/components/QuantityField';
import UnitIcon from '@/components/UnitIcon';
import { Screen, SectionHeader, Meta, IconButton } from '@/components/ui';
import FolderChoice from '@/components/FolderChoice';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { createRecipe, updateRecipe, fetchRecipe, bulkRecipes, listImports, uploadStepMedia, createChat, sendChatMessage, resealRecipe, searchIngredients } from '@/lib/endpoints';
import { isVaultEncrypted, readVaultRecipe, loadAccountDek, type VaultReadFailure } from '@/lib/vaultRead';
import * as Crypto from '@/lib/crypto';
import { readChatStream, type ChatProposal } from '@/lib/chatStream';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t, translateLiteral, useAppLanguage } from '@/lib/i18n';

import {
  ingredientsFromRows,
  makeIngredientRow,
  parseIngredientLines,
  parsePastedRecipe,
  rowsFromIngredients,
  type IngredientRow,
} from '@/lib/recipeDraft';
import { storageGet, storageSet } from '@/lib/storage';
import { radius, spacing } from '@/lib/theme/tokens';
import { fontFamily, typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import Reveal from '@/lib/motion/Reveal';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';

type ImportState = 'idle' | 'working' | 'ready' | 'needs_review' | 'failed';

const DIET_TAGS = ['vegetarian', 'vegan', 'gluten-free', 'high-protein', 'dairy-free', 'keto'];

export default function RecipeEditScreen() {
  const theme = useTheme();
  const locale = useAppLanguage();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [servings, setServings] = useState(2);
  const [prepMinutes, setPrepMinutes] = useState('');
  const [cookMinutes, setCookMinutes] = useState('');
  const [cuisine, setCuisine] = useState('');
  // Ingredients are a LIST, not a paragraph: one row per ingredient, with
  // the name and the amount in their own fields. The old single textarea
  // made "2 g salt" indistinguishable from "salt" once it was saved.
  const [ingredients, setIngredients] = useState<IngredientRow[]>([makeIngredientRow()]);
  const [methodText, setMethodText] = useState('');
  const [timers, setTimers] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState('');
  const [dietTags, setDietTags] = useState<string[]>([]);
  const [coverUri, setCoverUri] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  // FR-1.5 per-step media + autosaved draft (new recipes only).
  const [stepMedia, setStepMedia] = useState<Record<number, string>>({});
  const [mediaBusy, setMediaBusy] = useState<number | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState('');
  const [importState, setImportState] = useState<ImportState>('idle');
  const [importNote, setImportNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Per-field save blockers, cleared as the cook fills each field: the form
  // says WHAT is missing instead of leaving the button looking inert.
  const [saveIssues, setSaveIssues] = useState<{ title: boolean; ingredients: boolean; steps: boolean }>({ title: false, ingredients: false, steps: false });
  const [error, setError] = useState<string | null>(null);
  // The AI sheet: paste a recipe, Uneats writes the ingredient list.
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // FR-1.5 edit mode: opening with ?id= hydrates the form and saves via PATCH
  // instead of POST, so an existing recipe can be changed rather than cloned.
  // `folder`: the library folder the cook was in when they pressed Add.
  const { id: editId, folder: startFolder } = useLocalSearchParams<{ id?: string; folder?: string }>();
  const isEdit = Boolean(editId);
  const [folderIds, setFolderIds] = useState<string[]>(() => (startFolder ? [startFolder] : []));
  const [hydrating, setHydrating] = useState(Boolean(editId));
  // Vault edit flow (docs/10 §2.8): a sealed recipe is decrypted on-device,
  // edited, and re-sealed under a fresh RCK committed via POST /recipes/:id/reseal.
  // `sealedEdit` carries what the re-seal needs: the decrypted snapshot base
  // (history preserved) and the PRE-EDIT ciphertext pair that the concurrency
  // token hashes — the server verifies it without any plaintext.
  const [sealedEdit, setSealedEdit] = useState<{
    baseSnapshot: Record<string, unknown>;
    priorCiphertextB64: string;
    priorWrappedRckB64: string;
  } | null>(null);
  const [vaultLock, setVaultLock] = useState<VaultReadFailure | null>(null);
  // Whether the recipe being edited was stored sealed. Read once at hydration
  // so the plaintext PATCH branch can never downgrade a sealed recipe.
  const [vaultWasEncrypted, setVaultWasEncrypted] = useState(false);

  useEffect(() => {
    if (!editId) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetchRecipe(editId);
        if (cancelled) return;
        let working = r;
        setVaultLock(null);
        setSealedEdit(null);
        setVaultWasEncrypted(isVaultEncrypted(r));
        if (isVaultEncrypted(r)) {
          const [{ api }, secureStore] = await Promise.all([import('@/lib/client'), import('expo-secure-store')]);
          const vault = await readVaultRecipe({ id: r.id, bodyCiphertextB64: r.bodyCiphertextB64, titleCiphertextB64: r.titleCiphertextB64, wrappedRckB64: r.wrappedRckB64 }, { api, secureStore });
          if (cancelled) return;
          if (!vault.ok) {
            setVaultLock(vault.reason);
            setHydrating(false);
            return;
          }
          const b = vault.body;
          working = {
            ...r,
            ...(vault.title !== undefined ? { title: vault.title } : { title: r.title }),
            ...(b.description !== undefined ? { description: b.description } : {}),
            ...(b.servings !== undefined ? { servings: b.servings } : {}),
            ...(b.prepMinutes !== undefined ? { prepMinutes: b.prepMinutes } : {}),
            ...(b.cookMinutes !== undefined ? { cookMinutes: b.cookMinutes } : {}),
            ...(b.cuisine !== undefined ? { cuisine: b.cuisine } : {}),
            ...(b.course !== undefined ? { course: b.course } : {}),
            ...(b.dietTags !== undefined ? { dietTags: b.dietTags } : {}),
            ...(b.notes !== undefined ? { notes: b.notes } : {}),
            ...(b.ingredients !== undefined ? { ingredients: b.ingredients } : {}),
            ...(b.steps !== undefined ? { steps: b.steps } : {}),
          } as typeof r;
          // The re-seal base preserves recipe history: the decrypted archive's
          // versions array rides forward into the next sealed snapshot.
          setSealedEdit({
            baseSnapshot: {
              format: 'choply-vault-snapshot-v1',
              recipe: {
                title: b.title ?? r.title ?? '',
                servings: String(b.servings ?? r.servings ?? 2),
                cuisine: b.cuisine ?? r.cuisine ?? null,
                course: b.course ?? r.course ?? null,
                prep_minutes: b.prepMinutes ?? r.prepMinutes ?? null,
                cook_minutes: b.cookMinutes ?? r.cookMinutes ?? null,
                body: { description: b.description ?? r.description ?? null, notes: b.notes ?? r.notes ?? null, tags: b.tags ?? r.tags ?? [], dietTags: b.dietTags ?? r.dietTags ?? [] },
              },
              ingredients: (b.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity ?? null, unit: i.unit ?? null, group_header: i.group ?? null, optional: false })),
              steps: (b.steps ?? []).map((st) => ({ step_order: st.position ?? 1, text: st.text, timer_seconds: st.timerMinutes ? Math.round(st.timerMinutes * 60) : null })),
              versions: Array.isArray(b.versions) ? b.versions : [],
            },
            priorCiphertextB64: r.bodyCiphertextB64 ?? '',
            priorWrappedRckB64: r.wrappedRckB64 ?? '',
          });
        }
        setTitle(working.title);
        setDescription(working.description ?? '');
        setServings(working.servings ?? 2);
        setPrepMinutes(working.prepMinutes ? String(working.prepMinutes) : '');
        setCookMinutes(working.cookMinutes ? String(working.cookMinutes) : '');
        setCuisine(working.cuisine ?? '');
        const rows = rowsFromIngredients(working.ingredients ?? []);
        setIngredients(rows.length ? rows : [makeIngredientRow()]);
        setMethodText((working.steps ?? []).map((st) => st.text).join('\n'));
        setTimers(Object.fromEntries((working.steps ?? []).map((st, i) => [i, st.timerMinutes ? String(st.timerMinutes) : ''])));
        setStepMedia(Object.fromEntries((r.steps ?? []).map((st, i) => [i, st.mediaUrl]).filter((entry): entry is [number, string] => typeof entry[1] === 'string' && entry[1].length > 0)));
        setNotes(working.notes ?? '');
        setDietTags(working.dietTags ?? []);
        setCoverUrl(working.coverUrl ?? null);
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      } finally {
        if (!cancelled) setHydrating(false);
      }
    })();
    return () => { cancelled = true; };
  }, [editId]);

  const parseLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

  const parseIngredients = () => ingredientsFromRows(ingredients);

  // ── Ingredient rows ──────────────────────────────────────────────────────
  const updateIngredient = (id: string, patch: Partial<IngredientRow>) => {
    setOpenRow(id);
    setIngredients((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    if (patch.name?.trim()) setSaveIssues((s) => ({ ...s, ingredients: false }));
  };

  // Which ingredient is open for editing. null = untouched, so a lone blank row
  // opens by itself; '' = the cook closed it.
  const [openRow, setOpenRow] = useState<string | null>(null);
  const justAdded = useRef<string | null>(null);
  const openId = openRow ?? (ingredients.length === 1 && !ingredients[0]!.name.trim() ? ingredients[0]!.id : null);

  const openIngredient = (id: string) => {
    haptics.selection();
    setOpenRow(id);
    setPickerOpenFor(null);
  };

  const closeIngredient = () => {
    haptics.selection();
    setOpenRow('');
    setPickerOpenFor(null);
  };

  const addIngredient = () => {
    haptics.selection();
    setPickerOpenFor(null);
    // A blank row already waiting is reused, so "add" never stacks empties.
    const blank = ingredients.find((row) => !row.name.trim() && !row.quantity.trim() && !row.unit.trim());
    const row = blank ?? makeIngredientRow();
    if (!blank) setIngredients((prev) => [...prev, row]);
    justAdded.current = row.id;
    setOpenRow(row.id);
  };

  const removeIngredient = (id: string) => {
    setIngredients((prev) => {
      const next = prev.filter((row) => row.id !== id);
      return next.length ? next : [makeIngredientRow()];
    });
  };

  // ── FR-9.3 canonical ingredient linking ────────────────────────────────
  // A typed name is not a link. Linking the line to the canonical
  // ingredient is what makes allergen data, nutrition, unit conversion and
  // localized names correct for it. The picker queries the server ontology
  // (scoped to the caller's locale) and stamps `ingredientId` on the row.
  const [pickerQuery, setPickerQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Array<{ id: string; name: string; canonicalKey: string; category: string | null }>>([]);
  const [pickerOpenFor, setPickerOpenFor] = useState<string | null>(null);

  useEffect(() => {
    if (!pickerOpenFor) return;
    let cancelled = false;
    const handle = setTimeout(() => {
      void (async () => {
        try {
          const res = await searchIngredients({ q: pickerQuery.trim(), locale, limit: 12 });
          if (!cancelled) setSuggestions(res.data ?? []);
        } catch {
          if (!cancelled) setSuggestions([]);
        }
      })();
    }, pickerQuery.trim() ? 220 : 0);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [pickerQuery, pickerOpenFor, locale]);

  const applySuggestion = (rowId: string, ingredient: { id: string; name: string; canonicalKey: string; category: string | null }) => {
    updateIngredient(rowId, { name: ingredient.name, ingredientId: ingredient.id });
    setPickerOpenFor(null);
    setPickerQuery('');
    setSuggestions([]);
    haptics.selection();
  };

  /**
   * The no-model path for the same pasted text: sections and amount lines are
   * read locally, so an AI outage degrades to "check these rows" instead of
   * "nothing happened".
   */
  const applyLocalExtraction = () => {
    const parsed = parsePastedRecipe(aiText);
    if (!parsed.ingredients.length) return false;
    setIngredients(parsed.ingredients.map((ing) => makeIngredientRow({ name: ing.name, quantity: ing.quantity, unit: ing.unit })));
    if (parsed.steps.length && !methodText.trim()) setMethodText(parsed.steps.join('\n'));
    setAiText('');
    setAiOpen(false);
    setAiError(null);
    haptics.impact();
    return true;
  };

  /**
   * The AI ingredient sheet.
   *
   * The cook pastes a recipe (from a chat, a website, a photo of a cookbook)
   * and the agent transcribes it into the ingredient rows — name and amount
   * kept apart, exactly as written. The server runs the extraction with a
   * no-invention prompt, so a quantity is never guessed.
   */
  const extractWithAi = async () => {
    const text = aiText.trim();
    if (!text || aiBusy) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const chat = await createChat('Recipe ingredient extraction');
      const res = await sendChatMessage(
        chat.id,
        `EXTRACT_RECIPE: Extract this recipe into ingredients and steps.\n\n${text}`,
      );
      const captured: { proposal: ChatProposal | null } = { proposal: null };
      const result = await readChatStream(res, {
        onProposal: (proposal) => { captured.proposal = proposal; },
      });
      if (result.error) throw new Error(result.error);
      const draft = captured.proposal?.recipe;
      const list = draft?.ingredients ?? [];
      if (!list.length) {
        setAiError(translateLiteral('Uneats could not turn that into a recipe. You can read the pasted lines directly instead.'));
        return;
      }
      const rows = list.map((ing) =>
        makeIngredientRow({
          name: ing.name ?? '',
          quantity: ing.quantity != null ? String(ing.quantity) : '',
          unit: ing.unit ?? '',
        }),
      );
      setIngredients(rows);
      if (draft?.title && !title.trim()) setTitle(draft.title);
      if (draft?.steps?.length && !methodText.trim()) {
        setMethodText(draft.steps.map((step) => step.text).join('\n'));
      }
      if (draft?.servings) setServings(draft.servings);
      setAiText('');
      setAiOpen(false);
      haptics.impact();
    } catch (e) {
      // Keep the pasted text so retry is one tap, and never leave the cook with
      // a bare provider string: the error names what happened and the local
      // reader stays available underneath.
      setAiError(errorMessage(e));
    } finally {
      setAiBusy(false);
    }
  };

  // FR-1.5 cover photo: picked from the library → POST /recipes/media → coverUrl.
  const pickCover = async () => {
    try {
      const mod = await import('expo-image-picker').catch(() => null);
      if (!mod?.launchImageLibraryAsync) {
        setError('Photo picker is unavailable in this build.');
        return;
      }
      const perm = await mod.requestMediaLibraryPermissionsAsync?.();
      if (perm && !perm.granted) return;
      const res = await mod.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.6 });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const uri = res.assets[0].uri;
      setCoverUri(uri);
      setUploading(true);
      try {
        const up = await uploadStepMedia(uri);
        setCoverUrl(up.url);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setUploading(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Picker failed');
    }
  };

  // FR-1.5: restore an unfinished new-recipe draft (autosaved below).
  useEffect(() => {
    if (editId) return;
    void (async () => {
      const raw = await storageGet('uneats.recipeDraft').catch(() => null);
      if (!raw) return;
      try {
        const d = JSON.parse(raw) as Record<string, unknown>;
        if (typeof d.title === 'string') setTitle(d.title);
        if (typeof d.description === 'string') setDescription(d.description);
        if (Array.isArray(d.ingredients)) {
          const rows = (d.ingredients as Array<{ name?: string; quantity?: string; unit?: string }>)
            .filter((row) => row && typeof row.name === 'string')
            .map((row) => makeIngredientRow({ name: row.name ?? '', quantity: row.quantity ?? '', unit: row.unit ?? '' }));
          if (rows.length) setIngredients(rows);
        } else if (typeof d.ingredientsText === 'string') {
          // A draft written by an older build kept the ingredients as one
          // paragraph — migrate it into rows rather than losing it.
          const legacy = parseIngredientLines(d.ingredientsText).map((line) => makeIngredientRow({ name: line.name }));
          if (legacy.length) setIngredients(legacy);
        }
        if (typeof d.methodText === 'string') setMethodText(d.methodText);
        if (typeof d.notes === 'string') setNotes(d.notes);
        if (typeof d.cuisine === 'string') setCuisine(d.cuisine);
        if (typeof d.servings === 'number') setServings(d.servings);
        if (typeof d.prepMinutes === 'string') setPrepMinutes(d.prepMinutes);
        if (typeof d.cookMinutes === 'string') setCookMinutes(d.cookMinutes);
        if (Array.isArray(d.dietTags)) setDietTags(d.dietTags.filter((x): x is string => typeof x === 'string'));
        if (typeof d.coverUrl === 'string') setCoverUrl(d.coverUrl);
        if (d.timers && typeof d.timers === 'object') setTimers(d.timers as Record<number, string>);
        if (d.stepMedia && typeof d.stepMedia === 'object') setStepMedia(d.stepMedia as Record<number, string>);
        setDraftRestored(true);
      } catch { /* corrupt draft is ignored */ }
    })();
  }, [editId]);

  // Debounced autosave so a backgrounded app never loses a half-written recipe.
  useEffect(() => {
    if (isEdit) return;
    if (!title.trim() && !ingredients.some((row) => row.name.trim()) && !methodText.trim()) return;
    const handle = setTimeout(() => {
      void storageSet('uneats.recipeDraft', JSON.stringify({
        title, description, servings, prepMinutes, cookMinutes, cuisine,
        ingredients: ingredients.map((row) => ({ name: row.name, quantity: row.quantity, unit: row.unit })),
        methodText, notes, dietTags, coverUrl, timers, stepMedia,
      }));
    }, 800);
    return () => clearTimeout(handle);
  }, [isEdit, title, description, servings, prepMinutes, cookMinutes, cuisine, ingredients, methodText, notes, dietTags, coverUrl, timers, stepMedia]);

  const pickStepPhoto = async (index: number) => {
    try {
      const mod = await import('expo-image-picker').catch(() => null);
      if (!mod?.launchImageLibraryAsync) { setError('Photo picker is unavailable in this build.'); return; }
      const perm = await mod.requestMediaLibraryPermissionsAsync?.();
      if (perm && !perm.granted) return;
      const res = await mod.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.6 });
      const uri = res.canceled ? null : res.assets?.[0]?.uri;
      if (!uri) return;
      setMediaBusy(index);
      const up = await uploadStepMedia(uri);
      setStepMedia((prev) => ({ ...prev, [index]: up.url }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setMediaBusy(null);
    }
  };

  const importLink = async () => {
    const url = link.trim();
    if (!url) return;
    setError(null);
    setImportState('working');
    setImportNote('Queued for extraction');
    try {
      const jobs = await listImports('processing');
      const queued = await listImports('queued');
      const ready = await listImports('ready');
      const latest = ready.data?.[0] ?? jobs.data?.[0] ?? queued.data?.[0];
      if (latest?.recipeId) {
        setImportState('ready');
        setImportNote('Recipe extracted — opening it now');
        router.push(`/recipe/${latest.recipeId}`);
        return;
      }
      if (latest?.needsReview) {
        setImportState('needs_review');
        setImportNote('Extracted but needs a quick check. Open Imports to review.');
        return;
      }
      setImportState('failed');
      setImportNote('No extraction job found yet. Share the link to Uneats from the source app to import it.');
    } catch (e) {
      setImportState('failed');
      setError(errorMessage(e));
    }
  };

  const save = async () => {
    // A double tap on Save must not create two recipes.
    if (saving) return;
    // A sealed recipe whose vault could not be opened has no `sealedEdit`; the
    // plaintext PATCH would be rejected server-side (VAULT_RECIPE_LOCKED), so
    // say why here instead of failing on Save.
    if (isEdit && editId && vaultWasEncrypted && !sealedEdit) {
      Alert.alert(t('recipe.vaultLockedTitle'), translateLiteral('Unlock your vault first, then edit this sealed recipe.'));
      return;
    }
    const ingredientsPayload = parseIngredients();
    const steps = parseLines(methodText).map((text, i) => {
      const timerMin = Number(timers[i]);
      return {
        position: i + 1,
        text,
        ...(stepMedia[i] ? { mediaUrl: stepMedia[i] } : {}),
        ...(Number.isFinite(timerMin) && timerMin > 0 ? { timerMinutes: Math.round(timerMin) } : {}),
      };
    });
    // Every missing piece is reported at once, on the form, next to the field
    // that needs it. A bare Alert (or a silent return) left the cook on the
    // same screen with no idea which field was holding the save back.
    const missing: { title: boolean; ingredients: boolean; steps: boolean } = {
      title: !title.trim(),
      ingredients: ingredientsPayload.length === 0,
      steps: steps.length === 0,
    };
    setSaveIssues(missing);
    if (missing.title || missing.ingredients || missing.steps) {
      const what = [missing.title ? translateLiteral('a title') : null, missing.ingredients ? translateLiteral('one ingredient') : null, missing.steps ? translateLiteral('one step') : null].filter(Boolean).join(', ');
      Alert.alert(translateLiteral('Almost there'), `${translateLiteral('This recipe still needs')} ${what}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        servings,
        ...(Number(prepMinutes) > 0 ? { prepMinutes: Math.round(Number(prepMinutes)) } : {}),
        ...(Number(cookMinutes) > 0 ? { cookMinutes: Math.round(Number(cookMinutes)) } : {}),
        ...(cuisine.trim() ? { cuisine: cuisine.trim().toLowerCase() } : {}),
        ingredients: ingredientsPayload,
        steps,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        dietTags,
        ...(coverUrl ? { coverUrl } : {}),
        source: { type: 'manual' as const },
        tags: [],
        vaultEncrypted: false,
      };
      if (isEdit && editId && sealedEdit) {
        // Vault recipe: decrypt → edit → RE-SEAL on-device. PATCH is rejected
        // server-side (VAULT_RECIPE_LOCKED) because a plaintext PATCH would
        // re-introduce plaintext columns the vault wiped. The client seals the
        // full edited snapshot (history preserved from the decrypted archive)
        // under a fresh RCK and commits it with a concurrency token computed
        // over the PRE-EDIT ciphertext — the server verifies that token with
        // hashed ciphertext only, so no plaintext and no lost-update race.
        const [{ api }, secureStore] = await Promise.all([import('@/lib/client'), import('expo-secure-store')]);
        const dek = await loadAccountDek({ api, secureStore });
        if (!dek) throw new Error(t('recipe.vaultLockedTitle'));
        const recipeRowPre = sealedEdit.baseSnapshot.recipe as Record<string, unknown>;
        const snapshot: Record<string, unknown> = {
          ...sealedEdit.baseSnapshot,
          recipe: {
            ...recipeRowPre,
            title: title.trim(),
            servings: String(servings),
            cuisine: cuisine.trim() ? cuisine.trim().toLowerCase() : recipeRowPre.cuisine ?? null,
            course: recipeRowPre.course ?? null,
            prep_minutes: Number(prepMinutes) > 0 ? Math.round(Number(prepMinutes)) : recipeRowPre.prep_minutes ?? null,
            cook_minutes: Number(cookMinutes) > 0 ? Math.round(Number(cookMinutes)) : recipeRowPre.cook_minutes ?? null,
            body: {
              ...((recipeRowPre.body as Record<string, unknown> | null) ?? {}),
              description: description.trim() || null,
              notes: notes.trim() || null,
              dietTags: dietTags.length ? dietTags : [],
            },
          },
          ingredients: ingredientsPayload.map((i, idx) => ({
            name: i.name,
            quantity: i.quantity ?? null,
            unit: i.unit ?? null,
            group_header: null,
            line_order: idx + 1,
            recipe_id: editId,
          })),
          steps: steps.map((st) => ({
            step_order: st.position,
            text: st.text,
            timer_seconds: st.timerMinutes ? Math.round(st.timerMinutes * 60) : null,
            media_url: st.mediaUrl ?? null,
            recipe_id: editId,
          })),
        };
        const sealed = await Crypto.sealRecipeBody(JSON.stringify(snapshot), dek);
        const token = await Crypto.sha256Hex(`${sealedEdit.priorCiphertextB64}\n${sealedEdit.priorWrappedRckB64}`);
        const titleSealedB64 = await Crypto.encryptWithRck(title.trim(), sealed.rckB64);
        await resealRecipe({
          id: editId,
          archiveCiphertextB64: sealed.bodyCiphertextB64,
          wrappedArchiveKeyB64: sealed.wrappedRckB64,
          titleCiphertextB64: titleSealedB64,
          token,
        });
        router.replace(`/recipe/${editId}`);
      } else if (isEdit && editId) {
        // A recipe opened through the vault path re-seals above. This branch
        // only runs for a plaintext recipe, but the flag follows what the
        // recipe WAS: sending `false` over a sealed one would wipe its
        // ciphertext columns server-side and leave an empty shell.
        await updateRecipe(editId, { ...payload, vaultEncrypted: vaultWasEncrypted });
        router.replace(`/recipe/${editId}`);
      } else {
        const created = await createRecipe(payload);
        await storageSet('uneats.recipeDraft', '');
        // The recipe is saved by now: a folder that fails must not lose it or
        // invite a second Save, so say so and carry on to the recipe.
        try {
          for (const folderId of folderIds) await bulkRecipes([created.id], 'addToCollection', folderId);
        } catch (e) {
          Alert.alert(t('library.savedNotFiled'), errorMessage(e));
        }
        // Open the saved recipe. `replace` swaps the editor out of the stack,
        // so Back from the recipe goes to where the cook came from (library or
        // home) instead of to a form they already finished.
        router.replace(`/recipe/${created.id}`);
      }
    } catch (e) {
      const message = errorMessage(e);
      setError(message);
      // A failed save must never be a quiet line in the middle of the form:
      // the cook pressed Save and is owed an answer.
      Alert.alert(translateLiteral('Could not save this recipe'), message);
    } finally {
      setSaving(false);
    }
  };

  // The edit form must not render before the recipe is hydrated: typing while
  // fetchRecipe() was still in flight let the async setTitle() overwrite the
  // user's text (found by the browser E2E — PATCH round-tripped 200 with the
  // OLD title because hydration landed after the field was filled).
  if (isEdit && hydrating) {
    return <Screen topInset={false}><UneatsTopBar /><LoadingLine label="Loading recipe…" /></Screen>;
  }

  const toggleDiet = (tag: string) =>
    setDietTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const stepCount = parseLines(methodText).length;

  return (
    <View style={styles.root}>
    <Screen topInset={false}>
      <UneatsTopBar />
      <Reveal>
        <AppText variant="title" accessibilityRole="header">{isEdit ? t('recipe.editRecipe') : t('library.addRecipe')}</AppText>
      </Reveal>

      {vaultLock ? (
        <View style={{ marginBottom: spacing[3] }}>
          <Card style={{ gap: spacing[2], padding: spacing[4] }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
              <Icon name="lock" size={18} color={theme.warning} />
              <AppText variant="title">{t('recipe.vaultLockedTitle')}</AppText>
            </View>
            {vaultLock !== 'corrupt' ? (
              <Button label={t('recipe.vaultRestoreAction')} variant="outline" onPress={() => router.push('/(auth)/vault-recover')} />
            ) : (
              <Meta>{t('vault.unrecoverableCopy')}</Meta>
            )}
          </Card>
        </View>
      ) : null}

      {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}

      {/* ── The recipe's own header ──────────────────────────────────────
          Built to read like the recipe it will become: the picture on top,
          the name written large underneath it, then one line about it. The
          photo is optional and never blocks the name. What qualifies the dish
          (servings, times, cuisine, diet) follows directly. */}
      <Reveal index={1} style={styles.section}>
        <View style={[styles.identity, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Pressable
            onPress={() => { void pickCover(); }}
            accessibilityRole="button"
            accessibilityLabel="Choose cover photo"
            style={[styles.coverPick, { backgroundColor: theme.surfaceMuted }]}
          >
            {coverUri || coverUrl ? (
              <Image
                source={{ uri: coverUri ?? coverUrl ?? undefined }}
                style={StyleSheet.absoluteFill}
                accessibilityIgnoresInvertColors
                accessibilityLabel="Recipe cover photo"
              />
            ) : null}
            {/* A chip, so the words stay readable over any photograph. */}
            <View style={[styles.coverChip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Icon name="camera" size={18} color={theme.text} />
              <AppText variant="captionStrong">
                {uploading ? t('recipe.coverUploading') : coverUri || coverUrl ? t('recipe.coverChange') : t('recipe.coverAdd')}
              </AppText>
            </View>
          </Pressable>
          <View style={styles.identityText}>
            <Input
              bare
              placeholder="Recipe name"
              value={title}
              onChangeText={(v) => { setTitle(v); if (v.trim()) setSaveIssues((s) => ({ ...s, title: false })); }}
              accessibilityLabel="Recipe title"
              error={saveIssues.title ? 'A recipe needs a title' : undefined}
              style={styles.titleInput}
              inputStyle={typeScale.title}
            />
            <Input bare placeholder="Short description" value={description} onChangeText={setDescription} multiline multilineHeight={64} accessibilityLabel="Description" />
          </View>
        </View>
        {/* Three equal columns: each field is a flex:1 wrapper, so the row
            divides evenly instead of by placeholder width. */}
        <View style={styles.inlineRow}>
          <Input placeholder="Servings" value={String(servings)} onChangeText={(v) => setServings(Math.max(1, Number(v) || 1))} keyboardType="numeric" accessibilityLabel="Servings" style={styles.third} />
          <Input placeholder="Prep min" value={prepMinutes} onChangeText={setPrepMinutes} keyboardType="numeric" accessibilityLabel="Prep minutes" style={styles.third} />
          <Input placeholder="Cook min" value={cookMinutes} onChangeText={setCookMinutes} keyboardType="numeric" accessibilityLabel="Cook minutes" style={styles.third} />
        </View>
        <Input placeholder="Cuisine (e.g. north indian, thai)" value={cuisine} onChangeText={setCuisine} autoCapitalize="none" accessibilityLabel="Cuisine" />
        {/* Selected is a filled ink plate with white type — the same
            "selected" grammar as Tag, so a diet tag never needs a hue. */}
        <View style={styles.tagRow}>
          {DIET_TAGS.map((t) => {
            const on = dietTags.includes(t);
            return (
              <MotionPressable
                key={t}
                onPress={() => { haptics.selection(); toggleDiet(t); }}
                accessibilityRole="button"
                accessibilityLabel={`Diet tag ${t}`}
                accessibilityState={{ selected: on }}
                style={[
                  styles.dietTag,
                  { borderColor: on ? theme.ink : theme.border, backgroundColor: on ? theme.ink : theme.surface },
                ]}
              >
                {on ? <Icon name="check" size={14} color={theme.onInverseSurface} /> : null}
                <AppText variant="caption" style={{ color: on ? theme.onInverseSurface : theme.textSecondary }}>{t}</AppText>
              </MotionPressable>
            );
          })}
        </View>
      </Reveal>

      {/* ── Ingredients, directly under the name ──────────────────────────
          One ingredient is open at a time, with a label on each field. The
          rest are one line each — unit glyph, name, amount — so a long list
          can be read and checked at a glance. */}
      <Reveal index={2} style={styles.section}>
        <Card style={styles.detailsCard}>
          <View style={styles.ingredientHead}>
            <SectionHeader title="Ingredients" />
            <IconButton name="plus" label="Add ingredient" onPress={addIngredient} tone="action" />
          </View>
          {saveIssues.ingredients ? (
            <AppText variant="caption" style={{ color: theme.error }}>Add at least one ingredient with a name.</AppText>
          ) : null}
          <View>
            {ingredients.map((row, i) => {
              const linked = Boolean(row.ingredientId);
              const open = openId === row.id;
              const amount = [row.quantity.trim(), row.unit.trim()].filter(Boolean).join(' ');
              const divider = i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border };
              if (!open) {
                return (
                  <View key={row.id} style={[styles.summaryRow, divider]}>
                    <Pressable
                      onPress={() => openIngredient(row.id)}
                      accessibilityRole="button"
                      accessibilityLabel={row.name.trim()
                        ? [t('recipe.ingredientEdit', { name: row.name.trim() }), amount].filter(Boolean).join(', ')
                        : t('recipe.ingredientNeedsName')}
                      style={styles.summaryPress}
                    >
                      <View style={[styles.unitTile, { backgroundColor: theme.surfaceMuted }]}>
                        <UnitIcon unit={row.unit.trim() || 'pcs'} size={20} color={theme.text} />
                      </View>
                      <View style={styles.summaryCopy}>
                        <AppText variant="titleMedium" numberOfLines={2} style={row.name.trim() ? undefined : { color: theme.textSecondary }}>
                          {row.name.trim() || t('recipe.ingredientNeedsName')}
                        </AppText>
                        {amount ? <AppText variant="caption" tone="secondary" tabular>{amount}</AppText> : null}
                      </View>
                      {linked ? <Icon name="circle-check" size={18} color={theme.successText} /> : null}
                    </Pressable>
                    <IconButton name="x" label="Remove ingredient" onPress={() => removeIngredient(row.id)} />
                  </View>
                );
              }
              return (
                <View key={row.id} style={[styles.openRow, { borderColor: theme.primary, backgroundColor: theme.surface }]}>
                  <Input
                    label="Ingredient"
                    placeholder="Ingredient name"
                    value={row.name}
                    onChangeText={(v) => updateIngredient(row.id, { name: v })}
                    accessibilityLabel="Ingredient name"
                    autoFocus={justAdded.current === row.id}
                    returnKeyType="done"
                    onSubmitEditing={closeIngredient}
                  />
                  <View style={styles.ingredientAmounts}>
                    <QuantityField
                      label={t('recipe.ingredientAmount')}
                      value={row.quantity}
                      onChange={(v) => updateIngredient(row.id, { quantity: v })}
                      accessibilityLabel="Quantity (e.g. 2, 1/2)"
                      style={styles.ingredientQty}
                    />
                    <View style={styles.ingredientUnit}>
                      <UnitPicker
                        label="Unit"
                        value={row.unit}
                        onChange={(v) => updateIngredient(row.id, { unit: v })}
                        accessibilityLabel="Unit (g, cup, tbsp)"
                        placeholder="Unit"
                      />
                    </View>
                  </View>
                  {/* FR-9.3 — link the line to the canonical ingredient. The
                      chosen entry is the one with allergens + nutrition +
                      unit conversion behind it. */}
                  <Pressable
                    onPress={() => {
                      setPickerOpenFor(pickerOpenFor === row.id ? null : row.id);
                      setPickerQuery(row.name.trim());
                      setSuggestions([]);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('recipe.searchCanonical')}
                    accessibilityState={{ selected: linked, expanded: pickerOpenFor === row.id }}
                    style={styles.matchRow}
                  >
                    <Icon name={linked ? 'circle-check' : 'search'} size={18} color={linked ? theme.successText : theme.textSecondary} />
                    <AppText variant="captionStrong" style={{ color: linked ? theme.successText : theme.textSecondary }}>
                      {linked ? t('recipe.ingredientMatched') : t('recipe.ingredientMatch')}
                    </AppText>
                  </Pressable>
                  {pickerOpenFor === row.id ? (
                    <View style={[styles.pickerPanel, { borderColor: theme.border }]}>
                      <TextInput
                        value={pickerQuery}
                        onChangeText={setPickerQuery}
                        placeholder={t('recipe.searchCanonical')}
                        placeholderTextColor={theme.textSecondary}
                        autoCapitalize="none"
                        autoCorrect={false}
                        accessibilityLabel={t('recipe.searchCanonical')}
                        style={[{ fontFamily: fontFamily.system }, [
                          styles.pickerInput,
                          { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text },
                        ]]}
                      />
                      {suggestions.length === 0 ? (
                        <AppText variant="caption" style={{ color: theme.textSecondary }}>{t('recipe.noCanonicalResults')}</AppText>
                      ) : (
                        suggestions.map((s) => (
                          <Pressable
                            key={s.id}
                            onPress={() => applySuggestion(row.id, s)}
                            accessibilityRole="button"
                            accessibilityLabel={s.name}
                            style={[styles.pickerOption, { borderColor: theme.border }]}
                          >
                            <AppText variant="body">{s.name}</AppText>
                            {s.category ? (
                              <AppText variant="caption" style={{ color: theme.textSecondary }}>{s.category}</AppText>
                            ) : null}
                          </Pressable>
                        ))
                      )}
                    </View>
                  ) : null}
                  <View style={styles.openActions}>
                    <Button label={t('common.remove')} variant="quiet" small hitSlop={4} onPress={() => removeIngredient(row.id)} />
                    <Button label={t('common.done')} variant="outline" small hitSlop={4} onPress={closeIngredient} />
                  </View>
                </View>
              );
            })}
          </View>
          {ingredients.some((row) => row.name.trim()) ? (
            <Button label={t('recipe.ingredientAddNext')} variant="outline" icon={<Icon name="plus" size={18} color={theme.text} />} onPress={addIngredient} />
          ) : null}
        </Card>
      </Reveal>

      {/* ── Method and notes: what to do with the list above. ───────────── */}
      <Reveal index={3} style={styles.section}>
        <Card style={styles.detailsCard}>
          <SectionHeader title={t('recipe.methodAndNotes')} />
          <Input
            placeholder="Method, one step per line"
            value={methodText}
            onChangeText={(v) => { setMethodText(v); if (v.trim()) setSaveIssues((s) => ({ ...s, steps: false })); }}
            multiline
            accessibilityLabel="Method"
            style={styles.method}
            error={saveIssues.steps ? 'Write at least one step (one per line).' : undefined}
          />
          {draftRestored ? <Meta>Draft restored — tap Save to keep it.</Meta> : null}
          {stepCount > 0 ? (
            <View style={styles.timerBlock}>
              <Meta>Timers per step (minutes, optional)</Meta>
              {Array.from({ length: stepCount }, (_, i) => (
                <View key={i} style={styles.inlineRow}>
                  <AppText variant="caption" tone="secondary" style={[styles.stepLabel]}>Step {i + 1}</AppText>
                  <Input
                    placeholder="min"
                    value={timers[i] ?? ''}
                    onChangeText={(v) => setTimers((prev) => ({ ...prev, [i]: v }))}
                    keyboardType="numeric"
                    accessibilityLabel={`Timer for step ${i + 1}`}
                    style={styles.third}
                  />
                  <Pressable
                    onPress={() => void pickStepPhoto(i)}
                    disabled={mediaBusy !== null}
                    accessibilityRole="button"
                    accessibilityLabel={stepMedia[i] ? `Replace photo for step ${i + 1}` : `Add photo for step ${i + 1}`}
                    style={[
                      styles.bulkChip,
                      {
                        borderColor: stepMedia[i] ? theme.inkBorder : theme.border,
                        backgroundColor: stepMedia[i] ? theme.inkSoft : theme.surface,
                        opacity: mediaBusy === i ? 0.5 : 1,
                      },
                    ]}
                  >
                    {stepMedia[i] && mediaBusy !== i ? (
                      <Icon name="check" size={14} color={theme.text} />
                    ) : null}
                    <AppText variant="caption" style={{ color: stepMedia[i] ? theme.text : theme.textSecondary }}>
                      {mediaBusy === i ? '…' : 'Photo'}
                    </AppText>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          <Input placeholder="Notes (optional)" value={notes} onChangeText={setNotes} multiline accessibilityLabel="Notes" style={styles.method} />
        </Card>
      </Reveal>

      {/* ── The source link ──────────────────────────────────────────────
          The same `link` field the cook can also attach while importing:
          one value, one place it lives, edited here or filled by Import. */}
      <Reveal index={4} style={styles.section}>
        <Card>
          <SectionHeader title="Import from a link" />
          <Meta>Social post, blog article or recipe video</Meta>
          <Input
            placeholder="Paste a link"
            value={link}
            onChangeText={setLink}
            autoCapitalize="none"
            accessibilityLabel="Recipe link"
            icon={<Icon name="link" size={18} color={theme.textSecondary} />}
          />
          {/* Not filled: the screen's one filled plate is Save recipe. */}
          <Button label={importState === 'working' ? 'Checking…' : 'Import'} variant="outline" small loading={importState === 'working'} onPress={importLink} hitSlop={4} style={styles.importButton} />
          {importNote ? (
            <View style={[styles.note, { backgroundColor: importState === 'failed' ? theme.errorSoft : theme.surfaceMuted }]}>
              <Icon name={importState === 'failed' ? 'triangle-alert' : 'info'} size={18} color={theme.text} />
              <AppText tone="secondary" variant="caption" style={styles.noteText}>{importNote}</AppText>
            </View>
          ) : null}
        </Card>
      </Reveal>

      {isEdit ? null : <FolderChoice selected={folderIds} onChange={setFolderIds} />}

      {/* The screen's one filled plate. */}
      {/* The screen's ONE save control: the filled plate. The AI sheet fills
          the form instead of saving it, so there is never a second way to
          store the same recipe. */}
      <Button label={saving ? 'Saving…' : t('recipe.saveRecipe')} variant="action" loading={saving} onPress={() => void save()} />
      {/* Room for the floating AI button, so it never covers Save. */}
      <View style={{ height: 72 }} />
    </Screen>

    {/* The AI button: small, bottom right, out of the way of the form. It
        opens a sheet where the cook pastes a recipe and Uneats writes the
        ingredient list for them. */}
    {(
      <MotionPressable
        onPress={() => { haptics.impact(); setAiOpen(true); setAiError(null); }}
        accessibilityRole="button"
        accessibilityLabel={t('recipe.pasteWithAi')}
        style={[
          styles.aiFab,
          { backgroundColor: theme.surface, borderColor: theme.primary },
          elevation(3, theme, theme.mode),
        ]}
      >
        {/* The app's own red on paper, and it says what it does: a bare
            coloured circle read as a chat bot. */}
        <Icon name="text-scan-ai" size={24} color={theme.primary} />
        <AppText variant="captionStrong" style={{ color: theme.primaryText }}>{t('recipe.pasteWithAi')}</AppText>
      </MotionPressable>
    )}

    <Modal
      visible={aiOpen}
      transparent
      animationType="slide"
      onRequestClose={() => setAiOpen(false)}
    >
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.modalScrim} onPress={() => setAiOpen(false)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.sheetHead}>
            <View style={[styles.sheetGlyph, { backgroundColor: theme.primarySoft }]}>
              <Icon name="text-scan-ai" size={24} color={theme.primary} />
            </View>
            <View style={styles.sheetCopy}>
              <AppText variant="titleMedium">{translateLiteral('Paste your recipe here')}</AppText>
              <Meta>{translateLiteral('Paste the recipe text — Uneats reads the ingredients and quantities for you.')}</Meta>
            </View>
          </View>
          <TextInput
            value={aiText}
            onChangeText={setAiText}
            multiline
            placeholder={translateLiteral('Paste your recipe here')}
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel={translateLiteral('Paste your recipe here')}
            style={[
              styles.pasteField,
              { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text },
              locale === 'ta' ? { fontFamily: fontFamily.tamil } : null,
            ]}
          />
          {aiError ? (
            <View style={[styles.aiError, { backgroundColor: theme.errorSoft }]}>
              <Icon name="triangle-alert" size={16} color={theme.error} />
              <AppText variant="caption" style={styles.aiErrorText}>{aiError}</AppText>
            </View>
          ) : null}
          {/* The no-model path is offered whenever the pasted text can be read
              locally — not only after a failure. When the AI is slow, rate
              limited or down, one tap still turns the paste into rows. */}
          {parsePastedRecipe(aiText).ingredients.length > 0 ? (
            <Button
              label={translateLiteral('Read the lines myself')}
              variant="outline"
              small
              hitSlop={4}
              disabled={aiBusy}
              onPress={applyLocalExtraction}
            />
          ) : null}
          <View style={styles.sheetActions}>
            <Button label="Cancel" variant="quiet" small hitSlop={4} onPress={() => setAiOpen(false)} />
            <Button
              label={aiBusy ? translateLiteral('Uneats is reading your recipe…') : translateLiteral('Extract with Uneats')}
              variant="action"
              small
              loading={aiBusy}
              disabled={aiBusy || !aiText.trim()}
              onPress={() => void extractWithAi()}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  section: { gap: spacing[3] },
  // The header plate: photo edge to edge, the words inset beneath it.
  identity: { borderRadius: radius.card, borderWidth: 1, overflow: 'hidden' },
  identityText: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[3], gap: spacing[2] },
  titleInput: { minHeight: 56 },
  coverPick: { height: 168, alignItems: 'center', justifyContent: 'center' },
  coverChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 40, paddingHorizontal: spacing[3], borderRadius: radius.pill, borderWidth: 1,
  },
  // Fields inside a form card share one rhythm; the card's own gap carries it.
  detailsCard: { gap: spacing[3] },
  importButton: { marginTop: spacing[3] },
  // Multiline fields are a floor, not a fixed box: a long method or notes
  // entry grows instead of clipping behind a 96pt window.
  method: { minHeight: 110 },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: spacing[3], padding: spacing[3], borderRadius: radius.control },
  noteText: { flex: 1 },
  ingredientHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  summaryPress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 60, paddingVertical: spacing[2] },
  unitTile: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  summaryCopy: { flex: 1, gap: 2 },
  openRow: { gap: spacing[3], padding: spacing[3], marginVertical: spacing[2], borderWidth: 1, borderRadius: radius.control },
  ingredientAmounts: { flexDirection: 'row', gap: spacing[3] },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 44 },
  openActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing[2] },
  pickerPanel: { gap: spacing[1], paddingTop: spacing[2], borderTopWidth: StyleSheet.hairlineWidth },
  pickerInput: {
    borderWidth: 1, borderRadius: radius.control,
    paddingHorizontal: spacing[3], paddingVertical: spacing[2],
  },
  pickerOption: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing[2], paddingVertical: spacing[2], paddingHorizontal: spacing[2],
    borderBottomWidth: 1,
  },
  ingredientQty: { flex: 1 },
  ingredientUnit: { flex: 1 },
  aiFab: {
    position: 'absolute', right: spacing[5], bottom: 104,
    flexDirection: 'row', gap: spacing[2], height: 48, paddingHorizontal: spacing[4],
    borderRadius: radius.pill, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  modalScrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  sheet: { padding: spacing[5], gap: spacing[3], borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderWidth: 1 },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  sheetGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  sheetCopy: { flex: 1, gap: spacing[1] },
  pasteField: {
    minHeight: 160, borderRadius: radius.control, borderWidth: 1,
    padding: spacing[3], textAlignVertical: 'top', ...typeScale.body,
  },
  aiError: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2], padding: spacing[3], borderRadius: radius.control },
  aiErrorText: { flex: 1 },
  sheetActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing[3] },
  inlineRow: { flexDirection: 'row', gap: spacing[2] },
  third: { flex: 1 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  dietTag: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1 },
  stepLabel: { width: 64, textAlignVertical: 'center' },
  timerBlock: { gap: spacing[2] },
  bulkChip: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1, justifyContent: 'center' },
});
