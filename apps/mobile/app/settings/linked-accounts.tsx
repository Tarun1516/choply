// Connected apps: link the grocery and delivery apps a cook already uses, so
// Choply can read a pantry-matched catalog and send an *approved* list to that
// app's cart.
//
// The old screen made you paste an "auth code" into a text field, which is an
// OAuth developer flow leaking into the product — nobody has an auth code. A
// connection is now a decision, so it is drawn as one: a grid of app tiles, and
// a consent sheet that names the app, says exactly what Choply will be able to
// read and write, and requires an explicit Allow. Nothing is written until
// Allow is pressed; the server records the consent (granted or denied) before it
// stores anything.
//
// Colour: this screen carries no ember plate. Allow is the secondary — the same
// colour as the switches in Settings — because Allow is a yes/no consent rather
// than the screen's single primary action.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Modal, ScrollView } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { api } from '@/lib/client';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import ProviderMark from '@/components/ProviderMark';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

interface Scope { key: string; label: string; required: boolean }
interface Provider {
  id: string; name: string; category: string; brandColor: string;
  monogram: string; domain?: string | null; scopes: Scope[]; available: boolean; connected: boolean;
}
interface Connection {
  id: string; provider: string; name: string; status: string;
  scopes: string[]; accountLabel: string | null; connectedAt: string | null; lastSyncAt: string | null;
}
interface ConsentRequest {
  consentId: string; provider: string; name: string;
  scopes: Scope[]; expiresAt: string; statement: string;
}

