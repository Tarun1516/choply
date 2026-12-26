// Profile: display name, username, bio and photo (FR-12.5 lightweight community
// profile fields live here too), and deleting the account.
//
// Presentation: one plate for the fields, one rule for the photo step, one
// filled plate for Save. The avatar preview is the only mark on the screen, so
// the empty-state letter is ink on paper rather than a coloured disc.
import { useEffect, useState, type ReactNode } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { useSession } from '@/lib/session';
import { updateMe, uploadAvatar } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import DeleteAccountDialog from '@/components/DeleteAccountDialog';
import Icon from '@/components/Icon';
import { displayUserId } from '@/lib/userId';
import Input from '@/components/Input';
import ProfileAvatar from '@/components/ProfileAvatar';
import ProviderGlyph from '@/components/ProviderGlyph';
import { Meta, Screen } from '@/components/ui';
import { typeScale } from '@/lib/theme/type';
import Reveal from '@/lib/motion/Reveal';

/** One read-only account fact. Values are selectable text, because an account
 *  id is the thing people copy when support asks for it. */
function AccountRow({ label, value, first, mono, glyph }: {
  label: string;
  value: string;
  first?: boolean;
  mono?: boolean;
  /** Optional brand mark shown before the value (e.g. the Google sign-in). */
  glyph?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.accountRow,
        !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
      ]}
    >
      <Meta>{label}</Meta>
      <View style={styles.accountValue}>
        {glyph}
        <AppText
          selectable
          numberOfLines={1}
          style={[
            typeScale.body,
            { color: theme.text, flexShrink: 1, textAlign: 'right' },
            mono && { fontVariant: ['tabular-nums'] },
          ]}
        >
          {value}
        </AppText>
      </View>
    </View>
  );
}

