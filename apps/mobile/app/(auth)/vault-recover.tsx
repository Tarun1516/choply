// Vault recovery on a new device (docs/10 §2.7, FR-6.5): the user enters their
// 64-digit recovery phrase; the device derives the KEK locally, proves phrase
// knowledge to the server via /me/keys/recovery-check (only an HMAC proof ever
// crosses the wire), unwraps the UMK and persists it account-scoped, then
// resumes the client-only migration loop against the restored DEK.
import { useCallback, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { spacing } from '@/lib/theme/tokens';
import { restoreVault, runVaultMigration } from '@/lib/vaultMigration';
import { api } from '@/lib/client';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Input from '@/components/Input';
import { Meta } from '@/components/ui';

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
      const payload = await restoreVault(phrase);
      if (!payload) {
        Alert.alert(t('vault.unrecoverableCopy'), t('vault.recoverPhraseHelp'));
        return;
      }
      // Resume sealing the remaining plaintext recipes with the restored DEK.
      const result = await runVaultMigration(
        { api, dekB64: payload.dekB64, wrappedDekB64: payload.wrappedDekB64 },
        (p) => setProgress({ done: p.sealed, total: p.total }),
      );
      Alert.alert(
        result.failed > 0 ? t('vault.couldNotSave') : t('vault.migrateComplete'),
        t('vault.migrateProgress', { done: result.sealed, total: result.total }),
      );
      router.replace('/(tabs)/home');
    } catch {
      Alert.alert(t('vault.unrecoverableCopy'), t('vault.recoverPhraseHelp'));
    } finally {
      setBusy(false);
    }
  }, [phrase, busy]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ paddingHorizontal: spacing[4], paddingTop: spacing[8], paddingBottom: spacing[8], gap: spacing[4] }}
    >
      <AppText style={[typeScale.title, { color: theme.text }]}>{t('vault.recoverPhrase')}</AppText>
      <AppText style={[typeScale.body, { color: theme.textSecondary }]}>{t('vault.recoverPhraseHelp')}</AppText>
      <AppText style={[typeScale.titleMedium, { color: theme.error }]}>{t('vault.dontScreenshot')}</AppText>

      {groups.map((g, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
          <AppText style={[typeScale.body, { width: 80, color: theme.textSecondary }]}>
            {t('vault.groupN', { n: i + 1 })}
          </AppText>
          <Input
            value={g}
            onChangeText={(v) => setGroup(i, v)}
            placeholder={t('vault.eightDigits')}
            keyboardType="number-pad"
            autoComplete="off"
            style={{ flex: 1 }}
          />
        </View>
      ))}

      {progress ? <Meta>{t('vault.migrateProgress', { done: progress.done, total: progress.total })}</Meta> : null}

      <Button
        label={busy ? 'Recovering…' : t('vault.recoverPhrase')}
        variant="action"
        loading={busy}
        disabled={!phrase}
        onPress={() => { void recover(); }}
      />
      <Button label="Back" variant="quiet" onPress={() => router.back()} />
    </ScrollView>
  );
}
