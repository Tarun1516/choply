// Privacy screen: memory category toggles (preferences / cook history / session
// summaries), data export, and the irreversible delete-account flow with the
// "type your email to confirm" guard.
//
// Presentation: three plates, in escalating weight — memory controls (switch
// rows), export (a strong secondary), and the destructive block, which is the
// only place on the app that wears the maximum-contrast rule. That order matters
// in a monochrome world: the delete plate is separated by value and by space, so
// nobody lands on it while reaching for a toggle.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert, TextInput } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { api } from '@/lib/client';
import { setAnalyticsConsent } from '@/lib/analytics';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Toggle from '@/components/Toggle';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

type ToggleKey = 'preferences' | 'cook_history' | 'session_summaries';

type ConsentKey = 'pantryContext' | 'memoryPersonalization';

const TOGGLE_KEYS: ToggleKey[] = ['preferences', 'cook_history', 'session_summaries'];

/** Row copy reuses the closest existing memory.* keys. */
function toggleLabel(key: ToggleKey): string {
  switch (key) {
    case 'preferences': return t('memory.rememberPreferences');
    case 'cook_history': return t('memory.rememberCookHistory');
    case 'session_summaries': return t('memory.sessionSummaries');
  }
}

function toggleDesc(key: ToggleKey): string {
  switch (key) {
    case 'preferences': return t('memory.preferences');
    case 'cook_history': return t('memory.cookHistory');
    case 'session_summaries': return t('memory.rememberSummariesLabel');
  }
}

/** Consent row copy reuses the closest existing keys (no new strings):
 *  personalization → memory.*, pantry context → pantry.title. */
function consentLabel(key: ConsentKey): string {
  switch (key) {
    case 'memoryPersonalization': return t('memory.rememberPreferencesLabel');
    case 'pantryContext': return t('pantry.title');
  }
}

function consentDesc(key: ConsentKey): string {
  switch (key) {
    case 'memoryPersonalization': return t('memory.whySuggested');
    case 'pantryContext': return t('memory.whatChoplyRemembers');
  }
}

