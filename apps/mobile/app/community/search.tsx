// Message search (Phase 7) — client-side by necessity: messages are E2E, so
// the server holds no text to search. This queries the local encrypted index
// (lib/messageIndex) that the channel screen fills as it decrypts, scoped to
// one channel or across all indexed ones.
//
// Presentation: Slack's search view. A field at the top with the scope as
// chips under it, then one hit per row: author · time on the header line, the
// message under it with the matched span marked, and a chevron saying the row
// opens the channel it came from. An empty state says WHY it may be empty
// (nothing indexed yet) instead of a bare "no results".
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { searchMessages, type SearchHit } from '@/lib/messageIndex';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import Tag from '@/components/Tag';
import { Meta } from '@/components/ui';

export default function SearchScreen() {
  const { id, name } = useLocalSearchParams<{ id?: string; name?: string }>();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'channel' | 'all'>(id ? 'channel' : 'all');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searched, setSearched] = useState(false);

  const run = useCallback(async (q: string, s: 'channel' | 'all') => {
    // Debounced by the effect below; an empty query clears instead of searching.
    if (!q.trim()) { setHits([]); setSearched(false); return; }
    const rows = await searchMessages(q, s === 'channel' && id ? id : undefined);
    setHits(rows);
    setSearched(true);
  }, [id]);

  useEffect(() => {
    const timer = setTimeout(() => { void run(query, scope); }, 200);
    return () => clearTimeout(timer);
  }, [query, scope, run]);

  const renderText = useCallback((hit: SearchHit) => {
    const q = query.trim();
    const before = hit.text.slice(0, hit.matchAt);
    const match = hit.text.slice(hit.matchAt, hit.matchAt + q.length);
    const after = hit.text.slice(hit.matchAt + q.length);
    return (
      <AppText style={[typeScale.body, { color: theme.text }]} numberOfLines={3}>
        {before}
        <AppText style={[typeScale.body, { color: theme.onInverseSurface, backgroundColor: theme.ink }]}>{match}</AppText>
        {after}
      </AppText>
    );
  }, [query, theme]);

  const header = useMemo(() => (
    <View style={styles.header}>
      <Input
        value={query}
        onChangeText={setQuery}
        placeholder={t('community.searchPlaceholder')}
        accessibilityLabel={t('community.searchMessages')}
        icon={<Icon name="search" size={18} color={theme.textSecondary} />}
        autoFocus
      />
      <View style={styles.scopeRail}>
        {id ? <Tag label={name ?? t('community.channel')} selected={scope === 'channel'} onPress={() => setScope('channel')} /> : null}
        <Tag label={t('community.searchAllChannels')} selected={scope === 'all'} onPress={() => setScope('all')} />
      </View>
      <Meta>{t('community.searchHint')}</Meta>
    </View>
  ), [query, scope, id, name, theme.textSecondary]);

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <FlatList
        data={hits}
        keyExtractor={(h) => `${h.channelId}:${h.id}`}
        ListHeaderComponent={header}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          searched ? <EmptyState icon="search" title={t('community.searchNoResults')} /> : null
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push({ pathname: '/community/channels/[id]', params: { id: item.channelId } } as never)}
            accessibilityRole="button"
            accessibilityLabel={`${item.senderName}: ${item.text.slice(0, 80)}`}
            accessibilityHint={t('community.searchOpenChannel')}
            style={[styles.hit, { borderBottomColor: theme.border }]}
          >
            <View style={styles.hitHead}>
              <AppText variant="captionStrong" numberOfLines={1} style={styles.hitName}>{item.senderName}</AppText>
              <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>
                {new Date(item.createdAt).toLocaleString()}
              </AppText>
              <Icon name="chevron-right" size={14} color={theme.textSecondary} />
            </View>
            {renderText(item)}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { paddingHorizontal: spacing[4], paddingBottom: spacing[10] },
  header: { gap: spacing[3], paddingVertical: spacing[3] },
  scopeRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  hit: { paddingVertical: spacing[3], gap: spacing[1], borderBottomWidth: StyleSheet.hairlineWidth },
  hitHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  hitName: { maxWidth: '50%' },
});
