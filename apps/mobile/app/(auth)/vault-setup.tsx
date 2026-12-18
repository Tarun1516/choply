// Vault recovery phrase onboarding (FR-6.5): CSPRNG 64-digit phrase, KEK→UMK
// hierarchy created on-device, wrapped blobs published to /me/keys. The server
// never sees the phrase or any plaintext key (docs/10 §2). UX copy per
// docs/10-Security-RBAC-E2E.md §2.7 — key loss = data loss by design.
//
// On success the UMK persists ONLY under this account's scoped SecureStore key
// so the migration loop can resolve it (no globals).
import { useCallback, useState } from 'react';
import { Alert, ScrollView, View, Image } from 'react-native';
import { router } from 'expo-router';
import * as Crypto from '@/lib/crypto';
import { api } from '@/lib/client';
import { buildMigrationPayload, vaultUmkStorageKey } from '@/lib/vaultMigration';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { pickConfirmIndices } from '@/lib/recoveryPhrase';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Input from '@/components/Input';
import { Illustrations } from '@/lib/illustrations';

export default function VaultSetupScreen() {
  const theme = useTheme();
  const [phrase, setPhrase] = useState<string[] | null>(null);
  const [confirmIdx, setConfirmIdx] = useState<number[]>(pickConfirmIndices);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [busy, setBusy] = useState(false);

  const start = useCallback(() => {
    setPhrase(Crypto.generateRecoveryPhrase());
    setConfirmIdx(pickConfirmIndices());
  }, []);

  const confirm = useCallback(async () => {
    if (!phrase) return;
    const ok = confirmIdx.every((idx, i) => answers[i]?.trim() === phrase[idx]);
    if (!ok) {
      Alert.alert(t('vault.tryAgainTitle'), t('vault.tryAgainBody'));
      return;
    }
    setBusy(true);
    try {
      // Everything below happens on-device; only wrapped blobs leave it.
      const material = await Crypto.createVaultMaterial(phrase);
      await api.put('/me/keys', {
        boxPubkey: Crypto.toHex(Crypto.b64ToBytes(material.publicKeyB64)),
        salt: Crypto.toHex(Crypto.b64ToBytes(material.saltB64)),
        wrappedUmk: Crypto.toHex(Crypto.b64ToBytes(material.wrappedUmkB64)),
        wrappedIdentityPrivkey: Crypto.toHex(Crypto.b64ToBytes(material.wrappedIdentityPrivkeyB64)),
        verifyTag: material.verifyTagHex,
      });
      const me = await api.get<{ id: string }>('/me');
      const migration = await buildMigrationPayload(material.umkB64);
      if (migration) {
        const SecureStore = await import('expo-secure-store');
        await SecureStore.setItemAsync(vaultUmkStorageKey(me.id), material.umkB64);
      }
      Alert.alert(t('vault.enabledTitle'), t('vault.enabledBody'));
      router.replace('/(auth)/onboarding');
    } catch (e) {
      Alert.alert(t('vault.couldNotSave'), e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  }, [phrase, answers, confirmIdx]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ paddingHorizontal: spacing[4], paddingTop: spacing[8], paddingBottom: spacing[8], gap: spacing[4] }}
    >
      <AppText style={[typeScale.title, { color: theme.text }]}>{t('vault.title')}</AppText>
      {!phrase ? (
        <>
          <Image
            source={Illustrations.vault}
            style={{ width: '100%', height: 180 }}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
            {t('vault.recoveryPhraseWarning')}
          </AppText>
          <Button label={t('vault.generatePhrase')} variant="action" onPress={start} />
          <Button label={t('vault.skipRemindLater')} variant="quiet" onPress={() => router.back()} />
        </>
      ) : (
        <>
          <AppText style={[typeScale.titleMedium, { color: theme.error }]}>{t('vault.dontScreenshot')}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] }}>
            {phrase.map((g, i) => (
              <View
                key={i}
                style={{
                  width: '48%',
                  padding: spacing[3],
                  borderRadius: radius.card,
                  backgroundColor: theme.surface,
                  borderWidth: 1,
                  borderColor: theme.border,
                }}
              >
                <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{i + 1}</AppText>
                <AppText style={[typeScale.titleMedium, { color: theme.text, letterSpacing: 2 }]} tabular>
                  {g}
                </AppText>
              </View>
            ))}
          </View>
          <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{t('vault.confirmThreeGroups')}</AppText>
          {confirmIdx.map((idx, i) => (
            <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
              <AppText style={[typeScale.body, { width: 80, color: theme.textSecondary }]}>
                {t('vault.groupN', { n: idx + 1 })}
              </AppText>
              <Input
                value={answers[i]}
                onChangeText={(v) => setAnswers((a) => a.map((x, j) => (j === i ? v : x)))}
                placeholder={t('vault.eightDigits')}
                keyboardType="number-pad"
                style={{ flex: 1 }}
              />
            </View>
          ))}
          <Button
            label={busy ? 'Securing…' : t('vault.confirmAndEnable')}
            variant="action"
            loading={busy}
            onPress={() => { void confirm(); }}
          />
          <AppText style={[typeScale.caption, { color: theme.error, textAlign: 'center' }]}>
            {t('vault.noSkipNote')}
          </AppText>
        </>
      )}
    </ScrollView>
  );
}
