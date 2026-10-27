// Vault & privacy: recovery phrase flow, A4 migration trigger, disabled-tier
// upsell, and per-device session list. Existing implementation is kept
// intact for the migration / recovery-phrase flows; we add the per-device
// session list and a "Disabled for free tier" card for the upsell.
import { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, Pressable, ActivityIndicator, Alert } from 'react-native';
import { typeScale } from '@choply/config';
import { router } from 'expo-router';
import { api } from '@/lib/client';
import { runVaultMigration, loadMigrationPayload } from '@/lib/vaultMigration';
import { getVaultNagState, setVaultNagState, shouldShowVaultNag } from '@/lib/vaultNag';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface MeResponse {
  id?: string;
  vault_enabled?: boolean;
  vaultEnabled?: boolean;
  plan?: string;
  vaultEnabledAt?: string | null;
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
  // changes.md §9.2: day 1/3/7 recovery-phrase nag. Dismissible permanently after day 7.
  const [showNag, setShowNag] = useState(false);
  const [meId, setMeId] = useState<string | null>(null);
  const [daysSinceEnabled, setDaysSinceEnabled] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const me = await api.get<MeResponse>('/me');
      const vEnabled = me.vault_enabled ?? me.vaultEnabled ?? false;
      setEnabled(vEnabled);
      setPlan(me.plan ?? 'free');
      if (vEnabled && me.vaultEnabledAt && me.id) {
        const enabledAt = new Date(me.vaultEnabledAt).getTime();
        const now = Date.now();
        const days = Math.floor((now - enabledAt) / 86400000);
        // changes.md §9.2 — days 1/3/7, once per day, never again once the
        // user confirms the phrase is stored safely (persisted per account).
        const nagState = await getVaultNagState(me.id);
        setShowNag(shouldShowVaultNag(nagState, days));
        setMeId(me.id);
        setDaysSinceEnabled(days);
      } else {
        setShowNag(false);
      }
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
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('settings.vaultPrivacy')}</AppText>

      {/* changes.md §9.2 — day 1/3/7 recovery-phrase nag. Dismissible; gone forever
         after day 7 so the cook isn't harassed long-term. */}
      {showNag && (
        <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.warning, opacity: 0.95 }}>
          <AppText style={{ fontWeight: '700', color: theme.onWarning }}>{t('vault.nagTitle')}</AppText>
          <AppText style={{ color: theme.onWarning, ...typeScale.caption }}>{t('vault.nagBody')}</AppText>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Pressable
              onPress={() => {
                // "Later" = suppress for the rest of today only; days 1/3/7
                // each still get their one prompt.
                setShowNag(false);
                if (meId && daysSinceEnabled !== null) {
                  void setVaultNagState(meId, { lastShownDay: daysSinceEnabled, confirmed: false });
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={t('vault.nagLater')}
              style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
            >
              <AppText style={{ color: theme.text, fontWeight: '700' }}>{t('vault.nagLater')}</AppText>
            </Pressable>
            <Pressable
              onPress={() => {
                // Confirmed stored safely — the nag never appears again for
                // this account (persisted, survives reinstall).
                setShowNag(false);
                if (meId) void setVaultNagState(meId, { lastShownDay: daysSinceEnabled, confirmed: true });
              }}
              accessibilityRole="button"
              accessibilityLabel={t('vault.nagConfirm')}
              style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
            >
              <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('vault.nagConfirm')}</AppText>
            </Pressable>
          </View>
        </View>
      )}

      {/* Section 1 — Recovery phrase */}
      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('vault.recoveryPhrase')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>
          {enabled === null
            ? t('common.loading')
            : enabled
              ? t('vault.configured')
              : t('vault.recoverPhraseHelp')}
        </AppText>
        <Pressable
          onPress={() => router.push('/(auth)/vault-setup')}
          accessibilityRole="button"
          accessibilityLabel={enabled ? t('vault.newRecoveryPhrase') : t('vault.setupVault')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai }}
        >
          <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{enabled ? t('vault.newRecoveryPhrase') : t('vault.setupVault')}</AppText>
        </Pressable>
        <Pressable
          onPress={() => router.push('/(auth)/vault-recover')}
          accessibilityRole="button"
          accessibilityLabel={t('vault.recoverPhrase')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <AppText style={{ color: theme.text, fontWeight: '700' }}>{t('vault.recoverPhrase')}</AppText>
        </Pressable>
      </View>

      {/* Section 2 — Encrypt all existing recipes */}
      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('vault.migratingRecipes')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>
          {t('vault.recoveryPhraseWarning')}
        </AppText>
        <Pressable
          onPress={() => void startMigration()}
          disabled={migrating}
          accessibilityRole="button"
          accessibilityLabel={t('vault.migratingRecipes')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: migrating ? 0.6 : 1 }}
        >
          {migrating ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('vault.migratingRecipes')}</AppText>}
        </Pressable>
        {lastMigration ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {t('vault.migrateProgress', { done: lastMigration.sealed, total: lastMigration.sealed + lastMigration.failed })}
          </AppText>
        ) : null}
      </View>

      {/* Section 3 — Disabled for free tier (upsell) */}
      {plan === 'free' ? (
        <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.warning, opacity: 0.95 }}>
          <AppText style={{ fontWeight: '700', color: theme.onWarning }}>{t('onboarding.vaultRequiredTitle')}</AppText>
          <AppText style={{ color: theme.onWarning, ...typeScale.caption }}>
            {t('paywall.upgradeTo', { plan: t('billing.pro') })}
          </AppText>
        </View>
      ) : null}

      {/* Section 4 — Per-device session list */}
      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('inbox.activity')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
          {t('workspaces.auditSubtitle')}
        </AppText>
        {sessions.length === 0 ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('common.empty')}</AppText>
        ) : (
          sessions.map((s) => (
            <View key={s.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border }}>
              <View style={{ flex: 1 }}>
                <AppText style={{ color: theme.text, fontWeight: '600' }}>{s.device}</AppText>
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('recipe.lastCooked', { date: new Date(s.lastActiveAt).toLocaleString() })}</AppText>
              </View>
              {!s.current ? (
                <Pressable onPress={() => void revokeSession(s.id)} accessibilityRole="button" accessibilityLabel={t('sharing.revoke')}>
                  <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('sharing.revoke')}</AppText>
                </Pressable>
              ) : null}
            </View>
          ))
        )}
      </View>

      <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
        {t('vault.encrypted')}
      </AppText>
    </ScrollView>
  );
}
