// Vault recovery on a new device (docs/10 §2.7, FR-6.5): the user enters their
// 64-digit recovery phrase; the device derives the KEK locally, proves phrase
// knowledge to the server via /me/keys/recovery-check (only an HMAC proof ever
// crosses the wire), unwraps the UMK and persists it account-scoped, then
// resumes the client-only migration loop against the restored DEK. The phrase,
// KEK and UMK never leave the device.
import { useState, useCallback } from 'react';
import { View, Text, Pressable, ScrollView, Alert, TextInput, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { restoreVault, runVaultMigration } from '@/lib/vaultMigration';
import { api } from '@/lib/client';

const GROUPS = 8;

export default function VaultRecoverScreen() {
  const theme = useTheme();
  const [groups, setGroups] = useState<string[]>(Array(GROUPS).fill(''));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const setGroup = useCallback((i: number, v: string) => {
    const clean = v.replace(/\D/g, '').slice(0, 8);
    setGroups((g) => g.map((x, j) => (j === i ? clean : x)));
  }, []);

  const phrase = groups.every((g) => /^\d{8}$/.test(g)) ? groups : null;

  const recover = useCallback(async () => {
    if (!phrase || busy) return;
    setBusy(true);
    try {
      const payload = await restoreVault(phrase, { api, secureStore: await import('expo-secure-store') });
      if (!payload) {
        Alert.alert(t('vault.couldNotSave'), t('vault.recoverPhraseHelp'));
        return;
      }
      // Resume sealing the remaining plaintext recipes with the restored DEK.
      const result = await runVaultMigration({
        api,
        dekB64: payload.dekB64,
        wrappedDekB64: payload.wrappedDekB64,
      }, (p) => setProgress({ done: p.sealed, total: p.total }));
      Alert.alert(
        result.failed > 0 ? t('vault.couldNotSave') : t('vault.migrateComplete'),
        t('vault.migrateProgress', { done: result.sealed, total: result.total }),
      );
      router.replace('/(tabs)/home');
    } catch (e) {
      Alert.alert(t('vault.phraseMismatch'), e instanceof Error ? e.message : t('vault.tryAgainBody'));
    } finally {
      setBusy(false);
    }
  }, [phrase, busy]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('vault.recoverPhrase')}</Text>
      <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{t('vault.recoverPhraseHelp')}</Text>
      <Text style={{ color: theme.error, fontWeight: '600' }}>{t('vault.dontScreenshot')}</Text>

      {GROUPS % 2 === 0 && groups.map((g, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ width: 90, color: theme.textSecondary }}>{t('vault.groupN', { n: i + 1 })}</Text>
          <TextInput
            value={g}
            onChangeText={(v) => setGroup(i, v)}
            placeholder={t('vault.eightDigits')}
            keyboardType="number-pad"
            autoComplete="off"
            placeholderTextColor={theme.textSecondary}
            style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text, letterSpacing: 2 }}
          />
        </View>
      ))}

      {progress ? (
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {t('vault.migrateProgress', { done: progress.done, total: progress.total })}
        </Text>
      ) : null}

      <Pressable
        onPress={() => void recover()}
        disabled={!phrase || busy}
        accessibilityRole="button"
        accessibilityLabel={t('vault.recoverPhrase')}
        style={{ padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: !phrase || busy ? 0.6 : 1 }}
      >
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('vault.recoverPhrase')}</Text>}
      </Pressable>
      <Pressable onPress={() => router.back()} style={{ alignItems: 'center', padding: 10 }}>
        <Text style={{ color: theme.textSecondary }}>{t('common.back')}</Text>
      </Pressable>
    </ScrollView>
  );
}
