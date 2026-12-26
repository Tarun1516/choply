// Privacy screen: memory category toggles (preferences / cook history / session
// summaries), data export, and the irreversible delete-account flow (the same
// "type your account name" dialog the profile page opens).
//
// Presentation: three plates, in escalating weight — memory controls (switch
// rows), export (a strong secondary), and the destructive block, which is the
// only place on the app that wears the maximum-contrast rule. That order matters
// in a monochrome world: the delete plate is separated by value and by space, so
// nobody lands on it while reaching for a toggle.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert, Pressable } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { api } from '@/lib/client';
import { setAnalyticsConsent } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import DeleteAccountDialog from '@/components/DeleteAccountDialog';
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
  const [toggles, setToggles] = useState<Record<ToggleKey, boolean>>({ preferences: true, cook_history: true, session_summaries: true });
  // PATCH /me/settings consentToggles (FR-11.4 companions to the category
  // toggles above). Both live in the same memory_toggles blob server-side.
  const [consent, setConsent] = useState<Record<ConsentKey, boolean>>({ pantryContext: true, memoryPersonalization: true });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [dmPolicy, setDmPolicy] = useState<'anyone' | 'mutual' | 'request'>('anyone');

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

  // DM privacy is a community setting stored on the account (user_settings).
  useEffect(() => {
    void import('@/lib/endpoints').then((m) => m.getDmPolicy()).then((r) => setDmPolicy(r.dmPolicy)).catch(() => undefined);
  }, []);

  const chooseDmPolicy = useCallback(async (next: 'anyone' | 'mutual' | 'request') => {
    const prev = dmPolicy;
    setDmPolicy(next);
    try {
      const { setDmPolicy: save } = await import('@/lib/endpoints');
      await save(next);
    } catch {
      setDmPolicy(prev);
      Alert.alert(t('memory.couldNotSaveToggle'), t('memory.toggleNotPersisted'));
    }
  }, [dmPolicy]);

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

      {/* DM privacy: who may start a direct message with me. Same three modes
          the DM sheet offers; stored on the account so they follow the cook. */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('community.dmPolicyTitle')} />
          <Card padded={false}>
            {(['anyone', 'mutual', 'request'] as const).map((key, i) => {
              const on = dmPolicy === key;
              const label = key === 'anyone' ? t('community.dmPolicyAnyone') : key === 'mutual' ? t('community.dmPolicyMutual') : t('community.dmPolicyRequest');
              const desc = key === 'anyone' ? t('community.dmPolicyAnyoneDesc') : key === 'mutual' ? t('community.dmPolicyMutualDesc') : t('community.dmPolicyRequestDesc');
              return (
                <Pressable
                  key={key}
                  onPress={() => void chooseDmPolicy(key)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={label}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.rowCopy}>
                    <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{label}</AppText>
                    <Meta>{desc}</Meta>
                  </View>
                  <View style={[styles.radio, { borderColor: on ? theme.ink : theme.border, backgroundColor: on ? theme.ink : 'transparent' }]}>
                    {on ? <Icon name="check" size={12} color={theme.onInverseSurface} /> : null}
                  </View>
                </Pressable>
              );
            })}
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
          <Button
            label={t('settings.deleteAccountAction')}
            variant="danger"
            onPress={() => setDeleteOpen(true)}
            style={styles.fullButton}
          />
        </Card>
      </Reveal>
      <DeleteAccountDialog visible={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[3] },
  radio: {
    width: 20, height: 20, borderRadius: 10, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 64, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  rowCopy: { flex: 1, gap: 2 },
  fullButton: { alignSelf: 'stretch' },
  danger: { gap: spacing[3] },
  dangerHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
