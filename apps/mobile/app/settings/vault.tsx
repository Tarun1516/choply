// Vault & privacy: recovery phrase flow, A4 migration trigger, disabled-tier
// upsell, and per-device session list. Existing implementation is kept
// intact for the migration / recovery-phrase flows; we add the per-device
// session list and a "Disabled for free tier" card for the upsell.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator, Alert } from 'react-native';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { runVaultMigration, loadMigrationPayload } from '@/lib/vaultMigration';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

interface MeResponse {
  vault_enabled?: boolean;
  vaultEnabled?: boolean;
  plan?: string;
}

interface MigrationResponse {
  userId: string;
  totalCandidates: number;
  sealed: number;
  failed: number;
  batches: number;
}

interface SessionEntry {
  id: string;
  device: string;
  lastActiveAt: string;
  current?: boolean;
}

export default function VaultSettingsScreen() {
  const theme = useTheme();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<string>('free');
  const [migrating, setMigrating] = useState(false);
  const [lastMigration, setLastMigration] = useState<MigrationResponse | null>(null);
  const [sessions, setSessions] = useState<SessionEntry[]>([]);

  const load = useCallback(async () => {
    try {
      const me = await api.get<MeResponse>('/me');
      setEnabled(me.vault_enabled ?? me.vaultEnabled ?? false);
      setPlan(me.plan ?? 'free');
    } catch {
      setEnabled(false);
    }
    try {
      const res = await api.get<{ data: SessionEntry[] }>('/me/sessions');
      setSessions(res.data ?? []);
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startMigration = useCallback(async () => {
    if (migrating) return;
    setMigrating(true);
    try {
      // Account-scoped key loading (docs/10 §2.8): resolves this account's UMK
      // from SecureStore and the authoritative server envelope on-device. The
      // unwrapped DEK never leaves the process; no legacy global key is used.
      const payload = await loadMigrationPayload({ api, secureStore: await import('expo-secure-store') });
      if (!payload) {
        Alert.alert(t('vault.setupVault'), t('vault.writeDown'));
        return;
      }
      const result = await runVaultMigration({
        api,
        dekB64: payload.dekB64,
        wrappedDekB64: payload.wrappedDekB64,
      }, (p) => setLastMigration({ userId: '', totalCandidates: p.total, sealed: p.sealed, failed: p.failed, batches: 1 }));
      setLastMigration({ userId: '', totalCandidates: result.total, sealed: result.sealed, failed: result.failed, batches: 1 });
      setEnabled(true);
      if (result.failed > 0) {
        // A per-recipe 409 (concurrent edit) or network error surfaces the count
        // rather than claiming completion; the next pass resumes the remaining
        // work list (docs/10 §2.8 full-archive finalization).
        Alert.alert(t('vault.couldNotSave'), t('vault.migrateProgress', { done: result.sealed, total: result.total }));
      } else {
        Alert.alert(t('vault.migrateComplete'), t('vault.migrateProgress', { done: result.sealed, total: result.total }));
      }
    } catch (e) {
      Alert.alert(t('vault.couldNotSave'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setMigrating(false);
    }
  }, [migrating]);

  const revokeSession = useCallback(async (sessionId: string) => {
    try {
      await api.post(`/me/sessions/${sessionId}/revoke`, {}, `revoke-${sessionId}-${Date.now()}`);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, []);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('settings.vaultPrivacy')}</Text>

      {/* Section 1 — Recovery phrase */}
      <View style={{ padding: 14, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <Text style={{ fontWeight: '700', color: theme.text }}>{t('vault.recoveryPhrase')}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          {enabled === null
            ? t('common.loading')
            : enabled
              ? t('vault.configured')
              : t('vault.recoverPhraseHelp')}
        </Text>
        <Pressable
          onPress={() => router.push('/(auth)/vault-setup')}
          accessibilityRole="button"
          accessibilityLabel={enabled ? t('vault.newRecoveryPhrase') : t('vault.setupVault')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai }}
        >
          <Text style={{ color: theme.onAi, fontWeight: '700' }}>{enabled ? t('vault.newRecoveryPhrase') : t('vault.setupVault')}</Text>
        </Pressable>
        <Pressable
          onPress={() => router.push('/(auth)/vault-recover')}
          accessibilityRole="button"
          accessibilityLabel={t('vault.recoverPhrase')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <Text style={{ color: theme.text, fontWeight: '700' }}>{t('vault.recoverPhrase')}</Text>
        </Pressable>
      </View>

      {/* Section 2 — Encrypt all existing recipes */}
      <View style={{ padding: 14, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <Text style={{ fontWeight: '700', color: theme.text }}>{t('vault.migratingRecipes')}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          {t('vault.recoveryPhraseWarning')}
        </Text>
        <Pressable
          onPress={() => void startMigration()}
          disabled={migrating}
          accessibilityRole="button"
          accessibilityLabel={t('vault.migratingRecipes')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: migrating ? 0.6 : 1 }}
        >
          {migrating ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('vault.migratingRecipes')}</Text>}
        </Pressable>
        {lastMigration ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
            {t('vault.migrateProgress', { done: lastMigration.sealed, total: lastMigration.sealed + lastMigration.failed })}
          </Text>
        ) : null}
      </View>

      {/* Section 3 — Disabled for free tier (upsell) */}
      {plan === 'free' ? (
        <View style={{ padding: 14, borderRadius: 16, gap: 6, backgroundColor: theme.warning, opacity: 0.95 }}>
          <Text style={{ fontWeight: '700', color: theme.onPrimary }}>{t('onboarding.vaultRequiredTitle')}</Text>
          <Text style={{ color: theme.onPrimary, fontSize: 12 }}>
            {t('paywall.upgradeTo', { plan: t('billing.pro') })}
          </Text>
        </View>
      ) : null}

      {/* Section 4 — Per-device session list */}
      <View style={{ padding: 14, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <Text style={{ fontWeight: '700', color: theme.text }}>{t('inbox.activity')}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {t('workspaces.auditSubtitle')}
        </Text>
        {sessions.length === 0 ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('common.empty')}</Text>
        ) : (
          sessions.map((s) => (
            <View key={s.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.border }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontWeight: '600' }}>{s.device}</Text>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('recipe.lastCooked', { date: new Date(s.lastActiveAt).toLocaleString() })}</Text>
              </View>
              {!s.current ? (
                <Pressable onPress={() => void revokeSession(s.id)} accessibilityRole="button" accessibilityLabel={t('sharing.revoke')}>
                  <Text style={{ color: theme.error, fontWeight: '600' }}>{t('sharing.revoke')}</Text>
                </Pressable>
              ) : null}
            </View>
          ))
        )}
      </View>

      <Text style={{ color: theme.textSecondary, fontSize: 11 }}>
        {t('vault.encrypted')}
      </Text>
    </ScrollView>
  );
}
