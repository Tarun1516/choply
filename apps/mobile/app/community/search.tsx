// Community search (Phase 7 + cook discovery).
//
// Two things a cook searches for in the community section:
//
//   Cooks  every Choply user, by username or display name, so anyone is
//          discoverable and can be messaged. This is server-side
//          (GET /users/search) because the directory is public identity,
//          not message content.
//   Messages  client-side by necessity: messages are E2E, so the server
//          holds no text to search. This queries the local encrypted index
//          (lib/messageIndex) that channel screens fill as they decrypt.
//
// Presentation: Slack's search view. A field at the top, the scope as chips
// under it, then hits. Cooks are one row each (avatar · name · @handle) with
// the message action; message hits carry author · time, the matched span
// marked, and open the channel they came from.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, Pressable, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { searchMessages, type SearchHit } from '@/lib/messageIndex';
import { openDirectMessage, searchCooks, type CookHit } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import ProfileAvatar from '@/components/ProfileAvatar';
import Tag from '@/components/Tag';
import { Meta } from '@/components/ui';
import { haptics } from '@/lib/haptics';

type Scope = 'cooks' | 'channel' | 'all';

export default function SearchScreen() {
  const { id, name } = useLocalSearchParams<{ id?: string; name?: string }>();
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>(id ? 'channel' : 'cooks');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [cooks, setCooks] = useState<CookHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [busyCook, setBusyCook] = useState<string | null>(null);

  const runMessages = useCallback(async (q: string, s: Scope) => {
    if (!q.trim()) { setHits([]); return; }
    const rows = await searchMessages(q, s === 'channel' && id ? id : undefined);
    setHits(rows);
  }, [id]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const q = query.trim();
      if (!q) { setHits([]); setCooks([]); setSearched(false); return; }
      setSearched(true);
      if (scope === 'cooks' || scope === 'all') {
        void searchCooks(q).then((r) => setCooks(r.data)).catch(() => setCooks([]));
      } else {
        setCooks([]);
      }
      if (scope !== 'cooks') void runMessages(q, scope);
      else setHits([]);
    }, 200);
    return () => clearTimeout(timer);
  }, [query, scope, runMessages]);

  const startDm = useCallback(async (cook: CookHit) => {
    if (busyCook) return;
    haptics.selection();
    setBusyCook(cook.id);
    try {
      const dm = await openDirectMessage(cook.id);
      router.push({ pathname: '/community/channels/[id]', params: { id: dm.id, name: dm.name } } as never);
    } catch (e) {
      Alert.alert(cook.displayName, errorMessage(e));
    } finally {
      setBusyCook(null);
    }
  }, [busyCook]);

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
        <Tag label={t('community.searchCooks')} selected={scope === 'cooks'} onPress={() => setScope('cooks')} />
        {id ? <Tag label={name ?? t('community.channel')} selected={scope === 'channel'} onPress={() => setScope('channel')} /> : null}
        <Tag label={t('community.searchAllChannels')} selected={scope === 'all'} onPress={() => setScope('all')} />
      </View>
      <Meta>{t('community.searchHint')}</Meta>
    </View>
  ), [query, scope, id, name, theme.textSecondary]);

  const rows = hits;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      {scope === 'cooks' ? (
        <FlatList
          data={cooks}
          keyExtractor={(c) => c.id}
          ListHeaderComponent={header}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            searched ? <EmptyState icon="search" title={t('community.noCooksFound')} /> : null
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => void startDm(item)}
              accessibilityRole="button"
              accessibilityLabel={item.displayName}
              accessibilityHint={t('community.newDirectMessage')}
              style={[styles.cookRow, { borderBottomColor: theme.border }]}
            >
              <ProfileAvatar uri={item.avatarUrl} name={item.displayName} size={40} />
              <View style={{ flex: 1, gap: 1 }}>
                <AppText variant="titleMedium" numberOfLines={1}>{item.displayName}</AppText>
                {item.username ? <Meta numberOfLines={1}>@{item.username}</Meta> : null}
              </View>
              <Icon name="message-circle" size={18} color={busyCook === item.id ? theme.primary : theme.textSecondary} />
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={rows as SearchHit[]}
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
      )}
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
  cookRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 60, paddingVertical: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
