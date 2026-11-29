// Privacy screen: memory category toggles (preferences / cook history / session
// summaries), data export, and the irreversible delete-account flow with the
// "type your email to confirm" guard.
import { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, Switch, Pressable, Alert, TextInput, ActivityIndicator } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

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
        setConsent({ pantryContext: mt.pantryContext ?? true, memoryPersonalization: mt.memoryPersonalization ?? true });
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
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('settings.vaultPrivacy')}</AppText>

      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('memory.title')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('memory.whatChoplyRemembers')}</AppText>
        {TOGGLE_KEYS.map((key) => (
          <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
            <View style={{ flex: 1 }}>
              <AppText style={{ color: theme.text, fontWeight: '600' }}>{toggleLabel(key)}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{toggleDesc(key)}</AppText>
            </View>
            <Switch
              value={toggles[key]}
              onValueChange={(v) => flip(key, v)}
              trackColor={{ true: theme.ai }}
              accessibilityLabel={toggleLabel(key)}
            />
          </View>
        ))}
      </View>

      {/* Consent toggles → PATCH /me/settings consentToggles (previously
          unwired anywhere in mobile). Copy reuses existing keys only. */}
      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('settings.memory')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('memory.whatChoplyRemembers')}</AppText>
        {(['memoryPersonalization', 'pantryContext'] as ConsentKey[]).map((key) => (
          <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
            <View style={{ flex: 1 }}>
              <AppText style={{ color: theme.text, fontWeight: '600' }}>{consentLabel(key)}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{consentDesc(key)}</AppText>
            </View>
            <Switch
              value={consent[key]}
              onValueChange={(v) => flipConsent(key, v)}
              trackColor={{ true: theme.ai }}
              accessibilityLabel={consentLabel(key)}
            />
          </View>
        ))}
      </View>

      <Pressable
        onPress={() => void exportData()}
        disabled={exporting}
        accessibilityRole="button"
        accessibilityLabel={t('settings.exportData')}
        style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai }}
      >
        {exporting ? <ActivityIndicator color={theme.onAi} /> : <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{t('settings.exportData')}</AppText>}
      </Pressable>

      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.error }}>
        <AppText style={{ fontWeight: '700', color: theme.error }}>{t('settings.deleteAccountTitle')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('settings.deleteAccountIntro')}</AppText>
        <TextInput
          value={confirmEmail}
          onChangeText={setConfirmEmail}
          placeholder={t('settings.deleteAccountConfirmLabel')}
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          keyboardType="email-address"
          accessibilityLabel={t('settings.deleteAccountConfirmLabel')}
          style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 10, padding: 12, color: theme.text, backgroundColor: theme.surfaceMuted }}
        />
        <Pressable
          onPress={() => void deleteAccount()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('settings.deleteAccountAction')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.error, opacity: busy ? 0.6 : 1 }}
        >
          {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('settings.deleteAccountAction')}</AppText>}
        </Pressable>
      </View>
    </ScrollView>
  );
}
