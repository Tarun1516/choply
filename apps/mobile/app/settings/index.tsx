import React from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import { Screen, Meta } from '@/components/ui';
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import Button from '@/components/Button';

const APPEARANCE: { key: ThemePreference; label: string }[] = [
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
  { key: 'system', label: 'System' },
];

export default function SettingsScreen() {
  const theme = useTheme();
  const session = useSession();
  // PRD §11 settings_open — paywall-funnel context (which surfaces users visit).
  React.useEffect(() => { track(ANALYTICS_EVENTS.settingsOpen); }, []);
  const user = session.user;
  const name = user?.displayName || user?.email?.split('@')[0] || 'Choply cook';
  const initial = name.slice(0, 1).toUpperCase();
  return (
    <Screen>
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">Settings</AppText>
        <Meta>Account, cooking, privacy and billing</Meta>
      </View>

      <Card>
        <Pressable onPress={() => router.push('/settings/profile')} accessibilityRole="button" accessibilityLabel="Edit profile" style={styles.profile}>
          <View style={[styles.avatar, { backgroundColor: theme.ink }]}>
            <AppText style={{ color: theme.onInverseSurface, fontWeight: '600' }}>{initial}</AppText>
          </View>
          <View style={styles.profileCopy}>
            <AppText variant="titleMedium">{name}</AppText>
            <Meta>{user ? `${user.plan} plan · ${user.workspaceMemberships.length} workspace${user.workspaceMemberships.length === 1 ? '' : 's'}` : 'Signed out'}</Meta>
          </View>
          <Icon name="chevron-right" size={18} color={theme.textSecondary} />
        </Pressable>
      </Card>

      <Card padded={false}>
        <SettingRow icon="credit-card" label="Billing & plan" detail="Plans, minutes packs, invoices" onPress={() => router.push('/settings/billing')} />
        <SettingRow icon="languages" label="Language" detail="36 languages · RTL supported" onPress={() => router.push('/settings/language')} />
        <SettingRow icon="lock" label="Privacy & vault" detail="End-to-end encryption status" onPress={() => router.push('/settings/vault')} />
        <SettingRow icon="brain" label="Cooking memory" detail="Recall recipes from past sessions" onPress={() => router.push('/memory')} />
        <SettingRow icon="bell" label="Notifications" detail="Meal reminders and expiring stock" onPress={() => router.push('/settings/notifications')} />
        <SettingRow icon="shopping-cart" label="Auto-buy settings" detail="Caps and confirmation policy" onPress={() => router.push('/settings/autobuy')} />
        <SettingRow icon="link" label="Linked accounts" detail="Grocery platforms for the Shopping Agent" onPress={() => router.push('/settings/linked-accounts')} />
      </Card>

      <Card padded={false}>
        <SettingRow icon="layout-grid" label="My workspaces" detail="Shared kitchens, roles and invites" onPress={() => router.push('/workspaces')} />
        <SettingRow icon="inbox" label="Inbox" detail="Invites, join requests and alerts" onPress={() => router.push('/inbox')} />
        <SettingRow icon="bot" label="Agent hub" detail="Shopping, nutrition, budget and more" onPress={() => router.push('/agents')} />
        <SettingRow icon="download" label="Imports" detail="Recipes processing from shares" onPress={() => router.push('/imports')} />
        <SettingRow icon="flame" label="Cooking IQ" detail="Skill insights from your sessions" onPress={() => router.push('/cooking-iq')} />
        <SettingRow icon="wallet" label="Savings" detail="Budget tracking and dish costs" onPress={() => router.push('/savings')} />
        <SettingRow icon="info" label="About Choply" detail="Version, policies and support" onPress={() => router.push('/settings/about')} />
      </Card>

      <View>
        <Meta>Appearance</Meta>
        <Card padded={false}>
          {APPEARANCE.map((opt, i) => (
            <Pressable
              key={opt.key}
              onPress={() => theme.setMode(opt.key)}
              accessibilityRole="button"
              accessibilityLabel={`${opt.label} appearance`}
              accessibilityState={{ selected: theme.preference === opt.key }}
              style={[styles.row, i > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}
            >
              <Icon name={opt.key === 'light' ? 'sun' : opt.key === 'dark' ? 'moon' : 'settings'} size={18} color={theme.textSecondary} />
              <AppText variant="body" style={styles.rowCopy}>{opt.label}</AppText>
              {theme.preference === opt.key ? <Icon name="check" size={18} color={theme.primary} /> : null}
            </Pressable>
          ))}
        </Card>
      </View>

      {theme.themeLocked ? <Meta>Appearance follows the system until you sign in.</Meta> : null}

      {user ? <Button label="Sign out" variant="quiet" onPress={() => { void session.signOut(); }} /> : null}
    </Screen>
  );
}

function SettingRow({ icon, label, detail, onPress }: {
  icon: string;
  label: string;
  detail: string;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const content = (
    <>
      <Icon name={icon as never} size={18} color={theme.textSecondary} />
      <View style={styles.rowCopy}>
        <AppText variant="body">{label}</AppText>
        <Meta>{detail}</Meta>
      </View>
      <Icon name="chevron-right" size={18} color={theme.textSecondary} />
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  profileCopy: { flex: 1, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  rowCopy: { flex: 1, gap: 2 },
});
