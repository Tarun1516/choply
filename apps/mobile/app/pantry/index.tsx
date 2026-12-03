// Pantry (FR-8.2): status views — in stock / missing / run out / expired / expiring.
//
// Presentation — "Paper & Ink". A ledger of items: a display heading with the one
// filled action beside it, a rail of status filters, then one flush plate per
// item carrying a value-ranked status pill. Nothing here is coloured: the pill's
// tone ranks severity (filled ink → tint + rule → quiet fill → outline) and its
// glyph names the state.
import { useCallback, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Alert, Pressable } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';

import ChoplyTopBar from '@/components/ChoplyTopBar';
import { listPantry, consumePantry, type PantryItem, type PantryView } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation, gradientDirections, gradients } from '@/lib/theme/surfaces';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import Icon, { type IconName } from '@/components/Icon';
import { StatusPill, Meta } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

const VIEWS: Array<{ key: PantryView; labelKey: 'inStock' | 'missing' | 'runOut' | 'expired' | 'expiring' }> = [
  { key: 'in_stock', labelKey: 'inStock' },
  { key: 'missing', labelKey: 'missing' },
  { key: 'run_out', labelKey: 'runOut' },
  { key: 'expired', labelKey: 'expired' },
  { key: 'expiring', labelKey: 'expiring' },
];

/** Severity as a rank of value, never a hue: filled ink is the loudest state. */
function statusPill(status: string): { icon: IconName; tone: 'neutral' | 'ok' | 'warn' | 'bad' } {
  switch (status) {
    case 'expired': return { icon: 'octagon-alert', tone: 'bad' };
    case 'expiring': return { icon: 'triangle-alert', tone: 'warn' };
    case 'run_out': return { icon: 'circle-minus', tone: 'neutral' };
    case 'missing': return { icon: 'circle', tone: 'neutral' };
    default: return { icon: 'circle-check', tone: 'ok' };
  }
}

export default function PantryScreen() {
  const theme = useTheme();
  const [view, setView] = useState<PantryView>('in_stock');
  const [items, setItems] = useState<PantryItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // First paint is a skeleton, not an empty state: an empty ledger and a ledger
  // that has not arrived yet must not look the same.
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (v: PantryView = view) => {
    try {
      const res = await listPantry(v);
      setItems(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [view]);

  // Previously nothing called load() on mount, so /pantry always rendered the
  // empty state, and returning from /pantry/add never refreshed the list. Load
  // on every focus (initial mount + back-navigation).
  useFocusEffect(useCallback(() => { void load(view); }, [load, view]));

  const consume = useCallback((item: PantryItem) => {
    Alert.alert(t('pantry.consumeTitle', { name: item.name }), t('pantry.consumeBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('pantry.consumeAction'),
        onPress: async () => {
          try {
            await consumePantry(item.id, 1, item.quantity.unit || 'g');
            void load();
          } catch (e) {
            Alert.alert(t('pantry.couldNotConsume'), e instanceof Error ? e.message : t('library.unknownError'));
          }
        },
      },
    ]);
  }, [load]);

  const activeLabel = VIEWS.find((v) => v.key === view)?.labelKey;
  const summary = `${items.length} ${items.length === 1 ? 'item' : 'items'}${activeLabel ? `  ·  ${t(`pantry.${activeLabel}` as const)}` : ''}`;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <FlatList
        style={styles.root}
        contentContainerStyle={[styles.content, { paddingTop: spacing[3] }]}
        data={items}
        keyExtractor={(i) => i.id}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={styles.header}>
            <Reveal>
              <View style={styles.titleRow}>
                <View style={styles.titleCopy}>
                  <AppText variant="display">{t('pantry.title')}</AppText>
                  {items.length > 0 ? <Meta tabular>{summary}</Meta> : null}
                </View>
                <Button label={t('pantry.addButton')} accessibilityLabel={t('pantry.addItem')} small onPress={() => router.push('/pantry/add')} />
              </View>
            </Reveal>

            <Reveal index={1}>
              <View style={styles.viewRow}>
                {VIEWS.map((v) => (
                  <Tag
                    key={v.key}
                    label={t(`pantry.${v.labelKey}` as const)}
                    selected={view === v.key}
                    onPress={() => { setView(v.key); void load(v.key); }}
                  />
                ))}
              </View>
            </Reveal>

            {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
            {loading && items.length === 0 ? <SkeletonList rows={4} /> : null}
          </View>
        }
        ListEmptyComponent={
          error || loading ? null : <EmptyState image={Illustrations.pantryEmpty} title={t('pantry.nothingHere')} />
        }
        renderItem={({ item, index }) => {
          const pill = statusPill(item.status);
          return (
            <Reveal index={index} distance={8}>
              <MotionPressable
                onPress={() => { haptics.selection(); router.push(`/pantry/item/${item.id}`); }}
                onLongPress={() => { haptics.impact(); consume(item); }}
                accessibilityRole="button"
                accessibilityLabel={`${item.name} — ${item.status.replace('_', ' ')}`}
                style={[
                  styles.row,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                  elevation(1, theme, theme.mode),
                ]}
              >
                <View style={styles.rowCopy}>
                  <AppText variant="titleMedium" numberOfLines={1}>{item.name}</AppText>
                  <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>
                    {item.quantity.value} {item.quantity.unit}{item.expiryDate ? ` · ${t('pantry.expiryShort', { date: item.expiryDate })}` : ''}
                  </AppText>
                </View>
                <StatusPill icon={pill.icon} label={item.status.replace('_', ' ')} tone={pill.tone} />
              </MotionPressable>
            </Reveal>
          );
        }}
        ListFooterComponent={
          items.length > 0 ? (
            <Pressable
              onPress={() => router.push('/pantry/add')}
              accessibilityRole="button"
              accessibilityLabel={t('pantry.addItem')}
              style={styles.footerAction}
            >
              <Icon name="plus" size={18} color={theme.textSecondary} />
              <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('pantry.addItem')}</AppText>
            </Pressable>
          ) : null
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}
            tintColor={theme.primary}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: spacing[4], paddingBottom: 108, gap: spacing[3] },
  header: { gap: spacing[6] },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: spacing[1] },
  viewRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingVertical: spacing[3],
    borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  rowCopy: { flex: 1, gap: spacing[1] },
  footerAction: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2],
    minHeight: 44, marginTop: spacing[2],
  },
});
