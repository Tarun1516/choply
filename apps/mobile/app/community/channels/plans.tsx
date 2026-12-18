// Plans editor (Phase 5) — the channel owner prices their paid channel.
//
// Creating the first plan makes the channel paid; pausing the last one closes
// the shop window but does not un-pay the channel (existing subscribers keep
// their period). Every write is re-authorized by the API (owner + approved
// creator), so this screen only decides what to show.
//
// Presentation: one ruled list of plans with a status word (never a colour
// alone), and a single filled plate for the create action. Re-pricing is a
// confirm step first, because it changes what future subscribers are charged.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import {
  listChannelPlansForOwner, createChannelPlan, updateChannelPlan,
  type ChannelPlan,
} from '@/lib/endpoints';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Input from '@/components/Input';
import Tag from '@/components/Tag';
import { Meta, SectionHeader, StatusPill } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

type OwnerPlan = ChannelPlan & { active: boolean };

const inr = (minor: number) => `₹${(minor / 100).toLocaleString('en-IN')}`;

export default function PlansScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const theme = useTheme();
  const [plans, setPlans] = useState<OwnerPlan[]>([]);
  const [planName, setPlanName] = useState('');
  const [priceInr, setPriceInr] = useState('');
  const [interval, setInterval] = useState<'month' | 'year'>('month');
  const [trialDays, setTrialDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await listChannelPlansForOwner(id);
      setPlans(res.data ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const create = useCallback(async () => {
    const rupees = Number(priceInr);
    if (!id || !planName.trim() || !Number.isFinite(rupees) || rupees <= 0 || busy) return;
    setBusy(true);
    try {
      const trial = Number(trialDays);
      await createChannelPlan(id, {
        name: planName.trim(),
        priceMinor: Math.round(rupees * 100),
        interval,
        ...(Number.isFinite(trial) && trial > 0 ? { trialDays: Math.round(trial) } : {}),
      });
      setPlanName('');
      setPriceInr('');
      setTrialDays('');
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [id, planName, priceInr, interval, trialDays, busy, load]);

  const toggle = useCallback(async (plan: OwnerPlan) => {
    if (!id || busy) return;
    setBusy(true);
    try {
      await updateChannelPlan(id, plan.id, { active: !plan.active });
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [id, busy, load]);

  // Re-pricing is inline (Alert.prompt is iOS-only): the row opens an input
  // with the current price, and confirming applies it to new charges.
  const [repricing, setRepricing] = useState<{ planId: string; value: string } | null>(null);
  const applyReprice = useCallback(async () => {
    const rupees = Number(repricing?.value);
    if (!id || !repricing || !Number.isFinite(rupees) || rupees <= 0 || busy) return;
    setBusy(true);
    try {
      await updateChannelPlan(id, repricing.planId, { priceMinor: Math.round(rupees * 100) });
      setRepricing(null);
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [id, repricing, busy, load]);

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <View style={styles.body}>
        <Reveal>
          <View style={styles.header}>
            <View style={[styles.headerGlyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name="credit-card" size={20} color={theme.text} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="title" numberOfLines={2}>{name ?? t('community.paidChannel')}</AppText>
              <Meta>{t('community.plansEditorSubtitle')}</Meta>
            </View>
          </View>
        </Reveal>

        {/* Existing plans: paused ones included, each with its state word. */}
        <Reveal index={1}>
          <View style={styles.section}>
            <SectionHeader title={t('community.choosePlan')} />
            {plans.length === 0 ? (
              <Card style={styles.plate}>
                <Meta>{t('community.noPlansYet')}</Meta>
              </Card>
            ) : (
              <Card padded={false}>
                {plans.map((p, i) => (
                  <View
                    key={p.id}
                    style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                  >
                    <View style={styles.rowCopy}>
                      <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{p.name}</AppText>
                      <Meta tabular>{inr(p.priceMinor)} / {p.interval === 'year' ? 'yr' : 'mo'}{p.trialDays ? ` · ${p.trialDays}d trial` : ''}</Meta>
                      <Meta tabular>{t('community.creatorReceives')}: {inr(p.itemization.creatorMinor)}</Meta>
                    </View>
                    <View style={styles.rowActions}>
                      <StatusPill icon={p.active ? 'circle-check' : 'pause'} label={p.active ? t('community.planLive') : t('community.planPaused')} tone={p.active ? 'ok' : 'warn'} />
                      {repricing?.planId === p.id ? (
                        <View style={styles.repriceRow}>
                          <Input
                            value={repricing.value}
                            onChangeText={(value) => setRepricing({ planId: p.id, value })}
                            keyboardType="number-pad"
                            accessibilityLabel={t('community.newPrice')}
                            style={styles.repriceInput}
                          />
                          <Button label={t('common.save')} small inline onPress={() => void applyReprice()} loading={busy} />
                          <Button label={t('common.cancel')} variant="outline" small inline onPress={() => setRepricing(null)} />
                        </View>
                      ) : (
                        <Button
                          label={t('community.reprice')}
                          variant="outline"
                          small
                          inline
                          onPress={() => setRepricing({ planId: p.id, value: String(p.priceMinor / 100) })}
                        />
                      )}
                      <Button
                        label={p.active ? t('community.pausePlan') : t('community.resumePlan')}
                        variant="outline"
                        small
                        inline
                        onPress={() => void toggle(p)}
                      />
                    </View>
                  </View>
                ))}
              </Card>
            )}
          </View>
        </Reveal>

        {/* Create. */}
        <Reveal index={2}>
          <View style={styles.section}>
            <SectionHeader title={t('community.newPlan')} />
            <Card level={2} style={styles.plate}>
              <Input value={planName} onChangeText={setPlanName} placeholder={t('community.planName')} accessibilityLabel={t('community.planName')} />
              <Input value={priceInr} onChangeText={setPriceInr} placeholder={t('community.priceInr')} accessibilityLabel={t('community.priceInr')} keyboardType="number-pad" />
              <View style={styles.chipRail}>
                {(['month', 'year'] as const).map((k) => (
                  <Tag key={k} label={k === 'month' ? t('community.perMonth') : t('community.perYear')} selected={interval === k} onPress={() => setInterval(k)} />
                ))}
              </View>
              <Input value={trialDays} onChangeText={setTrialDays} placeholder={t('community.trialDaysOptional')} accessibilityLabel={t('community.trialDaysOptional')} keyboardType="number-pad" />
              <Button
                label={t('community.createPlan')}
                variant="action"
                onPress={() => void create()}
                disabled={!planName.trim() || !(Number(priceInr) > 0)}
                loading={busy}
                style={styles.stretch}
              />
              <Meta>{t('community.checkoutItemNote')}</Meta>
            </Card>
          </View>
        </Reveal>

        {error ? (
          <View style={[styles.errorRow, { borderColor: theme.border, backgroundColor: theme.surface }]}>
            <Meta>{error}</Meta>
          </View>
        ) : null}
        {!loaded ? <Meta>{t('common.loading')}</Meta> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1, paddingHorizontal: spacing[5], paddingTop: spacing[3], gap: spacing[5] },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  headerGlyph: { width: 36, height: 36, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  rowCopy: { flex: 1, gap: 2 },
  rowActions: { alignItems: 'flex-end', gap: spacing[2] },
  repriceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  repriceInput: { minWidth: 96 },
  chipRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  stretch: { alignSelf: 'stretch' },
  errorRow: { borderWidth: 1, padding: spacing[3] },
});
