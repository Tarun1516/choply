// Settings hub — single source of truth for navigating into the per-section
// screens. Each row uses the SettingsRow primitive so visual rhythm is held
// constant across the app.
import { View, ScrollView, Pressable, Alert } from 'react-native';
import { typeScale } from '@choply/config';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import SettingsRow from '@/components/SettingsRow';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import AppText from '@/components/AppText';

// Keys resolve against en.json at render (FR-9.1) — no hard-coded English.
const SECTIONS: Array<{
  key: string;
  href: string;
  badge?: string;
}> = [
  { key: 'settings.sections.profile', href: '/settings/profile' },
  { key: 'settings.sections.appearance', href: '/settings/appearance' },
  { key: 'settings.sections.languageUnits', href: '/settings/language' },
  { key: 'settings.sections.memory', href: '/memory' },
  { key: 'settings.sections.vaultPrivacy', href: '/settings/vault' },
  { key: 'settings.sections.privacy', href: '/settings/privacy' },
  { key: 'settings.sections.linkedAccounts', href: '/settings/linked-accounts' },
  { key: 'settings.sections.notifications', href: '/settings/notifications' },
  { key: 'settings.sections.billing', href: '/settings/billing' },
  { key: 'settings.sections.about', href: '/settings/about' },
];

export default function SettingsScreen() {
  const theme = useTheme();
  const { user, signOut } = useSession();

  const handleSignOut = () => {
    Alert.alert(t('settings.signOut'), `${t('settings.signOut')}?`, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('settings.signOut'), style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 8 }}>
      <AppText style={{ ...typeScale.titleL, color: theme.text, marginBottom: 8 }}>{t('settings.title')}</AppText>
      {SECTIONS.map((s) => (
        <SettingsRow
          key={s.href}
          label={t(`${s.key}.label` as Parameters<typeof t>[0])}
          description={t(`${s.key}.desc` as Parameters<typeof t>[0])}
          badge={s.badge}
          onPress={() => {
            // Emitted as a raw string, so it bypassed the catalogue and could
            // not be typechecked against the payload contract.
            track(ANALYTICS_EVENTS.settingsOpen, { section: s.href });
            router.push(s.href as never);
          }}
        />
      ))}

      {user ? (
        <View style={{ marginTop: 8, gap: 4 }}>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('settings.signedInAs')}</AppText>
          <AppText style={{ color: theme.text, fontWeight: '600' }}>{user.email ?? user.displayName ?? '—'}</AppText>
        </View>
      ) : null}

      <Pressable
        onPress={handleSignOut}
        accessibilityRole="button"
        accessibilityLabel={t('settings.signOut')}
        style={{ marginTop: 12, padding: 16, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.error }}
      >
        <AppText style={{ color: theme.error, fontWeight: '700' }}>{t('settings.signOut')}</AppText>
      </Pressable>
    </ScrollView>
  );
}
