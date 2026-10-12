// Vault recovery phrase onboarding (FR-6.5): CSPRNG 64-digit phrase, KEK→UMK
// hierarchy created on-device, wrapped blobs published to /me/keys. The server
// never sees the phrase or any plaintext key (docs/10 §2).
// UX copy verbatim per docs/10-Security-RBAC-E2E.md:189 — key loss = data loss by design.
//
// A4 — vault-setup is the entry point for "every recipe end-to-end encrypted":
// when the user finishes setup we generate a fresh collection DEK, wrap it
// under the UMK, and stash both in SecureStore + globalThis so the
// post-onboarding auto-migration hook can fire POST /me/vault/migrate without
// prompting the user again.
import { useState, useCallback } from 'react';
import { View, Text, Pressable, ScrollView, Alert, TextInput, ActivityIndicator, Image } from 'react-native';
import { router } from 'expo-router';
import * as Crypto from '@/lib/crypto';
import { api } from '@/lib/client';
import { buildMigrationPayload, vaultUmkStorageKey } from '@/lib/vaultMigration';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { Illustrations } from '@/lib/illustrations';

const CONFIRM_IDX = [2, 5, 7]; // ask 3 of the 8 groups back

export default function VaultSetupScreen() {
  const theme = useTheme();
  const [phrase, setPhrase] = useState<string[] | null>(null);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [busy, setBusy] = useState(false);

  const start = useCallback(() => {
    setPhrase(Crypto.generateRecoveryPhrase());
  }, []);

  const confirm = useCallback(async () => {
    if (!phrase) return;
    const ok = CONFIRM_IDX.every((idx, i) => answers[i]?.trim() === phrase[idx]);
    if (!ok) {
      Alert.alert(t('vault.tryAgainTitle'), t('vault.tryAgainBody'));
      return;
    }
    setBusy(true);
    try {
      // Everything below happens on-device; only wrapped blobs leave it.
      const material = await Crypto.createVaultMaterial(phrase);
      // The raw UMK persists ONLY under this account's scoped SecureStore key;
      // the migration loop resolves it via loadMigrationPayload (no globals).
      // The key upload below publishes wrapped blobs, never the UMK itself.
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
      Alert.alert(
        t('vault.enabledTitle'),
        t('vault.enabledBody'),
      );
      router.replace('/(tabs)/home');
    } catch (e) {
      Alert.alert(t('vault.couldNotSave'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [phrase, answers]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Image
        source={Illustrations.vaultSetup}
        style={{ width: '100%', height: 170, borderRadius: 14 }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
      />
      <Text style={{ fontSize: 18, fontWeight: '700', color: theme.text }}>{t('vault.title')}</Text>
      {!phrase ? (
        <>
          <Text style={{ color: theme.text }}>
            {t('vault.recoveryPhraseWarning')}
          </Text>
          <Pressable onPress={start} style={{ padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai }}>
            <Text style={{ color: theme.onAi, fontWeight: '700' }}>{t('vault.generatePhrase')}</Text>
          </Pressable>
          <Pressable onPress={() => router.back()} style={{ alignItems: 'center', padding: 10 }}>
            <Text style={{ color: theme.textSecondary }}>{t('vault.skipRemindLater')}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={{ color: theme.error, fontWeight: '600' }}>{t('vault.dontScreenshot')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {phrase.map((g, i) => (
              <View key={i} style={{ width: '48%', padding: 10, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{i + 1}</Text>
                <Text style={{ fontWeight: '700', letterSpacing: 2, color: theme.text }}>{g}</Text>
              </View>
            ))}
          </View>
          <Text style={{ fontWeight: '600', marginTop: 8, color: theme.text }}>{t('vault.confirmThreeGroups')}</Text>
          {CONFIRM_IDX.map((idx, i) => (
            <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ width: 80, color: theme.textSecondary }}>{t('vault.groupN', { n: idx + 1 })}</Text>
              <TextInput
                value={answers[i]}
                onChangeText={(v) => setAnswers((a) => a.map((x, j) => (j === i ? v : x)))}
                placeholder={t('vault.eightDigits')}
                keyboardType="number-pad"
                placeholderTextColor={theme.textSecondary}
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text }}
              />
            </View>
          ))}
          <Pressable onPress={() => void confirm()} disabled={busy} style={{ padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }}>
            {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('vault.confirmAndEnable')}</Text>}
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}
