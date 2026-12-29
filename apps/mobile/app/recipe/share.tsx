// Share-link manager + cook-together start (F6). Creates links, copies them and
// revokes them. Public viewers open /v1/public/r/:token/view; the server stores
// only hashes and rebuilds an active link for its owner.
//
// Presentation: "Paper & Ink". A link's state used to ride on a colour; it now
// rides on a StatusPill — icon plus word, value-ranked — because a monochrome
// world has no hue to spend on "expired" versus "revoked".
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ActivityIndicator, Platform, Share, StyleSheet } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import CopyButton from '@/components/CopyButton';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { Screen, SectionHeader, StatusPill, Meta } from '@/components/ui';
import { api } from '@/lib/client';
import { joinCookTogether } from '@/lib/endpoints';
import { newIdempotencyKey } from '@/lib/idempotency';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import Reveal from '@/lib/motion/Reveal';

interface ShareLinkRow {
  id: string;
  permission: string;
  state: string;
  expiresAt: string | null;
  revokedAt: string | null;
  viewCount: number;
  createdAt: string;
  url: string | null;
}

/** State → value-ranked pill. Nothing here relies on a hue to be readable. */
function stateTone(state: string): { tone: 'ok' | 'warn' | 'bad'; icon: 'circle-check' | 'clock' | 'circle-minus' } {
  if (state === 'active') return { tone: 'ok', icon: 'circle-check' };
  if (state === 'expired') return { tone: 'warn', icon: 'clock' };
  return { tone: 'bad', icon: 'circle-minus' };
}

