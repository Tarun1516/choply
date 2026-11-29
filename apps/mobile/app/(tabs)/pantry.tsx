import React, { useCallback, useState } from 'react';
import { View, StyleSheet, RefreshControl, Pressable, Modal, TextInput } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Tag from '@/components/Tag';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import { Screen, SectionHeader, StatusPill, Meta } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import OfflineBanner from '@/components/OfflineBanner';
import { listPantry, addPantryItem, type PantryItem, type PantryView } from '@/lib/endpoints';
import { useEndpoint, useOfflineEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';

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

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }}
          tintColor={theme.primary}
        />
      }
    >
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">Pantry</AppText>
        <Meta>Stock, quality and expiry in one place</Meta>
      </View>

      {stale ? <OfflineBanner cachedAt={cachedAt} onRetry={retry} /> : null}
      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading ? <LoadingLine label="Loading pantry…" /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      {expiring > 0 ? (
        <View style={[styles.notice, { backgroundColor: theme.warningSoft, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.warningText} />
          <View style={styles.noticeCopy}>
            <AppText variant="titleMedium">{expiring} item{expiring === 1 ? '' : 's'} expiring soon</AppText>
            <Meta>Use these first to cut down waste</Meta>
          </View>
          <Pressable onPress={() => router.push('/(tabs)/ai')} accessibilityRole="button" accessibilityLabel="Find recipes" style={{ padding: 8 }}>
            <Icon name="sparkles" size={18} color={theme.ai} />
          </Pressable>
        </View>
      ) : null}

      <View style={styles.filters}>
        {FILTERS.map((f) => <Tag key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />)}
      </View>

      <SectionHeader title="Items" action="Add item" onAction={() => setSheet(true)} />
      <Card padded={false}>
        {!loading && !error && items.length === 0 ? (
          <View style={styles.empty}>
            <AppText variant="titleMedium">Nothing here yet</AppText>
            <Meta>Add your first ingredient to start tracking stock.</Meta>
          </View>
        ) : items.map((item, i) => {
          const d = daysLeft(item.expiryDate);
          return (
            <Pressable
              key={item.id}
              onPress={() => router.push(`/pantry/item/${item.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`${item.name} — open item`}
              style={[styles.row, i > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}
            >
              <View style={styles.rowCopy}>
                <AppText variant="titleMedium">{item.name}</AppText>
                <Meta tabular>{item.location}  ·  {item.quantity} {item.unit}</Meta>
              </View>
              {item.status === 'expired' ? <StatusPill icon="octagon-alert" label="Expired" tone="bad" />
                : d != null && d <= 3 ? <StatusPill icon="triangle-alert" label={`Use in ${d}d`} tone="warn" />
                : item.status === 'missing' || item.status === 'run_out' ? <StatusPill icon="circle-minus" label="Run out" tone="neutral" />
                : <StatusPill icon="circle-check" label={item.quality === 'fresh' ? 'Fresh' : 'In stock'} tone="ok" />}
            </Pressable>
          );
        })}
      </Card>

      <AddItemSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        onAdded={() => { setSheet(false); retry(); }}
        onError={(m) => { setSheet(false); setActionError(m); }}
      />
    </Screen>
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
    setSaving(true);
    try {
      await addPantryItem({
        name: name.trim(),
        quantity: Number(quantity) || 1,
        unit,
        location,
        quality: 'good',
        ...(expiryDate ? { expiryDate } : {}),
      });
      setName(''); setQuantity('1'); setExpiryDate('');
      onAdded();
    } catch (e) { onError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close add item sheet">
        <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={(e) => e.stopPropagation()}>
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <AppText variant="title">Add to pantry</AppText>
          <Input placeholder="Item name" value={name} onChangeText={setName} accessibilityLabel="Item name" />
          <View style={styles.rowInputs}>
            <Input placeholder="Quantity" value={quantity} onChangeText={setQuantity} keyboardType="numeric" accessibilityLabel="Quantity" style={styles.flex} />
            <Input placeholder="Unit" value={unit} onChangeText={setUnit} accessibilityLabel="Unit" style={styles.small} />
          </View>
          <View style={styles.filters}>
            {(['fridge', 'pantry', 'freezer'] as const).map((loc) => (
              <Tag key={loc} label={loc} selected={location === loc} onPress={() => setLocation(loc)} />
            ))}
          </View>
          <View style={[styles.dateWrap, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
            <TextInput
              value={expiryDate}
              onChangeText={setExpiryDate}
              placeholder="Expiry date (YYYY-MM-DD)"
              placeholderTextColor={theme.textSecondary}
              accessibilityLabel="Expiry date"
              style={[styles.date, { color: theme.text }]}
            />
          </View>
          <Button label={saving ? 'Saving…' : 'Save item'} variant="action" loading={saving} onPress={save} />
          <Button label="Cancel" variant="quiet" onPress={onClose} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.card, borderWidth: 1 },
  noticeCopy: { flex: 1, gap: 4 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 64 },
  rowCopy: { flex: 1, gap: 4 },
  empty: { padding: 24, alignItems: 'center', gap: 8 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,15,10,0.48)' },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderWidth: 1, borderBottomWidth: 0, padding: spacing[4], gap: spacing[3] },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2 },
  rowInputs: { flexDirection: 'row', gap: 8 },
  flex: { flex: 2 },
  small: { flex: 1 },
  dateWrap: { borderWidth: 1, borderRadius: radius.input, paddingHorizontal: spacing[3], height: 48, justifyContent: 'center' },
  date: { fontSize: 16 },
});