export default function PrivacyScreen() {
  const theme = useTheme();
  const { user, signOut } = useSession();
  const [toggles, setToggles] = useState<Record<ToggleKey, boolean>>({ preferences: true, cook_history: true, session_summaries: true });
  // PATCH /me/settings consentToggles (FR-11.4 companions to the category
  // toggles above). Both live in the same memory_toggles blob server-side.
  const [consent, setConsent] = useState<Record<ConsentKey, boolean>>({ pantryContext: true, memoryPersonalization: true });
  const [confirmEmail, setConfirmEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    try {
      const me = await api.get<{ settings?: { memoryToggles?: Partial<Record<ToggleKey | ConsentKey, boolean>> } | null }>('/me');
      const mt = me.settings?.memoryToggles;
      if (mt) {
        setToggles({ preferences: mt.preferences ?? true, cook_history: mt.cook_history ?? true, session_summaries: mt.session_summaries ?? true });
        const nextConsent = { pantryContext: mt.pantryContext ?? true, memoryPersonalization: mt.memoryPersonalization ?? true };
        setConsent(nextConsent);
        setAnalyticsConsent(nextConsent.pantryContext && nextConsent.memoryPersonalization);
      }
    } catch {
      /* defaults in place */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const flip = (key: ToggleKey, value: boolean) => {
    const next = { ...toggles, [key]: value };
    setToggles(next);
    // Server key is memoryCategoryToggles (patchSettingsSchema) — the old
    // memoryToggles key was silently stripped by validation, so flips never
    // persisted. Category writes merge onto the stored blob server-side, so
    // the consent switches below survive this call.
    void api
      .patch('/me/settings', { memoryCategoryToggles: next })
      .catch(() => Alert.alert(t('memory.couldNotSaveToggle'), t('memory.toggleNotPersisted')));
  };

  const flipConsent = (key: ConsentKey, value: boolean) => {
    const nextConsent = { ...consent, [key]: value };
    setConsent(nextConsent);
    setAnalyticsConsent(nextConsent.pantryContext && nextConsent.memoryPersonalization);
    // The server applies consentToggles as a wholesale memory_toggles write,
    // which would drop the category toggles above — so re-assert them second
    // (category writes merge onto the stored blob; last write wins intact).
    void api
      .patch('/me/settings', { consentToggles: nextConsent })
      .then(() => api.patch('/me/settings', { memoryCategoryToggles: toggles }))
      .catch(() => Alert.alert(t('memory.couldNotSaveToggle'), t('memory.toggleNotPersisted')));
  };

  const exportData = useCallback(async () => {
    setExporting(true);
    try {
      const data = await api.get<unknown>('/me/export');
      try {
        const FS = await import('expo-file-system' as string).catch(() => null);
        const Sharing = await import('expo-sharing' as string).catch(() => null);
        if (FS && Sharing && (FS as unknown as { writeAsStringAsync?: unknown }).writeAsStringAsync) {
          const fs = FS as unknown as { cacheDirectory: string; writeAsStringAsync: (uri: string, c: string) => Promise<void> };
          const sharing = Sharing as unknown as { shareAsync: (uri: string, o?: unknown) => Promise<void>; isAvailableAsync: () => Promise<boolean> };
          const uri = `${fs.cacheDirectory ?? ''}choply-export-${Date.now()}.json`;
          await fs.writeAsStringAsync(uri, JSON.stringify(data, null, 2));
          if (await sharing.isAvailableAsync().catch(() => false)) {
            await sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: t('settings.exportData') });
            setExporting(false);
            return;
          }
        }
      } catch {
        /* fall through to alert */
      }
      Alert.alert(t('settings.exportData'), t('settings.exportDataHint'));
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setExporting(false);
    }
  }, []);

  const deleteAccount = useCallback(async () => {
    if (!user?.email) {
      Alert.alert(t('auth.email'), t('settings.deleteEmailMismatchBody'));
      return;
    }
    if (confirmEmail.trim() !== user.email) {
      Alert.alert(t('settings.deleteEmailMismatch'), t('settings.deleteEmailMismatchBody'));
      return;
    }
    setBusy(true);
    try {
      await api.del('/me');
      await signOut();
      router.replace('/(auth)/welcome');
    } catch (e) {
      const message = e instanceof Error ? e.message : t('errors.unknown');
      if (message.toLowerCase().includes('workspace')) {
        Alert.alert(t('settings.deleteAccountBlockedTitle'), t('settings.deleteAccountBlockedBody'));
      } else {
        Alert.alert(t('recipe.couldNotDelete'), message);
      }
    } finally {
      setBusy(false);
    }
  }, [confirmEmail, signOut, user]);

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('settings.vaultPrivacy')}</AppText>
          <Meta>{t('memory.whatChoplyRemembers')}</Meta>
        </View>
      </Reveal>

      <Reveal index={1}>
        <View style={styles.section}>
          <SectionHeader title={t('memory.title')} />
          <Card padded={false}>
            {TOGGLE_KEYS.map((key, i) => (
              <View
                key={key}
                style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
              >
                <View style={styles.rowCopy}>
                  <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{toggleLabel(key)}</AppText>
                  <Meta>{toggleDesc(key)}</Meta>
                </View>
                <Toggle
                  value={toggles[key]}
                  onValueChange={(v) => flip(key, v)}
                  accessibilityLabel={toggleLabel(key)}
                />
              </View>
            ))}
          </Card>
        </View>
      </Reveal>

      {/* Consent toggles → PATCH /me/settings consentToggles (previously
          unwired anywhere in mobile). Copy reuses existing keys only. */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.memory')} />
          <Card padded={false}>
            {(['memoryPersonalization', 'pantryContext'] as ConsentKey[]).map((key, i) => (
              <View
                key={key}
                style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
              >
                <View style={styles.rowCopy}>
                  <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{consentLabel(key)}</AppText>
                  <Meta>{consentDesc(key)}</Meta>
                </View>
                <Toggle
                  value={consent[key]}
                  onValueChange={(v) => flipConsent(key, v)}
                  accessibilityLabel={consentLabel(key)}
                />
              </View>
            ))}
          </Card>
        </View>
      </Reveal>

      <Reveal index={3}>
        <Button
          label={t('settings.exportData')}
          variant="support"
          icon={<Icon name="download" size={18} color={theme.text} />}
          loading={exporting}
          onPress={() => void exportData()}
          disabled={exporting}
          style={styles.fullButton}
        />
      </Reveal>

      <Reveal index={4}>
        <Card level={1} style={[styles.danger, { borderColor: theme.error }]}>
          <View style={styles.dangerHead}>
            <Icon name="octagon-alert" size={20} color={theme.error} />
            <AppText style={[typeScale.titleMedium, { color: theme.error, flex: 1 }]}>
              {t('settings.deleteAccountTitle')}
            </AppText>
          </View>
          <Meta>{t('settings.deleteAccountIntro')}</Meta>
          <TextInput
            value={confirmEmail}
            onChangeText={setConfirmEmail}
            placeholder={t('settings.deleteAccountConfirmLabel')}
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="none"
            keyboardType="email-address"
            accessibilityLabel={t('settings.deleteAccountConfirmLabel')}
            style={[
              styles.confirmField,
              { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceMuted },
            ]}
          />
          <Button
            label={t('settings.deleteAccountAction')}
            variant="danger"
            loading={busy}
            onPress={() => void deleteAccount()}
            disabled={busy}
            style={styles.fullButton}
          />
        </Card>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[3] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 64, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  rowCopy: { flex: 1, gap: 2 },
  fullButton: { alignSelf: 'stretch' },
  danger: { gap: spacing[3] },
  dangerHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  confirmField: {
    minHeight: 48, borderWidth: 1, borderRadius: radius.control,
    paddingHorizontal: spacing[3], ...typeScale.body,
  },
});
