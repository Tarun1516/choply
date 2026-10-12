// Pantry (FR-8.2): status views — in stock / missing / run out / expired / expiring.
import { useCallback, useState } from 'react';
import { View, Text, Pressable, FlatList, RefreshControl, Alert } from 'react-native';
import { router } from 'expo-router';
import { listPantry, consumePantry, type PantryItem, type PantryView } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';

const VIEWS: Array<{ key: PantryView; labelKey: 'inStock' | 'missing' | 'runOut' | 'expired' | 'expiring' }> = [
  { key: 'in_stock', labelKey: 'inStock' },
  { key: 'missing', labelKey: 'missing' },
  { key: 'run_out', labelKey: 'runOut' },
  { key: 'expired', labelKey: 'expired' },
  { key: 'expiring', labelKey: 'expiring' },
];

export default function PantryScreen() {
  const theme = useTheme();
  const [view, setView] = useState<PantryView>('in_stock');
  const [items, setItems] = useState<PantryItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (v: PantryView = view) => {
    try {
      const res = await listPantry(v);
      setItems(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [view]);

  const consume = useCallback((item: PantryItem) => {
    Alert.alert(t('pantry.consumeTitle', { name: item.name }), t('pantry.consumeBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('pantry.consumeAction'),
        onPress: async () => {
          try {
            await consumePantry(item.id, 1, item.unit || 'g');
            void load();
          } catch (e) {
            Alert.alert(t('pantry.couldNotConsume'), e instanceof Error ? e.message : t('library.unknownError'));
          }
        },
      },
    ]);
  }, [load]);

  const statusColor = (status: string): string => {
    switch (status) {
      case 'expired': return theme.error;
      case 'expiring': return theme.warning;
      case 'run_out': return theme.textSecondary;
      case 'missing': return theme.info;
      default: return theme.success;
    }
  };

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      data={items}
      keyExtractor={(i) => i.id}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('pantry.title')}</Text>
            <Pressable
              onPress={() => router.push('/pantry/add')}
              accessibilityRole="button"
              accessibilityLabel={t('pantry.addItem')}
              style={{ backgroundColor: theme.primary, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 }}
            >
              <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('pantry.addButton')}</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {VIEWS.map((v) => (
              <Pressable
                key={v.key}
                onPress={() => { setView(v.key); void load(v.key); }}
                accessibilityRole="button"
                accessibilityLabel={t(`pantry.${v.labelKey}` as const)}
                accessibilityState={{ selected: view === v.key }}
                style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 14, paddingVertical: 8 }, view === v.key && { backgroundColor: theme.ai, borderColor: theme.ai }]}
              >
                <Text style={view === v.key ? { color: theme.onAi, fontWeight: '600' } : { color: theme.textSecondary }}>{t(`pantry.${v.labelKey}` as const)}</Text>
              </Pressable>
            ))}
          </View>
          {error ? (
            <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
              <Text style={{ color: theme.error }}>{`${error} — ${t('library.tapToRetry')}`}</Text>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={<EmptyState image={Illustrations.pantryEmpty} title={t('pantry.nothingHere')} />}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/pantry/item/${item.id}`)}
          onLongPress={() => consume(item)}
          accessibilityRole="button"
          accessibilityLabel={`${item.name} — ${item.status.replace('_', ' ')}`}
          style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <View style={{ gap: 2 }}>
            <Text style={{ fontWeight: '600', color: theme.text }}>{item.name}</Text>
            <Text style={{ color: theme.textSecondary }}>{item.quantity} {item.unit}{item.expiryDate ? ` · ${t('pantry.expiryShort', { date: item.expiryDate })}` : ''}</Text>
          </View>
          <Text style={{ color: statusColor(item.status), fontWeight: '600' }}>{item.status.replace('_', ' ')}</Text>
        </Pressable>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}
