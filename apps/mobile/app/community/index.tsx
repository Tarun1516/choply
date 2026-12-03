// Community home — channel directory with keyword search and the "New channel"
// affordance. Reachable from the (tabs)/community screen and via deep links.
//
// Presentation — "Paper & Ink". "New channel" is the screen's single filled
// plate; every channel is a quiet level-1 plate that opens on tap, with its
// membership state written as a word plus a chevron rather than a colour.
//
// Search runs on the server (GET /channels?q=) and is debounced, so typing
// narrows the directory without a request per keystroke. The field is the
// library's field verbatim — leading search glyph, fixed 48pt height — and the
// only thing that changes while a request is in flight is its trailing spinner,
// so the list never moves under the finger. "No channels yet" and "no channels
// match" are separate states: they ask the reader for different things.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, RefreshControl, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { listChannels, joinChannel, type ChannelBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import { Meta, Screen } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

/** Typing a word should cost one request, not one per keystroke. */
const SEARCH_DEBOUNCE_MS = 300;

export default function CommunityHomeScreen() {
  const theme = useTheme();
  const [channels, setChannels] = useState<ChannelBrief[]>([]);
  const [query, setQuery] = useState('');
  /** The trimmed term the rendered list was fetched with. */
  const [appliedQuery, setAppliedQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  // Monotonic request id: a slow response for "da" must never overwrite the
  // results for "dal" that were requested after it.
  const requestSeq = useRef(0);
  /** Last term actually sent, so the debounce does not re-fetch what is shown. */
  const requestedTerm = useRef<string | null>(null);

  const load = useCallback(async (term: string) => {
    const seq = ++requestSeq.current;
    requestedTerm.current = term;
    setFetching(true);
    try {
      const res = await listChannels(term || undefined);
      if (seq !== requestSeq.current) return;
      setChannels(res.data);
      setAppliedQuery(term);
      setError(null);
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    } finally {
      if (seq === requestSeq.current) {
        setFetching(false);
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  // Debounced server-side search. The field updates on every keystroke; the
  // request waits for a pause.
  useEffect(() => {
    const term = query.trim();
    const timer = setTimeout(() => {
      if (requestedTerm.current !== term) void load(term);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, load]);

  const joined = channels.filter((c) => c.isMember).length;
  // Either a request is in flight, or the debounce has not sent the current
  // term yet. Both are read from state/refs that change with the query, so the
  // spinner can never outlive the fetch it stands for.
  const searching = fetching || requestedTerm.current !== query.trim();

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load(query.trim()).finally(() => setRefreshing(false));
          }}
          tintColor={theme.primary}
        />
      }
      topInset={false}
    >
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <AppText variant="display">{t('community.title')}</AppText>
            {channels.length > 0 ? (
              <Meta tabular>
                {`${channels.length} ${channels.length === 1 ? 'channel' : 'channels'}  ·  ${joined} joined`}
              </Meta>
            ) : null}
          </View>
          <Button
            label={t('community.newChannel')}
            accessibilityLabel={t('community.createChannel')}
            small
            onPress={() => router.push('/community/channels/create')}
          />
        </View>
      </Reveal>

      <Input
        value={query}
        onChangeText={setQuery}
        placeholder={t('community.searchPlaceholder')}
        accessibilityLabel={t('community.searchPlaceholder')}
        icon={<Icon name="search" size={18} color={theme.textSecondary} />}
        trailing={searching ? <ActivityIndicator size="small" color={theme.textSecondary} /> : null}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />

      {error ? <LoadError message={error} onRetry={() => void load(query.trim())} /> : null}
      {loading ? <SkeletonList rows={4} /> : null}

      {/* The header already carries the screen's one filled plate, so the empty
          states stay quiet rather than offering a second call to action. An
          empty search result and an empty directory are different sentences. */}
      {!loading && channels.length === 0 && !error ? (
        appliedQuery ? (
          <EmptyState
            icon="search"
            title={t('community.noMatches')}
            body={t('community.noMatchesBody', { query: appliedQuery })}
          />
        ) : (
          <EmptyState icon="users" title={t('community.noChannels')} />
        )
      ) : (
        <View style={styles.list}>
          {channels.map((c, i) => (
            <Reveal key={c.id} index={i} distance={8}>
              <MotionPressable
                onPress={async () => {
                  haptics.selection();
                  if (!c.isMember) {
                    try {
                      await joinChannel(c.id);
                      await load(appliedQuery);
                    } catch {
                      /* join will surface from the channel screen */
                    }
                  }
                  router.push(`/community/channels/${c.id}`);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${c.name} — ${c.memberCount} members`}
                style={[
                  styles.row,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                  elevation(1, theme, theme.mode),
                ]}
              >
                <View style={styles.rowCopy}>
                  <AppText variant="titleMedium" numberOfLines={1}>{c.name}</AppText>
                  <Meta tabular>{t('community.members', { count: c.memberCount })}</Meta>
                  {c.description ? (
                    <AppText variant="caption" tone="secondary" numberOfLines={1}>{c.description}</AppText>
                  ) : null}
                </View>
                <View style={styles.trailing}>
                  <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>
                    {c.isMember ? t('community.open') : t('community.join')}
                  </AppText>
                  <Icon name="chevron-right" size={18} color={theme.textSecondary} />
                </View>
              </MotionPressable>
            </Reveal>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: spacing[1] },
  list: { gap: spacing[3] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingVertical: spacing[3],
    borderRadius: radius.card, borderWidth: 1, minHeight: 72,
  },
  rowCopy: { flex: 1, gap: spacing[1] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
});