export default function ShareScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [links, setLinks] = useState<ShareLinkRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The link made on this visit: shown first, with its copy button.
  const [fresh, setFresh] = useState<{ id: string; url: string } | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  // FR-6.2 join-via-link: recipients paste the session id + join code the
  // host shares (deep-link auto-join is the planned upgrade).
  const [joinId, setJoinId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);

  const join = useCallback(async () => {
    if (!joinId.trim() || !joinCode.trim()) return;
    setJoining(true);
    try {
      await joinCookTogether(joinId.trim(), joinCode.trim());
      router.push(`/cook-together/${joinId.trim()}`);
    } catch (e) {
      setError(`${t('sharing.joinFailed')}: ${e instanceof Error ? e.message : t('errors.unknown')}`);
    } finally {
      setJoining(false);
    }
  }, [joinId, joinCode]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ data: ShareLinkRow[] }>(`/recipes/${id}/share-links`);
      setLinks(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const createLink = useCallback(async () => {
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ linkId: string; url: string; permission: string }>(
        `/recipes/${id}/share-links`,
        { permission: 'view' },
        newIdempotencyKey(),
      );
      track(ANALYTICS_EVENTS.shareLinkCreated, { permission: res.permission });
      setFresh({ id: res.linkId, url: res.url });
      await load();
    } catch (e) {
      setError(`${t('recipe.couldNotCreateShareLink')}: ${e instanceof Error ? e.message : t('errors.unknown')}`);
    } finally {
      setBusy(false);
    }
  }, [id, load]);

  const revoke = useCallback(async () => {
    const linkId = revoking;
    setRevoking(null);
    if (!linkId) return;
    try {
      await api.del(`/recipes/${id}/share-links/${linkId}`);
      setFresh((f) => (f?.id === linkId ? null : f));
      await load();
    } catch (e) {
      setError(`${t('recipe.revokeFailed')}: ${e instanceof Error ? e.message : t('errors.unknown')}`);
    }
  }, [id, load, revoking]);

  const joinDisabled = joining || !joinId.trim() || !joinCode.trim();

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">{t('recipe.shareThisRecipe')}</AppText>
          <Meta>{t('recipe.shareBody')}</Meta>
        </View>
      </Reveal>

      {error ? (
        <View style={[styles.note, { backgroundColor: theme.errorSoft, borderColor: theme.inkBorder }]}>
          <Icon name="octagon-alert" size={18} color={theme.text} />
          <AppText tone="secondary" variant="caption" style={styles.noteText}>{error}</AppText>
        </View>
      ) : null}

      {/* The screen's one filled plate: creating a link is the job here. */}
      <Reveal index={1}>
        <Button label={t('sharing.createLink')} variant="action" loading={busy} onPress={() => { void createLink(); }} style={styles.createButton} />
      </Reveal>

      {fresh ? (
        <Card level={1} style={styles.linkCard}>
          <AppText variant="titleMedium">{t('recipe.shareLinkReady')}</AppText>
          <AppText selectable numberOfLines={2} style={[typeScale.body, { color: theme.textSecondary }]}>{fresh.url}</AppText>
          <CopyButton value={fresh.url} />
          <Button label={t('sharing.revoke')} variant="quiet" onPress={() => setRevoking(fresh.id)} />
          {/* The system share sheet exists on phones; a browser may not have one. */}
          {Platform.OS !== 'web' ? (
            <Button
              label={t('recipe.share')}
              variant="quiet"
              icon={<Icon name="share" size={18} color={theme.text} />}
              onPress={() => { void Share.share({ message: t('recipe.shareMessage', { url: fresh.url }) }); }}
            />
          ) : null}
        </Card>
      ) : null}

      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={theme.textSecondary} />
          <Meta>{t('common.loading')}</Meta>
        </View>
      ) : null}

      {!loading && links.length === 0 && !error ? (
        <View style={[styles.emptyPlate, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <Icon name="link" size={20} color={theme.textSecondary} />
          <Meta>{t('recipe.noLinksYet')}</Meta>
        </View>
      ) : null}

      {links.filter((l) => l.id !== fresh?.id).map((l, i) => {
        const tone = stateTone(l.state);
        return (
          <Reveal key={l.id} index={Math.min(i + 2, 6)} distance={8}>
            <Card level={1} style={styles.linkCard}>
              <AppText numberOfLines={1} style={[typeScale.body, { color: theme.textSecondary }]}>
                {t('recipe.linkCreated', { date: new Date(l.createdAt).toLocaleDateString(), views: l.viewCount })}
              </AppText>
              {l.url ? <CopyButton value={l.url} /> : null}
              <View style={styles.linkMeta}>
                <StatusPill icon={tone.icon} label={l.state.charAt(0).toUpperCase() + l.state.slice(1)} tone={tone.tone} />
                <Meta>{l.permission.replace('_', ' ')}</Meta>
                {l.state === 'active' ? (
                  <Pressable
                    onPress={() => setRevoking(l.id)}
                    accessibilityRole="button"
                    accessibilityLabel={t('sharing.revoke')}
                    style={styles.revokeButton}
                  >
                    <Icon name="circle-minus" size={14} color={theme.error} />
                    <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('sharing.revoke')}</AppText>
                  </Pressable>
                ) : null}
              </View>
            </Card>
          </Reveal>
        );
      })}

      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel={t('common.done')}
        style={styles.doneButton}
      >
        <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('common.done')}</AppText>
      </Pressable>

      {/* FR-6.2 join a shared cook-together session with id + code */}
      <Card level={1}>
        <SectionHeader title={t('sharing.joinTitle')} />
        <Meta>{t('sharing.joinBody')}</Meta>
        <Input
          value={joinId}
          onChangeText={setJoinId}
          placeholder={t('sharing.joinSessionPlaceholder')}
          autoCapitalize="none"
          style={styles.joinInput}
        />
        <Input
          value={joinCode}
          onChangeText={setJoinCode}
          placeholder={t('sharing.joinCodePlaceholder')}
          autoCapitalize="none"
          style={styles.joinInput}
        />
        <Button
          label={t('sharing.joinAction')}
          variant="outline"
          loading={joining}
          disabled={joinDisabled}
          onPress={() => { void join(); }}
          style={styles.joinButton}
        />
      </Card>
      <ConfirmDialog
        visible={revoking !== null}
        title={t('recipe.revokeLinkTitle')}
        message={t('recipe.revokeLinkBody')}
        confirmLabel={t('sharing.revoke')}
        tone="danger"
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[2] },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
  noteText: { flex: 1 },
  createButton: { width: '100%' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingVertical: spacing[2] },
  emptyPlate: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[4], borderRadius: radius.card, borderWidth: 1, minHeight: 56,
  },
  linkCard: { gap: spacing[3] },
  linkMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], flexWrap: 'wrap' },
  revokeButton: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    minHeight: 44, paddingHorizontal: spacing[1],
  },
  doneButton: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[4] },
  joinInput: { marginTop: spacing[2] },
  joinButton: { width: '100%', marginTop: spacing[3] },
});
