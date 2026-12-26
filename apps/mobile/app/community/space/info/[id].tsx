// Community details: what it is, who runs it, who is in it, the rules, the
// shared media, and the management tools for its owner and admins.
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import { Block, CommunityTile, NavRow, PersonRow } from '@/components/community/Rows';
import { CommunitySettingsSheet, InviteLinksSheet, InviteMemberSheet } from '@/components/community/CommunitySheets';
import { listCommunities, listCommunityMembers, type CommunityBrief, type CommunityMember } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function CommunityInfoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [community, setCommunity] = useState<CommunityBrief | null>(null);
  const [roster, setRoster] = useState<{ data: CommunityMember[]; canManage: boolean }>({ data: [], canManage: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<null | 'invite' | 'links' | 'settings'>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [all, members] = await Promise.all([listCommunities(), listCommunityMembers(id)]);
      setCommunity(all.data.find((c) => c.id === id) ?? null);
      setRoster(members);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const owners = roster.data.filter((m) => m.role === 'owner');
  const admins = roster.data.filter((m) => m.role === 'moderator' || m.role === 'admin');
  const members = roster.data.filter((m) => m.role === 'member');
  const people: Array<[string, CommunityMember[]]> = [
    [t('community.ownersTitle'), owners],
    [t('community.adminsTitle'), admins],
    [t('community.membersTitle'), members],
  ];

  return (
    <Screen topInset={false}>
      <ChoplyTopBar communityId={id} />
      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {loading ? <SkeletonList rows={5} /> : null}

      {community ? (
        <>
          <View style={styles.head}>
            <CommunityTile name={community.name} />
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="title">{community.name}</AppText>
              <Meta>{community.visibility === 'private' ? t('community.private') : t('community.public')}</Meta>
            </View>
          </View>
          <AppText style={[typeScale.body, { color: theme.text }]}>
            {community.description?.trim() || t('community.noDescription')}
          </AppText>

          <Block>
            <NavRow icon="image" label={t('community.mediaTitle')} onPress={() => router.push({ pathname: '/community/media', params: { communityId: id ?? '', name: community.name } } as never)} />
            <NavRow icon="shield-check" label={t('moderation.rulesTitle')} onPress={() => router.push({ pathname: '/community/rules/[id]', params: { id: id ?? '', canManage: roster.canManage ? '1' : '0' } } as never)} />
            {community.isMember || roster.canManage ? (
              <NavRow icon="link" label={t('community.inviteLinks')} onPress={() => setOpen('links')} />
            ) : null}
            {roster.canManage ? (
              <>
                <NavRow icon="alert-triangle" label={t('moderation.openQueue')} onPress={() => router.push({ pathname: '/moderation', params: { communityId: id ?? '' } } as never)} />
                <NavRow icon="gear" label={t('community.communitySettingsTitle')} onPress={() => setOpen('settings')} />
              </>
            ) : null}
          </Block>

          {roster.canManage ? (
            <Button
              label={t('community.addMember')}
              variant="action"
              icon={<Icon name="plus" size={18} color={theme.onFilled} />}
              onPress={() => setOpen('invite')}
              style={styles.add}
            />
          ) : null}

          {people.map(([title, list]) => (list.length ? (
            <Block key={title} title={title} count={list.length}>
              {list.map((m) => <PersonRow key={m.userId} name={m.displayName} avatarUrl={m.avatarUrl} />)}
            </Block>
          ) : null))}
        </>
      ) : null}

      <InviteMemberSheet
        community={open === 'invite' ? community : null}
        existing={roster.data}
        onClose={() => setOpen(null)}
        onInvited={() => { setOpen(null); void load(); }}
        onError={(m) => { setOpen(null); setError(m); }}
      />
      <InviteLinksSheet community={open === 'links' ? community : null} canCreate={roster.canManage} onClose={() => setOpen(null)} />
      <CommunitySettingsSheet community={open === 'settings' ? community : null} onClose={() => setOpen(null)} onSaved={() => { void load(); }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[2] },
  add: { marginTop: spacing[4] },
});
