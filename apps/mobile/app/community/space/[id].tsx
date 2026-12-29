// A community's own page: its name (which opens the community's details), what
// it is for, and its channels. Who runs it, the rules and the management tools
// live one tap away on the details page, not under the channel list.
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import { Block, CommunityTile, NavRow } from '@/components/community/Rows';
import ComposerSheet, { type SheetKind } from '@/components/community/ComposerSheet';
import {
  getCommunityRules, joinChannel, joinCommunity, listCommunities, listCommunityChannels,
  type CommunityBrief, type SpaceChannelBrief,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useSession } from '@/lib/session';
import { storageGet, storageSet } from '@/lib/storage';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function CommunitySpaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const { user } = useSession();
  const viewerId = user?.id ?? '';
  const [community, setCommunity] = useState<CommunityBrief | null>(null);
  const [channels, setChannels] = useState<SpaceChannelBrief[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [busy, setBusy] = useState(false);
  // Welcome card: the community's rules, shown once to a new member. "Seen" is
  // kept on this device only.
  const [welcome, setWelcome] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [all, list] = await Promise.all([listCommunities(), listCommunityChannels(id)]);
      const found = all.data.find((c) => c.id === id) ?? null;
      setCommunity(found);
      setChannels(list.data);
      setError(null);
      if (found?.isMember && viewerId && !(await storageGet(`uneats.welcome.${viewerId}.${id}`))) {
        setWelcome(await getCommunityRules(id).then((r) => r.data).catch(() => [] as string[]));
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id, viewerId]);

  // Refetched on every focus: a channel created or renamed elsewhere shows up.
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const dismissWelcome = async () => {
    await storageSet(`uneats.welcome.${viewerId}.${id}`, '1');
    setWelcome(null);
  };

  const join = async () => {
    try {
      await joinCommunity(id!);
      await load();
    } catch (e) {
      setNotice(errorMessage(e));
    }
  };

  const openChannel = async (ch: SpaceChannelBrief) => {
    if (!ch.isMember && ch.visibility !== 'private' && ch.kind === 'channel') {
      await joinChannel(ch.id).catch(() => undefined);
    }
    router.push({ pathname: '/community/channels/[id]', params: { id: ch.id, name: ch.name } } as never);
  };

  const openInfo = () => {
    haptics.selection();
    router.push({ pathname: '/community/space/info/[id]', params: { id: id ?? '' } } as never);
  };

  return (
    <Screen topInset={false}>
      <UneatsTopBar communityId={id} />
      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {loading ? <SkeletonList rows={4} /> : null}
      {!loading && !community && !error ? <EmptyState icon="users" title={t('community.notFound')} /> : null}

      {community ? (
        <>
          <Pressable
            onPress={openInfo}
            accessibilityRole="button"
            accessibilityLabel={community.name}
            accessibilityHint={t('community.openInfoHint')}
            style={styles.head}
          >
            <CommunityTile name={community.name} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="title" numberOfLines={2}>{community.name}</AppText>
              <Meta numberOfLines={1}>
                {[
                  community.visibility === 'private' ? t('community.private') : t('community.public'),
                  t((community.memberCount ?? 0) === 1 ? 'community.memberOne' : 'community.members', { count: community.memberCount ?? 0 }),
                ].join(', ')}
              </Meta>
            </View>
            <Icon name="chevron-right" size={20} color={theme.textSecondary} />
          </Pressable>
          {community.description?.trim() ? (
            <AppText style={[typeScale.body, { color: theme.text }]}>{community.description}</AppText>
          ) : null}

          {!community.isMember ? (
            community.visibility === 'private' ? (
              // Access-based: a private community is invite-only.
              <View style={[styles.notice, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
                <Icon name="lock" size={18} color={theme.textSecondary} />
                <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>{t('community.privateInviteOnly')}</AppText>
              </View>
            ) : (
              <Button label={t('community.joinCommunity')} variant="action" onPress={() => void join()} style={styles.join} />
            )
          ) : null}

          {welcome ? (
            <View style={[styles.welcome, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <AppText variant="titleMedium">{t('community.welcomeTitle')}</AppText>
              <Meta>{t('community.welcomeBody')}</Meta>
              {welcome.slice(0, 5).map((rule, i) => (
                <View key={i} style={styles.welcomeRule}>
                  <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{i + 1}</AppText>
                  <AppText style={[typeScale.caption, { color: theme.text, flex: 1 }]} numberOfLines={2}>{rule}</AppText>
                </View>
              ))}
              <Button label={t('common.gotIt')} small inline onPress={() => void dismissWelcome()} />
            </View>
          ) : null}

          {notice ? (
            <View style={[styles.notice, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
              <Icon name="info" size={18} color={theme.secondaryText} />
              <AppText selectable style={[typeScale.caption, { color: theme.secondaryText, flex: 1 }]}>{notice}</AppText>
            </View>
          ) : null}

          <Block title={t('community.channels')} count={channels.length}>
            {channels.map((ch) => (
              <NavRow
                key={ch.id}
                icon={ch.visibility === 'private' ? 'lock' : 'hash'}
                label={ch.name}
                meta={ch.membersCanPost === false ? t('community.announcementOnly') : String(ch.memberCount)}
                onPress={() => void openChannel(ch)}
              />
            ))}
            {channels.length === 0 ? <Meta>{t('community.noChannels')}</Meta> : null}
            {community.isMember ? (
              <Button
                label={t('community.createChannel')}
                variant="outline"
                onPress={() => setSheet('channel')}
                style={styles.join}
              />
            ) : null}
          </Block>
        </>
      ) : null}

      <ComposerSheet
        kind={sheet}
        spaceLabel={community?.name ?? ''}
        communityId={id ?? null}
        dmContacts={[]}
        busy={busy}
        setBusy={setBusy}
        onClose={() => setSheet(null)}
        onNotice={setNotice}
        onCreated={async (_kind, created) => {
          setSheet(null);
          await load();
          if (created) router.push({ pathname: '/community/channels/[id]', params: { id: created.id, name: created.name } } as never);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 64, paddingVertical: spacing[2] },
  join: { marginTop: spacing[3] },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, marginTop: spacing[3],
  },
  welcome: { gap: spacing[2], padding: spacing[4], borderRadius: radius.card, borderWidth: 1, marginTop: spacing[3] },
  welcomeRule: { flexDirection: 'row', gap: spacing[2], alignItems: 'flex-start' },
});
