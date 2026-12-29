// Settings hub.
//
// Presentation: this screen is a directory, so it is built out of two ruled
// plates — "your account" and "your kitchen" — with a real display heading
// above them. Rows answer three questions on one line each: what it is, what it
// holds, and that it leads somewhere (the chevron).
//
// There is no appearance picker: v5 ships one theme.
import React from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import { t } from '@/lib/i18n';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import { Screen, Meta } from '@/components/ui';
import Icon, { type IconName } from '@/components/Icon';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import Reveal from '@/lib/motion/Reveal';
import MotionPressable from '@/lib/motion/MotionPressable';
import Button from '@/components/Button';
import ProfileAvatar from '@/components/ProfileAvatar';

export default function SettingsScreen() {
  const theme = useTheme();
  const session = useSession();
  // PRD §11 settings_open — paywall-funnel context (which surfaces users visit).
  React.useEffect(() => { track(ANALYTICS_EVENTS.settingsOpen); }, []);
  const user = session.user;
  // Never invent a name: the old fallback rendered the literal "Uneats cook",
  // which is what the user saw instead of their own account. The email local
  // part is a real identifier, and when even that is missing the row says so.
  const name = user?.displayName || user?.email?.split('@')[0] || null;
  const signedInWith = user?.provider ? t('settings.signedInWith', { provider: user.provider }) : null;
  const memberSince = user?.memberSince
    ? t('settings.memberSince', {
        date: new Date(user.memberSince).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }),
      })
    : null;
  const identityLine = [signedInWith, memberSince].filter(Boolean).join(', ');
  return (
    <Screen topInset={false}>
      <UneatsTopBar />

      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">Settings</AppText>
          <Meta>Account, cooking, privacy and billing</Meta>
        </View>
      </Reveal>

      <Reveal index={1}>
        <Card level={1}>
          <MotionPressable
            onPress={() => router.push('/settings/profile')}
            accessibilityRole="button"
            accessibilityLabel="Edit profile"
            style={styles.profile}
          >
            <ProfileAvatar uri={user?.avatarUrl ?? null} size={44} name={name} />
            <View style={styles.profileCopy}>
              <AppText variant="titleMedium" numberOfLines={1}>
                {user ? (name ?? t('settings.accountDetails')) : t('settings.notSignedIn')}
              </AppText>
              {user?.email ? (
                <Meta numberOfLines={1}>{user.email}</Meta>
              ) : null}
              <Meta numberOfLines={1}>
                {user
                  ? [`Signed in as ${user.email ?? name ?? t('settings.accountDetails')}`, identityLine, `${user.plan} plan`].filter(Boolean).join(', ')
                  : t('settings.noAccountDetails')}
              </Meta>
            </View>
            <Icon name="chevron-right" size={18} color={theme.textSecondary} />
          </MotionPressable>
        </Card>
      </Reveal>

      <Reveal index={2}>
        <Card padded={false}>
          <SettingRow icon="credit-card" label={t('settings.pricingTitle')} detail={t('settings.pricingSubtitle')} onPress={() => router.push('/settings/billing')} first />
          <SettingRow icon="sliders-horizontal" label={t('settings.usageLink')} detail={t('settings.usageLinkDesc')} onPress={() => router.push('/settings/usage')} />
          <SettingRow icon="languages" label="Language" detail="36 languages, RTL supported" onPress={() => router.push('/settings/language')} />
          <SettingRow icon="sun" label="Appearance" detail="Light, dark or follow the system" onPress={() => router.push('/settings/appearance')} />
          <SettingRow icon="lock" label="Privacy & vault" detail="End-to-end encryption status" onPress={() => router.push('/settings/vault')} />
          <SettingRow icon="shield-check" label="Security" detail="What Uneats can and cannot see" onPress={() => router.push('/settings/security')} />
          <SettingRow icon="sliders-horizontal" label="Privacy controls" detail="Memory, export and account deletion" onPress={() => router.push('/settings/privacy')} />
          <SettingRow icon="brain" label="Cooking memory" detail="Recall recipes from past sessions" onPress={() => router.push('/memory')} />
          <SettingRow icon="bell" label="Notifications" detail="Meal reminders and expiring stock" onPress={() => router.push('/settings/notifications')} />
          <SettingRow icon="shopping-cart" label="Auto-buy settings" detail="Caps and confirmation policy" onPress={() => router.push('/settings/autobuy')} />
          <SettingRow icon="link" label="Linked apps" detail="Zepto, Blinkit, Instamart, Swiggy, Zomato, BigBasket, Amazon, Flipkart" onPress={() => router.push('/settings/linked-accounts')} />
        </Card>
      </Reveal>

      <Reveal index={3}>
        <Card padded={false}>
          <SettingRow icon="layout-grid" label="My workspaces" detail="Shared kitchens, roles and invites" onPress={() => router.push('/workspaces')} first />
          <SettingRow icon="inbox" label="Inbox" detail="Invites, join requests and alerts" onPress={() => router.push('/inbox')} />
          <SettingRow icon="bot" label="Agent hub" detail="Shopping, nutrition, budget and more" onPress={() => router.push('/agents')} />
          <SettingRow icon="download" label="Imports" detail="Recipes processing from shares" onPress={() => router.push('/imports')} />
          <SettingRow icon="flame" label="Cooking IQ" detail="Skill insights from your sessions" onPress={() => router.push('/cooking-iq')} />
          <SettingRow icon="wallet" label="Savings" detail="Budget tracking and dish costs" onPress={() => router.push('/savings')} />
          <SettingRow icon="info" label="About Uneats" detail="Version, policies and support" onPress={() => router.push('/settings/about')} />
        </Card>
      </Reveal>


      {/* Sign out is destructive and final for the session, so it is a real
          control with the maximum-contrast danger rule and a confirm step,
          not a quiet text line a thumb can hit by accident. */}
      {user ? (
        <Button
          label={t('settings.signOut')}
          variant="danger"
          icon={<Icon name="arrow-right" size={18} color={theme.error} />}
          onPress={() => {
            Alert.alert(t('settings.signOut'), t('settings.signOutConfirm'), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('settings.signOut'), style: 'destructive', onPress: () => { void session.signOut(); } },
            ]);
          }}
        />
      ) : null}
    </Screen>
  );
}

function SettingRow({ icon, label, detail, onPress, first }: {
  icon: IconName;
  label: string;
  detail: string;
  onPress?: () => void;
  /** The first row of a plate draws no divider. */
  first?: boolean;
}) {
  const theme = useTheme();
  const body = (
    <>
      <View style={[styles.icon, { backgroundColor: theme.surfaceMuted }]}>
        <Icon name={icon} size={18} color={theme.text} />
      </View>
      <View style={styles.rowCopy}>
        <AppText variant="body">{label}</AppText>
        <Meta>{detail}</Meta>
      </View>
      {onPress ? <Icon name="chevron-right" size={18} color={theme.textSecondary} /> : null}
    </>
  );
  const divider = first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border };
  if (!onPress) return <View style={[styles.row, divider]}>{body}</View>;
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.row, divider]}
    >
      {body}
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[1] },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 56 },
  avatar: { width: 48, height: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  profileCopy: { flex: 1, gap: 2 },
  section: { gap: spacing[3] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 60, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  icon: {
    width: 36, height: 36, borderRadius: radius.control,
    alignItems: 'center', justifyContent: 'center',
  },
  rowCopy: { flex: 1, gap: 2 },
  label: typeScale.body,
});