export default function ProfileScreen() {
  const { user, refreshMe } = useSession();
  const theme = useTheme();
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    if (user?.displayName) setDisplayName(user.displayName);
    if (user?.username) setUsername(user.username);
    void (async () => {
      try {
        const me = await import('@/lib/endpoints').then((m) => m.fetchMe());
        setBio((me as unknown as { bio?: string }).bio ?? '');
        setAvatarUrl((me as unknown as { avatarUrl?: string }).avatarUrl ?? '');
        if (me.username) setUsername(me.username);
      } catch {
        /* profile fetch already handled by the session */
      }
    })();
    // Community standing: karma from received votes. Best-effort, like the
    // rest of this block; a failure just leaves the rows out.
    void import('@/lib/endpoints').then((m) => m.getKarma())
      .then((k) => setKarma(k))
      .catch(() => undefined);
  }, [user]);

  // Pick a photo from the library and upload it (POST /me/avatar → R2).
  const [uploading, setUploading] = useState(false);
  const pickAndUploadAvatar = async () => {
    setUploading(true);
    try {
      const picker = (await import('expo-image-picker' as string).catch(() => null)) as {
        launchImageLibraryAsync?: (o?: Record<string, unknown>) => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
      } | null;
      if (!picker?.launchImageLibraryAsync) throw new Error(t('common.unavailable'));
      const res = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const out = await uploadAvatar(res.assets[0]!.uri);
      setAvatarUrl(out.avatarUrl);
      await refreshMe();
      Alert.alert(t('common.saved'));
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    const handle = username.trim().toLowerCase();
    if (handle && !/^[a-z0-9_]{3,30}$/.test(handle)) {
      Alert.alert(t('settings.couldNotSaveTitle'), t('community.usernameInvalid'));
      return;
    }
    setBusy(true);
    try {
      await updateMe({
        displayName: displayName.trim(),
        ...(handle ? { username: handle } : {}),
        ...(bio.trim() ? { bio: bio.trim() } : {}),
      });
      await refreshMe();
      Alert.alert(t('common.saved'));
      router.back();
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setBusy(false);
    }
  };

  // Community standing (karma from votes received), shown with the account
  // facts. Null until the fetch lands, so the rows simply appear.
  const [karma, setKarma] = useState<{ karma: number; upvotes: number; downvotes: number } | null>(null);

  // "Member since Mar 2025" from Clerk's createdAt; the raw ISO date is not
  // something to show a cook.
  const memberSinceLabel = user?.memberSince
    ? new Date(user.memberSince).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : t('settings.notSignedIn');

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      {/* The account you are actually signed in as, read from the session and
          /me — not a generic title. This block used to be a stock "users" glyph
          over the word "Profile", which is why the page read as a mock-up. */}
      <Reveal>
        <View style={styles.header}>
          <ProfileAvatar uri={avatarUrl || user?.avatarUrl || null} size={64} name={user?.displayName ?? user?.email} />
          <View style={styles.headerCopy}>
            <AppText variant="title">{user?.displayName ?? user?.email ?? t('settings.profile')}</AppText>
            <View style={styles.identityRow}>
              {user?.email ? <Meta>{user.email}</Meta> : <Meta>{t('settings.notSignedIn')}</Meta>}
              {user?.plan ? (
                <View style={[styles.planChip, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
                  <AppText style={[typeScale.caption, { color: theme.secondaryText }]}>
                    {user.plan.charAt(0).toUpperCase() + user.plan.slice(1)}
                  </AppText>
                </View>
              ) : null}
            </View>
          </View>
        </View>
      </Reveal>

      <Reveal index={1}>
        <Card padded={false}>
          <View style={styles.accountHead}>
            <AppText variant="titleMedium">{t('settings.accountDetails')}</AppText>
            <Meta>{t('settings.accountDetailsHint')}</Meta>
          </View>
          <AccountRow label={t('settings.accountEmail')} value={user?.email ?? t('settings.notSignedIn')} first />
          <AccountRow
            label={t('settings.accountProvider')}
            value={user?.provider ?? t('settings.notSignedIn')}
            glyph={user?.provider ? <ProviderGlyph provider={user.provider} size={18} /> : null}
          />
          <AccountRow label={t('settings.accountMemberSince')} value={memberSinceLabel} />
          {karma ? (
            <AccountRow
              label={t('settings.communityKarma')}
              value={`${karma.karma >= 0 ? '+' : ''}${karma.karma}, ${karma.upvotes}▲ ${karma.downvotes}▼`}
            />
          ) : null}
          {user?.username ? <AccountRow label={t('settings.accountUsername')} value={user.username} /> : null}
          {user?.id ? <AccountRow label={t('settings.accountUserId')} value={displayUserId(user.id)} mono /> : null}
        </Card>
      </Reveal>

      <Reveal index={2}>
        <Card level={1} style={styles.form}>
          <Input
            value={displayName}
            onChangeText={setDisplayName}
            placeholder={t('settings.displayNamePlaceholder')}
            accessibilityLabel={t('settings.displayNamePlaceholder')}
          />
          {/* The public handle cooks search for in community search and the
              DM picker: lower-case letters, numbers and underscores. */}
          <Input
            value={username}
            onChangeText={(v) => setUsername(v.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            placeholder={t('community.usernameLabel')}
            accessibilityLabel={t('community.usernameLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={30}
            icon={<AppText style={[typeScale.body, { color: theme.textSecondary }]}>@</AppText>}
          />
          <Input
            value={bio}
            onChangeText={setBio}
            placeholder={t('settings.bioPlaceholder')}
            accessibilityLabel={t('settings.bioPlaceholder')}
            multiline
            multilineHeight={96}
            maxLength={280}
          />
        </Card>
      </Reveal>

      <Reveal index={3}>
        <View style={styles.actions}>
          <Button
            label={uploading ? t('common.loading') : t('settings.changePhoto')}
            variant="outline"
            loading={uploading}
            onPress={() => void pickAndUploadAvatar()}
            disabled={uploading}
            style={styles.action}
          />
          <Button
            label={t('common.save')}
            loading={busy}
            onPress={() => void save()}
            disabled={busy}
            style={styles.action}
          />
        </View>
      </Reveal>

      <Reveal index={4}>
        <Button
          label={t('settings.deleteAccountAction')}
          variant="danger"
          icon={<Icon name="trash" size={18} color={theme.error} />}
          onPress={() => setDeleteOpen(true)}
        />
      </Reveal>
      <DeleteAccountDialog visible={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  accountHead: { paddingHorizontal: spacing[4], paddingTop: spacing[4], paddingBottom: spacing[2], gap: 2 },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  accountValue: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], flexShrink: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], flexWrap: 'wrap' },
  planChip: {
    paddingHorizontal: spacing[2], paddingVertical: 2,
    borderRadius: radius.pill, borderWidth: 1,
  },
  avatar: {
    width: 56, height: 56, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  form: { gap: spacing[3] },
  actions: { gap: spacing[2] },
  action: { alignSelf: 'stretch' },
});
