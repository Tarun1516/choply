// Vault & privacy: recovery phrase flow, A4 migration trigger, disabled-tier
// upsell, and per-device session list. Existing implementation is kept
// intact for the migration / recovery-phrase flows; we add the per-device
// session list and a "Disabled for free tier" card for the upsell.
//
// Presentation: security is a sequence, so the plates are ordered the way a
// cook has to walk them — phrase, then encrypt what already exists, then the
// devices holding that key. State that used to be a colour (configured? nagging?
// free tier?) is now an icon plus a word: `circle-check` configured, `lock`
// not set up, `sparkles` for the upgrade path.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { api } from '@/lib/client';
import { runVaultMigration, loadMigrationPayload } from '@/lib/vaultMigration';
import { getVaultNagState, setVaultNagState, shouldShowVaultNag } from '@/lib/vaultNag';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Skeleton from '@/components/Skeleton';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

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
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('settings.vaultPrivacy')}</AppText>
          <Meta>{t('vault.encrypted')}</Meta>
        </View>
      </Reveal>

      {/* changes.md §9.2 — day 1/3/7 recovery-phrase nag. Dismissible; gone forever
         after day 7 so the cook isn't harassed long-term. */}
      {showNag ? (
        <Reveal index={1}>
          <Card level={2} style={[styles.nag, { borderColor: theme.inkBorder }]}>
            <View style={styles.nagHead}>
              <Icon name="lock" size={20} color={theme.ink} />
              <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>{t('vault.nagTitle')}</AppText>
            </View>
            <Meta>{t('vault.nagBody')}</Meta>
            <View style={styles.nagActions}>
              <Button
                label={t('vault.nagLater')}
                variant="outline"
                small
                onPress={() => {
                  // "Later" = suppress for the rest of today only; days 1/3/7
                  // each still get their one prompt.
                  setShowNag(false);
                  if (meId && daysSinceEnabled !== null) {
                    void setVaultNagState(meId, { lastShownDay: daysSinceEnabled, confirmed: false });
                  }
                }}
                style={styles.flex}
              />
              <Button
                label={t('vault.nagConfirm')}
                variant="support"
                small
                onPress={() => {
                  // Confirmed stored safely — the nag never appears again for
                  // this account (persisted, survives reinstall).
                  setShowNag(false);
                  if (meId) void setVaultNagState(meId, { lastShownDay: daysSinceEnabled, confirmed: true });
                }}
                style={styles.flex}
              />
            </View>
          </Card>
        </Reveal>
      ) : null}

      {/* Section 1 — Recovery phrase */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('vault.recoveryPhrase')} />
          <Card level={1} style={styles.plate}>
            {enabled === null ? (
              <View style={styles.loadingRow}>
                <Skeleton width="72%" height={14} />
                <Skeleton width="44%" height={14} />
              </View>
            ) : (
              <View style={styles.statusRow}>
                <StatusPill
                  icon={enabled ? 'circle-check' : 'lock'}
                  label={enabled ? t('vault.configured') : t('vault.notConfigured')}
                  tone={enabled ? 'ok' : 'neutral'}
                />
              </View>
            )}
            {enabled === null ? (
              <Meta>{t('common.loading')}</Meta>
            ) : enabled ? null : (
              <Meta>{t('vault.recoverPhraseHelp')}</Meta>
            )}
            <Button
              label={enabled ? t('vault.newRecoveryPhrase') : t('vault.setupVault')}
              onPress={() => router.push('/(auth)/vault-setup')}
              style={styles.primaryAction}
            />
            <Button
              label={t('vault.recoverPhrase')}
              variant="outline"
              onPress={() => router.push('/(auth)/vault-recover')}
              style={styles.secondaryAction}
            />
          </Card>
        </View>
      </Reveal>

      {/* Section 2 — Encrypt all existing recipes */}
      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title={t('vault.migratingRecipes')} />
          <Card level={1} style={styles.plate}>
            <Meta>{t('vault.recoveryPhraseWarning')}</Meta>
            <Button
              label={t('vault.migratingRecipes')}
              variant="support"
              loading={migrating}
              disabled={migrating}
              onPress={() => void startMigration()}
              style={styles.primaryAction}
            />
            {lastMigration ? (
              <Meta tabular>
                {t('vault.migrateProgress', { done: lastMigration.sealed, total: lastMigration.sealed + lastMigration.failed })}
              </Meta>
            ) : null}
          </Card>
        </View>
      </Reveal>

      {/* Section 3 — Disabled for free tier (upsell) */}
      {plan === 'free' ? (
        <Reveal index={4}>
          <MotionPressable
            onPress={() => router.push('/settings/billing')}
            accessibilityRole="button"
            accessibilityLabel={t('onboarding.vaultRequiredTitle')}
            style={[styles.upsell, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
          >
            <Icon name="sparkles" size={20} color={theme.ai} />
            <View style={styles.upsellCopy}>
              <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{t('onboarding.vaultRequiredTitle')}</AppText>
              <Meta>{t('paywall.upgradeTo', { plan: t('billing.pro') })}</Meta>
            </View>
            <Icon name="chevron-right" size={18} color={theme.textSecondary} />
          </MotionPressable>
        </Reveal>
      ) : null}

      {/* Section 4 — Per-device session list */}
      <Reveal index={5}>
        <View style={styles.section}>
          <SectionHeader title={t('inbox.activity')} />
          <Meta>{t('workspaces.auditSubtitle')}</Meta>
          {sessions.length === 0 ? (
            <EmptyState icon="users" title={t('common.empty')} />
          ) : (
            <Card padded={false}>
              {sessions.map((s, i) => (
                <View
                  key={s.id}
                  style={[styles.sessionRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.sessionCopy}>
                    <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{s.device}</AppText>
                    <Meta>{t('recipe.lastCooked', { date: new Date(s.lastActiveAt).toLocaleString() })}</Meta>
                  </View>
                  {!s.current ? (
                    <MotionPressable
                      onPress={() => void revokeSession(s.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('sharing.revoke')} ${s.device}`}
                      style={styles.revoke}
                    >
                      <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('sharing.revoke')}</AppText>
                    </MotionPressable>
                  ) : <StatusPill icon="circle-check" label={s.device} tone="ok" />}
                </View>
              ))}
            </Card>
          )}
        </View>
      </Reveal>

      <Reveal index={6}>
        <View style={styles.footer}>
          <Icon name="lock" size={14} color={theme.textSecondary} />
          <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>{t('vault.encrypted')}</AppText>
        </View>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  nag: { gap: spacing[3] },
  nagHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  nagActions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  primaryAction: { alignSelf: 'stretch' },
  secondaryAction: { alignSelf: 'stretch' },
  statusRow: { flexDirection: 'row' },
  loadingRow: { gap: spacing[2] },
  upsell: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[4], borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  upsellCopy: { flex: 1, gap: 2 },
  sessionRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 64, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  sessionCopy: { flex: 1, gap: 2 },
  revoke: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