export default function ConnectedAppsScreen() {
  const theme = useTheme();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [consent, setConsent] = useState<ConsentRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [catalog, links] = await Promise.all([
        api.get<{ data: Provider[] }>('/connections/providers'),
        api.get<{ data: Connection[] }>('/connections'),
      ]);
      setProviders(catalog.data);
      setConnections(links.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your linked apps');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const connectedByProvider = useMemo(() => {
    const map = new Map<string, Connection>();
    for (const c of connections) if (c.status === 'connected') map.set(c.provider, c);
    return map;
  }, [connections]);

  /** Step 1 of connecting: ask the server for a consent request. Nothing is
   *  granted yet — this only opens the sheet with what *would* be granted. */
  const startConsent = useCallback(async (provider: Provider) => {
    haptics.selection();
    setBusy(provider.id);
    try {
      const r = await api.post<{ data: ConsentRequest }>(`/connections/${provider.id}/authorize`, {});
      setConsent(r.data);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not start the connection');
    } finally {
      setBusy(null);
    }
  }, []);

  /** Step 2: the user's actual decision. `granted: false` is a recorded answer,
   *  not a silent dismissal. */
  const decide = useCallback(async (granted: boolean) => {
    if (!consent) return;
    const { provider, name } = consent;
    setBusy(provider);
    try {
      await api.post(`/connections/${provider}/consent`, { consentId: consent.consentId, granted });
      haptics.impact();
      setNotice(granted
        ? `${name} is connected. Choply can now send approved items to its cart.`
        : `You didn't allow Choply to connect to ${name}.`);
      setConsent(null);
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'That did not go through');
    } finally {
      setBusy(null);
    }
  }, [consent, load]);

  const sync = useCallback(async (provider: string, name: string) => {
    setBusy(provider);
    try {
      const r = await api.post<{ data: { items: number } }>(`/connections/${provider}/sync`, {});
      setNotice(`${name}: synced ${r.data.items} items`);
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setBusy(null);
    }
  }, [load]);

  const disconnect = useCallback(async (provider: string, name: string) => {
    setBusy(provider);
    try {
      await api.del(`/connections/${provider}`);
      setNotice(`${name} disconnected. Choply can no longer read or send anything to it.`);
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not disconnect');
    } finally {
      setBusy(null);
    }
  }, [load]);

  const connected = providers.filter((p) => connectedByProvider.has(p.id));
  const available = providers.filter((p) => !connectedByProvider.has(p.id));
  const active = consent ? providers.find((p) => p.id === consent.provider) : undefined;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">Linked apps</AppText>
          <Meta>Link the apps you already order from. Choply only sends a cart after you confirm it.</Meta>
        </View>
      </Reveal>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {notice ? (
        <Reveal>
          <View style={[styles.notice, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
            <Icon name="check-circle" size={18} color={theme.secondaryText} />
            <AppText style={[typeScale.caption, { color: theme.secondaryText, flex: 1 }]}>{notice}</AppText>
          </View>
        </Reveal>
      ) : null}

      {connected.length > 0 ? (
        <Reveal index={1}>
          <View style={styles.section}>
            <SectionHeader title="Linked" />
            <Card padded={false}>
              {connected.map((p, i) => {
                const link = connectedByProvider.get(p.id)!;
                const when = link.lastSyncAt ? new Date(link.lastSyncAt).toLocaleString() : null;
                return (
                  <View
                    key={p.id}
                    style={[
                      styles.connectedRow,
                      i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <ProviderMark brandColor={p.brandColor} monogram={p.monogram} domain={p.domain} size={44} />
                    <View style={styles.rowCopy}>
                      <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{p.name}</AppText>
                      <Meta>{when ? `Synced ${when}` : 'Connected'}</Meta>
                    </View>
                    <View style={styles.rowActions}>
                      <MotionPressable
                        onPress={() => void sync(p.id, p.name)}
                        disabled={busy === p.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Sync ${p.name}`}
                        hitSlop={8}
                        style={[styles.smallAction, { borderColor: theme.border }]}
                      >
                        <Icon name="arrows-clockwise" size={16} color={theme.secondaryText} />
                      </MotionPressable>
                      <MotionPressable
                        onPress={() => void disconnect(p.id, p.name)}
                        disabled={busy === p.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Disconnect ${p.name}`}
                        hitSlop={8}
                        style={[styles.smallAction, { borderColor: theme.border }]}
                      >
                        <Icon name="x" size={16} color={theme.error} />
                      </MotionPressable>
                    </View>
                  </View>
                );
              })}
            </Card>
          </View>
        </Reveal>
      ) : (
        <Reveal index={1}>
          <EmptyState
            icon="link"
            title="No apps connected yet"
            body="Connect one below and Choply can check its prices and build a cart for you."
          />
        </Reveal>
      )}

      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title="Available apps" />
          <View style={styles.grid}>
            {available.map((p) => (
              <MotionPressable
                key={p.id}
                onPress={() => void startConsent(p)}
                disabled={busy === p.id || !p.available}
                accessibilityRole="button"
                accessibilityLabel={`Connect ${p.name}`}
                style={[styles.tile, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <ProviderMark brandColor={p.brandColor} monogram={p.monogram} domain={p.domain} size={52} />
                <AppText style={[typeScale.titleMedium, { color: theme.text, marginTop: spacing[2] }]}>
                  {p.name}
                </AppText>
                <Meta>{p.category === 'quick_commerce' ? 'Grocery delivery' : p.category === 'marketplace' ? 'Marketplace' : 'Food delivery'}</Meta>
                <View style={[styles.tileCta, { backgroundColor: theme.secondarySoft }]}>
                  <AppText style={[typeScale.captionStrong, { color: theme.secondaryText }]}>
                    {busy === p.id ? 'Opening…' : 'Connect'}
                  </AppText>
                </View>
              </MotionPressable>
            ))}
          </View>
        </View>
      </Reveal>

      {/* ── The consent sheet ─────────────────────────────────────────────── */}
      <Modal visible={consent !== null} transparent animationType="slide" onRequestClose={() => setConsent(null)}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
            {consent ? (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
                <View style={styles.sheetHead}>
                  <ProviderMark
                    brandColor={active?.brandColor ?? theme.secondary}
                    monogram={active?.monogram ?? '?'}
                    domain={active?.domain ?? null}
                    size={56}
                  />
                  <AppText variant="title" style={styles.sheetTitle}>
                    Allow Choply to connect to {consent.name}?
                  </AppText>
                  <AppText style={[typeScale.caption, { color: theme.textSecondary, textAlign: 'center' }]}>
                    {consent.statement}
                  </AppText>
                </View>

                <View style={styles.scopeList}>
                  {consent.scopes.map((s) => (
                    <View key={s.key} style={styles.scopeRow}>
                      <Icon
                        name={s.required ? 'check-circle' : 'circle'}
                        size={18}
                        color={s.required ? theme.secondaryText : theme.textSecondary}
                      />
                      <View style={styles.scopeCopy}>
                        <AppText style={[typeScale.caption, { color: theme.text }]}>{s.label}</AppText>
                        <Meta>{s.required ? 'Required' : 'Optional'}</Meta>
                      </View>
                    </View>
                  ))}
                </View>

                <View style={[styles.assurance, { backgroundColor: theme.surfaceMuted }]}>
                  <Icon name="shield-check" size={18} color={theme.textSecondary} />
                  <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>
                    Choply never places an order on its own. Every cart is shown to you for confirmation
                    first, and you can disconnect at any time.
                  </AppText>
                </View>

                <View style={styles.sheetActions}>
                  <Button
                    label="Don't allow"
                    variant="quiet"
                    style={styles.sheetButton}
                    onPress={() => void decide(false)}
                    disabled={busy !== null}
                  />
                  <Button
                    label="Allow"
                    variant="support"
                    style={styles.sheetButton}
                    onPress={() => void decide(true)}
                    disabled={busy !== null}
                  />
                </View>
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  section: { gap: spacing[2] },
  connectedRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], minHeight: 72,
  },
  rowCopy: { flex: 1, gap: 2 },
  rowActions: { flexDirection: 'row', gap: spacing[2] },
  smallAction: {
    width: 44, height: 44, borderRadius: radius.pill, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  // Two columns: these are app icons, and app icons come in pairs.
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3] },
  tile: {
    flexGrow: 1, flexBasis: '45%', alignItems: 'center',
    paddingVertical: spacing[4], paddingHorizontal: spacing[3],
    borderRadius: radius.card, borderWidth: 1,
  },
  tileCta: {
    marginTop: spacing[3], paddingHorizontal: spacing[3], paddingVertical: 6,
    borderRadius: radius.pill,
  },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, maxHeight: '86%',
  },
  sheetBody: { padding: spacing[4], gap: spacing[3] },
  sheetHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginTop: spacing[2] },
  sheetHead: { alignItems: 'center', gap: spacing[2] },
  sheetTitle: { textAlign: 'center' },
  scopeList: { gap: spacing[2] },
  scopeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  scopeCopy: { flex: 1, gap: 1 },
  assurance: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control,
  },
  sheetActions: { flexDirection: 'row', gap: spacing[3] },
  sheetButton: { flex: 1 },
});
