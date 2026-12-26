// Pantry (FR-8.2): stock, quality and expiry in one place.
//
// Presentation — "Paper & Ink". Scan and add rest above the dock (PantryActions),
// with one status line under the display
// heading, and one quiet nudge when something is about to spoil. Each item is
// its own level-1 plate rather than a ruled row inside a bigger card: a pantry
// is a ledger of individual things, and an item that can be opened should look
// separate from its neighbours.
//
// Nothing carries meaning by colour — the pill on each row is icon + word, and
// its tone is a rank of value (filled ink / tint + rule / quiet fill / outline).
import React, { useCallback, useState } from 'react';
import { View, StyleSheet, RefreshControl, Pressable, Modal } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Tag from '@/components/Tag';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import { Screen, SectionHeader, StatusPill, Meta } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import OfflineBanner from '@/components/OfflineBanner';
import UnitPicker from '@/components/UnitPicker';
import QuantityField from '@/components/QuantityField';
import DateField from '@/components/DateField';
import { parseDateInput } from '@/lib/dateInput';
import { parseQuantityValue } from '@/lib/recipeDraft';
import { t } from '@/lib/i18n';
import { listPantry, addPantryItem, type PantryItem, type PantryView } from '@/lib/endpoints';
import { useOfflineEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import EmptyState from '@/components/EmptyState';
import UnitIcon from '@/components/UnitIcon';
import PantryActions, { PANTRY_ACTIONS_CLEARANCE } from '@/components/pantry/PantryActions';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { Illustrations } from '@/lib/illustrations';

const LOCATION_LABELS = { fridge: 'Fridge', pantry: 'Pantry', freezer: 'Freezer' } as const;

const FILTERS: Array<{ key: PantryView; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'expiring', label: 'Expiring soon' },
  { key: 'expired', label: 'Expired' },
  { key: 'missing', label: 'Run out' },
];

function daysLeft(iso: string | null): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
}

