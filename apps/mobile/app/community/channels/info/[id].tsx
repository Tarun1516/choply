// A conversation's details, opened by tapping its name (or the gear):
// description, the way to its Members page, shared media, search, mute, and for
// those allowed, the channel's settings and invite link.
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import { Block, NavRow } from '@/components/community/Rows';
import ChannelSettings from '@/components/community/ChannelSettings';
import InviteLinks from '@/components/community/InviteLinks';
import MuteSheet from '@/components/community/MuteSheet';
import { getChannelDetail, muteChannel, unmuteChannel, type ChannelDetail } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function ChannelInfoScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const theme = useTheme();
  const [detail, setDetail] = useState<ChannelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [muteOpen, setMuteOpen] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setDetail(await getChannelDetail(id));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const kind = detail?.kind ?? 'channel';
  const title = name || detail?.name || t('community.channel');
  const params = { id: id ?? '', name: title };
  const go = (pathname: string, extra: Record<string, string> = params) => router.push({ pathname, params: extra } as never);

  const changeMute = async (change: () => Promise<unknown>) => {
    setMuteBusy(true);
    try {
      await change();
      setMuteOpen(false);
      await load();
    } catch (e) {
      Alert.alert(t('community.couldNotMute'), errorMessage(e));
    } finally {
      setMuteBusy(false);
    }
  };

  const muteState = detail?.muted
    ? detail.mutedUntil
      ? t('community.mutedUntil', { when: new Date(detail.mutedUntil).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })
      : t('community.mutedForever')
    : undefined;

  return (
    <Screen topInset={false}>
      <UneatsTopBar channelId={id} communityId={detail?.communityId ?? undefined} />
      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {loading ? <SkeletonList rows={5} /> : null}

      {detail ? (
        <>
          <View style={styles.head}>
            <Icon name={kind === 'dm' ? 'message-circle' : kind === 'group' ? 'users' : 'hash'} size={32} color={theme.textSecondary} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="title">{title}</AppText>
              <Meta>
                {[
                  detail.visibility === 'private' ? t('community.private') : t('community.public'),
                  t(detail.memberCount === 1 ? 'community.memberOne' : 'community.members', { count: detail.memberCount }),
                ].join(', ')}
              </Meta>
            </View>
          </View>
          {kind === 'channel' ? (
            <AppText style={[typeScale.body, { color: theme.text }]}>
              {detail.description?.trim() || t('community.noDescription')}
            </AppText>
          ) : null}

          <Block>
            <NavRow
              icon="users"
              label={t('community.membersTitle')}
              meta={String(detail.memberCount)}
              onPress={() => router.push({ pathname: '/community/channels/members/[id]', params: { id: id ?? '' } } as never)}
            />
          </Block>

          <Block>
            <NavRow icon="image" label={t('community.mediaTitle')} onPress={() => go('/community/media', { channelId: id ?? '', name: title })} />
            <NavRow icon="search" label={t('community.searchMessages')} onPress={() => go('/community/search')} />
            <NavRow icon="bell" label={t('community.muteChannel')} meta={muteState} onPress={() => setMuteOpen(true)} />
          </Block>

          {detail.canManage && kind !== 'dm' ? <ChannelSettings detail={detail} onSaved={() => { void load(); }} /> : null}

          {/* Who may make a link: the owner, admins, and members where members can
              add people. Who else sees one: everyone, in an open public channel. */}
          {id && kind !== 'dm' && (detail.canInvite || (detail.linksOpenToMembers && detail.viewerRole)) ? (
            <>
              <AppText variant="titleMedium">{t('community.inviteSectionTitle')}</AppText>
              <InviteLinks scope="channel" id={id} canCreate={Boolean(detail.canInvite)} />
            </>
          ) : null}
        </>
      ) : null}

      <MuteSheet
        visible={muteOpen}
        muted={Boolean(detail?.muted)}
        busy={muteBusy}
        onClose={() => setMuteOpen(false)}
        onMute={(until) => void changeMute(() => muteChannel(id!, until))}
        onUnmute={() => void changeMute(() => unmuteChannel(id!))}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[2] },
});
