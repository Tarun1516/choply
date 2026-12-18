// NF5 — community substitution graph (new_features.md): browse what other home
// cooks use instead, look up a swap, contribute your own (Pro gate server-side).
//
// Presentation: three jobs in one scroll, so they are three plates in the order
// a cook uses them — look it up, contribute one, browse what everyone else
// agreed on. A hit is a lifted plate (it is the answer); a miss is a sentence.
// Upvotes carry a count and a glyph, never a tint.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert, Image } from 'react-native';
import { router } from 'expo-router';
import {
  browseSubstitutions, lookupSubstitution, contributeSubstitution, voteSubstitution,
  type Substitution,
} from '@/lib/endpoints';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Skeleton from '@/components/Skeleton';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { Illustrations } from '@/lib/illustrations';

export default function SubstitutionsScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<Substitution[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hit, setHit] = useState<Substitution | null>(null);
  const [searched, setSearched] = useState(false);
  const [ratioText, setRatioText] = useState('');
  const [techniqueDelta, setTechniqueDelta] = useState('');
  const [flavorNote, setFlavorNote] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await browseSubstitutions();
      setRows(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const lookup = async () => {
    if (!from.trim() || !to.trim()) return;
    try {
      const res = await lookupSubstitution(from.trim(), to.trim());
      setHit(res.substitution);
      setSearched(true);
    } catch (e) {
      // 402 on free-tier cap → point at the paywall; other errors surface.
      const code = e instanceof Error && e.message.includes('402') ? 'plan' : 'other';
      if (code === 'plan') router.push('/settings/billing');
      else setSearched(true);
    }
  };

  const contribute = async () => {
    if (!from.trim() || !to.trim()) return;
    try {
      await contributeSubstitution({
        fromKey: from.trim(),
        toKey: to.trim(),
        ratioText: ratioText.trim() || undefined,
        techniqueDelta: techniqueDelta.trim() || undefined,
        flavorNote: flavorNote.trim() || undefined,
      });
      setPending(true);
      track(ANALYTICS_EVENTS.substitutionContributed, { source: 'community' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (msg.includes('402') || msg.toLowerCase().includes('plan')) router.push('/settings/billing');
      else Alert.alert(t('common.error'), msg || 'Could not contribute');
    }
  };

  const reset = () => { setSearched(false); setHit(null); setPending(false); };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.substitutionsTitle')}</AppText>
            <Meta>{t('nf.substitutionsSubtitle')}</Meta>
          </View>
          <MotionPressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.done')}
            style={styles.done}
          >
            <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.done')}</AppText>
          </MotionPressable>
        </View>
      </Reveal>

      {/* 1 — Look a swap up. */}
      <Reveal index={1}>
        <Card level={1} style={styles.plate}>
          <Image
            source={Illustrations.substitution}
            style={styles.heroArt}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          <Input
            value={from}
            onChangeText={(v) => { setFrom(v); reset(); }}
            placeholder={t('nf.substitutionsFrom')}
            accessibilityLabel={t('nf.substitutionsFrom')}
          />
          <View style={styles.arrowRow}>
            <Icon name="arrow-right" size={14} color={theme.textSecondary} />
          </View>
          <Input
            value={to}
            onChangeText={(v) => { setTo(v); reset(); }}
            placeholder={t('nf.substitutionsTo')}
            accessibilityLabel={t('nf.substitutionsTo')}
          />
          <Button
            label={t('nf.substitutionsLookup')}
            onPress={() => void lookup()}
            disabled={!from.trim() || !to.trim()}
            style={styles.stretch}
          />

          {searched && !hit ? <Meta>{t('nf.substitutionsNoHit')}</Meta> : null}
          {hit ? (
            <View style={[styles.hit, { backgroundColor: theme.surfaceMuted }]}>
              <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{hit.fromKey} → {hit.toKey}</AppText>
              {hit.ratioText ? (
                <AppText style={[typeScale.body, { color: theme.text }]}>{t('nf.substitutionsRatio')}: {hit.ratioText}</AppText>
              ) : null}
              {hit.techniqueDelta ? <AppText style={[typeScale.body, { color: theme.text }]}>{hit.techniqueDelta}</AppText> : null}
              {hit.flavorNote ? <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{hit.flavorNote}</AppText> : null}
            </View>
          ) : null}
        </Card>
      </Reveal>

      {/* 2 — Contribute one. The three optional notes are what make a swap
          usable in the kitchen, so they are fields here rather than unused state. */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.substitutionsContribute')} />
          <Card level={1} style={styles.plate}>
            <Input
              value={ratioText}
              onChangeText={setRatioText}
              placeholder={t('nf.substitutionsRatio')}
              accessibilityLabel={t('nf.substitutionsRatio')}
            />
            <Input
              value={techniqueDelta}
              onChangeText={setTechniqueDelta}
              placeholder={t('nf.substitutionsTechnique')}
              accessibilityLabel={t('nf.substitutionsTechnique')}
            />
            <Input
              value={flavorNote}
              onChangeText={setFlavorNote}
              placeholder={t('nf.substitutionsFlavor')}
              accessibilityLabel={t('nf.substitutionsFlavor')}
            />
            <Button
              label={t('nf.substitutionsContribute')}
              variant="support"
              onPress={() => void contribute()}
              disabled={!from.trim() || !to.trim()}
              style={styles.stretch}
            />
            {pending ? <StatusPill icon="hourglass" label={t('nf.substitutionsPending')} tone="warn" /> : null}
          </Card>
        </View>
      </Reveal>

      {/* 3 — Browse the graph. */}
      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.substitutionsBrowse')} />
          {loading ? (
            <View
              style={styles.skeleton}
              accessibilityRole="progressbar"
              accessibilityLabel={t('common.loadingContent')}
              accessibilityState={{ busy: true }}
            >
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} height={84} radius={radius.card} />
              ))}
            </View>
          ) : rows.length === 0 ? (
            <EmptyState icon="arrow-up-down" title={t('nf.substitutionsNoHit')} />
          ) : (
            <View style={styles.list}>
              {rows.map((r, i) => (
                <Reveal key={r.id} index={i} distance={8}>
                  <Card padded={false}>
                    <View style={styles.rowHead}>
                      <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>
                        {r.fromKey} → {r.toKey}
                      </AppText>
                      <MotionPressable
                        onPress={() => void voteSubstitution(r.id).then(load)}
                        accessibilityRole="button"
                        accessibilityLabel={`+1 ${r.fromKey}`}
                        style={styles.vote}
                      >
                        <Icon name="arrow-up" size={14} color={theme.textSecondary} />
                        <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]} tabular>{r.upvotes}</AppText>
                      </MotionPressable>
                    </View>
                    <View style={styles.rowBody}>
                      {r.ratioText ? (
                        <AppText style={[typeScale.body, { color: theme.text }]}>{t('nf.substitutionsRatio')}: {r.ratioText}</AppText>
                      ) : null}
                      {r.techniqueDelta ? (
                        <AppText style={[typeScale.body, { color: theme.textSecondary }]}>{r.techniqueDelta}</AppText>
                      ) : null}
                      {r.flavorNote ? (
                        <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{r.flavorNote}</AppText>
                      ) : null}
                    </View>
                  </Card>
                </Reveal>
              ))}
            </View>
          )}
        </View>
      </Reveal>

      {error ? (
        <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  done: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  heroArt: { width: '100%', height: 150 },
  arrowRow: { alignItems: 'center', marginVertical: -spacing[2] },
  hit: { padding: spacing[3], borderRadius: radius.control, gap: spacing[1] },
  list: { gap: spacing[3] },
  rowHead: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[1],
  },
  rowBody: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[1] },
  vote: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44, paddingLeft: spacing[3] },
  stretch: { alignSelf: 'stretch' },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  skeleton: { gap: spacing[3] },
});