export default function PantryScreen() {
  const theme = useTheme();
  const [filter, setFilter] = useState<PantryView>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const load = useCallback(() => listPantry(filter), [filter]);
  // FR-1.8: a cook checking stock in a dead-zone gets their last snapshot.
  const { data, loading, error, retry, stale, cachedAt } = useOfflineEndpoint(`pantry:${filter}`, load, [filter]);
  const items = (data?.data ?? []) as PantryItem[];
  const expiring = items.filter((i) => { const d = daysLeft(i.expiryDate); return d != null && d >= 0 && d <= 3; }).length;
  const expired = items.filter((i) => i.status === 'expired').length;

  /** The quiet status line under the heading: three facts, no badge noise. */
  const summary = items.length === 0
    ? 'Stock, quality and expiry in one place'
    : [
        `${items.length} ${items.length === 1 ? 'item' : 'items'}`,
        expiring > 0 ? `${expiring} expiring` : null,
        expired > 0 ? `${expired} expired` : null,
      ].filter(Boolean).join(', ');

  return (
    <View style={styles.root}>
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }}
          tintColor={theme.primary}
        />
      }
      topInset={false}
    >
      <ChoplyTopBar />

      {stale ? <OfflineBanner cachedAt={cachedAt} onRetry={retry} /> : null}
      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      <Reveal>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <AppText variant="display">Pantry</AppText>
            <Meta tabular>{summary}</Meta>
          </View>
        </View>
      </Reveal>

      {expiring > 0 ? (
        <Reveal index={1}>
          <MotionPressable
            onPress={() => { haptics.selection(); router.push('/(tabs)/ai'); }}
            accessibilityRole="button"
            accessibilityLabel={`${expiring} items expiring soon — find recipes`}
            style={[styles.notice, { backgroundColor: theme.inkSoft, borderColor: theme.inkBorder }]}
          >
            <View style={[styles.noticeGlyph, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Icon name="triangle-alert" size={18} color={theme.text} />
            </View>
            <View style={styles.noticeCopy}>
              <AppText variant="titleMedium">{expiring} item{expiring === 1 ? '' : 's'} expiring soon</AppText>
              <Meta>Use these first to cut down waste</Meta>
            </View>
            <View style={[styles.noticeAction, { backgroundColor: theme.aiSoft }]}>
              <Icon name="chef-hat" size={14} color={theme.ai} />
              <AppText style={[typeScale.captionStrong, { color: theme.text }]}>Recipes</AppText>
            </View>
          </MotionPressable>
        </Reveal>
      ) : null}

      <Reveal index={2}>
        <View style={styles.filters}>
          {FILTERS.map((f) => <Tag key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />)}
        </View>
      </Reveal>

      <Reveal index={3}>
        <SectionHeader title="Items" />
      </Reveal>

      {loading && items.length === 0 ? <SkeletonList rows={4} /> : null}

      {!loading && !error && items.length === 0 ? (
        <EmptyState
          image={Illustrations.inventory}
          title="Nothing here yet"
          body="Add your first ingredient to start tracking stock, quality and expiry."
        />
      ) : (
        <View style={styles.list}>
          {items.map((item, i) => {
            const d = daysLeft(item.expiryDate);
            return (
              <Reveal key={item.id} index={i} distance={8}>
                <MotionPressable
                  onPress={() => { haptics.selection(); router.push(`/pantry/item/${item.id}`); }}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name} — open item`}
                  style={[
                    styles.row,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                    elevation(1, theme, theme.mode),
                  ]}
                >
                  <View style={styles.rowCopy}>
                    <AppText variant="titleMedium" numberOfLines={1}>{item.name}</AppText>
                    <View style={styles.amount}>
                      <UnitIcon unit={item.quantity.unit} size={14} />
                      <Meta tabular>{item.quantity.value} {item.quantity.unit}, {item.location}</Meta>
                    </View>
                  </View>
                  {item.status === 'expired' || (d != null && d < 0)
                    ? <StatusPill icon="octagon-alert" label="Expired" tone="bad" />
                    : d != null && d <= 3
                    ? <StatusPill icon="triangle-alert" label={d === 0 ? 'Use today' : `Use in ${d}d`} tone="warn" />
                    : item.status === 'missing' || item.status === 'run_out'
                    ? <StatusPill icon="circle-minus" label="Run out" tone="neutral" />
                    : <StatusPill icon="circle-check" label={item.quality === 'fresh' ? 'Fresh' : 'In stock'} tone="ok" />}
                </MotionPressable>
              </Reveal>
            );
          })}
        </View>
      )}

      <View style={{ height: PANTRY_ACTIONS_CLEARANCE }} />

      <AddItemSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        onAdded={() => { setSheet(false); retry(); }}
        onError={(m) => { setSheet(false); setActionError(m); }}
      />
    </Screen>
    <PantryActions onAdd={() => setSheet(true)} onChanged={retry} />
    </View>
  );
}

function AddItemSheet({ visible, onClose, onAdded, onError }: {
  visible: boolean; onClose: () => void; onAdded: () => void; onError: (m: string) => void;
}) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('g');
  const [location, setLocation] = useState<'fridge' | 'pantry' | 'freezer'>('pantry');
  const [expiryDate, setExpiryDate] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim()) return;
    const expiry = expiryDate.trim() ? parseDateInput(expiryDate) : null;
    if (expiryDate.trim() && !expiry) return;
    setSaving(true);
    try {
      await addPantryItem({
        name: name.trim(),
        quantity: parseQuantityValue(quantity) ?? 1,
        unit,
        location,
        quality: 'good',
        ...(expiry ? { expiryDate: expiry } : {}),
      });
      setName(''); setQuantity('1'); setExpiryDate('');
      onAdded();
    } catch (e) { onError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel="Close add item sheet">
        <Pressable
          style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <View style={styles.sheetHead}>
            <AppText variant="title">Add to pantry</AppText>
            <Meta>Name it once, then let Choply track expiry.</Meta>
          </View>
          <Input placeholder="Item name" value={name} onChangeText={setName} accessibilityLabel="Item name" />
          <View style={styles.rowInputs}>
            <View style={styles.flex}>
              <QuantityField value={quantity} onChange={setQuantity} accessibilityLabel="Quantity" />
            </View>
            <View style={styles.small}>
              {/* Same unit vocabulary as every other stock screen: free text
                  made "g", "gram" and "grams" three different units, and the
                  stock maths could never match them. */}
              <UnitPicker value={unit} onChange={setUnit} accessibilityLabel="Unit" placeholder="Unit" />
            </View>
          </View>
          <View style={styles.filters}>
            {(['fridge', 'pantry', 'freezer'] as const).map((loc) => (
              <Tag key={loc} label={LOCATION_LABELS[loc]} selected={location === loc} onPress={() => setLocation(loc)} />
            ))}
          </View>
          <DateField label={t('pantry.expiryDate')} value={expiryDate} onChange={setExpiryDate} />
          <Button label={saving ? 'Saving…' : 'Save item'} variant="action" loading={saving} onPress={save} style={styles.sheetAction} />
          <Button label="Cancel" variant="quiet" onPress={onClose} style={styles.sheetAction} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: spacing[1] },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1,
  },
  noticeGlyph: { width: 40, height: 40, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  noticeCopy: { flex: 1, gap: 2 },
  noticeAction: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[3], height: 32, borderRadius: radius.pill,
  },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  list: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingVertical: spacing[3],
    borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  rowCopy: { flex: 1, gap: spacing[1] },
  amount: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, borderBottomWidth: 0,
    padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3],
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  sheetHead: { gap: spacing[1] },
  rowInputs: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 2 },
  small: { flex: 1 },
  sheetAction: { alignSelf: 'stretch' },
});
