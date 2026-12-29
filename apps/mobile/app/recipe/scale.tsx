// Servings scaler (FR-10.2 / FR-10.3).
//
// The spec gives scaling its own screen ("Scale servings" on a recipe). The
// functionality existed inside the recipe detail page and the kitchen-agent
// sheet, but a cook scaling a dish for guests needs a focused view: the
// target servings, the rescaled quantities WITH the arithmetic, the pan/time
// notes the server computed, and (AI Pro+) the batch count for bulk cooks.
//
// Presentation: "Paper & Ink" — a ledger. Quantity in a quiet chip, name on
// the left, the arithmetic on the right, so every number shows its working.
import React, { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Chip from '@/components/Chip';
import Input from '@/components/Input';
import QuantityStepper from '@/components/QuantityStepper';
import { Screen, SectionHeader, Meta } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import UnitIcon from '@/components/UnitIcon';
import { fetchRecipe, scaleRecipe, type RecipeDetail } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';
import Reveal from '@/lib/motion/Reveal';

interface ScaledLine {
  name: string;
  quantity?: number | null;
  unit?: string | null;
}

function formatQty(q: number | null | undefined): string {
  if (q === null || q === undefined) return '';
  if (Number.isInteger(q)) return String(q);
  return q.toFixed(2).replace(/\.?0+$/, '');
}

export default function RecipeScaleScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [recipe, setRecipe] = useState<RecipeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState(4);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<ScaledLine[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [batches, setBatches] = useState<number | null>(null);
  const [baseServings, setBaseServings] = useState(2);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const r = await fetchRecipe(id);
      setRecipe(r);
      const base = r.servings ?? 2;
      setBaseServings(base);
      setTarget(base);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async (servings: number) => {
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      const res = await scaleRecipe(id, servings);
      setLines(res.ingredients ?? []);
      setNotes(res.notes ?? []);
      setBatches(res.batches ?? null);
    } catch (e) {
      setError(errorMessage(e));
      setLines(null);
      setNotes([]);
      setBatches(null);
    } finally {
      setBusy(false);
    }
  }, [id]);

  // Scale immediately on arrival so the screen is never an empty shell.
  useEffect(() => {
    if (recipe && target === baseServings) void run(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe?.id]);

  if (loading) return <Screen topInset={false}><UneatsTopBar /><LoadingLine label="Loading recipe…" /></Screen>;
  if (error && !recipe) return <Screen topInset={false}><UneatsTopBar /><LoadError message={error} onRetry={load} /></Screen>;
  if (!recipe) return <Screen topInset={false}><UneatsTopBar /><LoadError message={t('errors.unknown')} onRetry={load} /></Screen>;

  const factor = baseServings > 0 ? target / baseServings : 1;

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <Reveal>
        <View style={{ gap: spacing[1], marginBottom: spacing[4] }}>
          <AppText variant="display">{t('recipe.scale')}</AppText>
          <AppText variant="body" style={{ color: theme.textSecondary }}>{recipe.title}</AppText>
        </View>
      </Reveal>

      <Card style={{ gap: spacing[3], marginBottom: spacing[3] }}>
        <SectionHeader title={t('recipe.scaleFromTo', { current: String(baseServings) })} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[3], flexWrap: 'wrap' }}>
          <QuantityStepper
            value={target}
            onChange={(v) => { setTarget(v); void run(v); }}
            min={1}
            max={200}
            accessibilityLabel={t('calendar.servingsLabel')}
          />
          <Meta>{t('recipe.scaleFactor', { factor: factor.toFixed(2).replace(/\.?0+$/, '') })}</Meta>
        </View>
        <View style={styles.chipWrap}>
          {[2, 4, 6, 8, 12, 20].map((n) => (
            <Chip
              key={n}
              label={String(n)}
              selected={target === n}
              onPress={() => { setTarget(n); void run(n); }}
            />
          ))}
        </View>
      </Card>

      {error ? <LoadError message={error} onRetry={() => void run(target)} /> : null}

      {busy && !lines ? <LoadingLine label={t('common.loading')} /> : null}

      {lines ? (
        <Card style={{ gap: spacing[2] }}>
          <SectionHeader title={t('recipe.ingredients')} />
          {lines.map((line, i) => (
            <View key={`${line.name}-${i}`} style={[styles.row, { borderColor: theme.border }]}>
              <AppText variant="body" style={{ flex: 1 }}>{line.name}</AppText>
              <View style={styles.qtyChip}>
                <UnitIcon unit={line.unit} size={14} />
                <AppText variant="caption" tabular>
                  {[formatQty(line.quantity), line.unit ?? ''].filter(Boolean).join(' ') || '—'}
                </AppText>
              </View>
            </View>
          ))}
          {batches !== null && batches > 1 ? (
            <Meta>{t('recipe.scaleBatches')}: {String(batches)}</Meta>
          ) : null}
          {notes.map((n) => (
            <AppText key={n} variant="caption" style={{ color: theme.warning }}>{n}</AppText>
          ))}
        </Card>
      ) : null}

      <View style={{ marginTop: spacing[4], gap: spacing[2] }}>
        <Button label={t('common.back')} variant="outline" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  qtyChip: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    borderRadius: radius.control,
    backgroundColor: 'transparent',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(128,128,128,0.4)',
    minWidth: 72,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
