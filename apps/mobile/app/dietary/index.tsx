// NF7 — health guardian (new_features.md): household allergy/condition
// profiles enforced across recipes, live sessions, swaps and carts.
//
// Presentation: safety information is the one place a monochrome system has to
// be careful, so severity never rides on a tint — every profile states its
// severity as an icon plus its own word ("Fatal", "Moderate", "Mild"), and a
// conflict states the member and the ingredient in a row led by an alert glyph.
// The check is the screen's primary action.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import {
  listDietaryProfiles, createDietaryProfile, deleteDietaryProfile, updateDietaryProfile, evaluateDietary,
  type DietaryProfile,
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
import { Illustrations } from '@/lib/illustrations';
import Icon, { type IconName } from '@/components/Icon';
import Input from '@/components/Input';
import Skeleton from '@/components/Skeleton';
import Tag from '@/components/Tag';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

const SEVERITIES: Array<{ key: 'fatal' | 'moderate' | 'mild'; labelKey: string }> = [
  { key: 'fatal', labelKey: 'nf.dietaryFatal' },
  { key: 'moderate', labelKey: 'nf.dietaryModerate' },
  { key: 'mild', labelKey: 'nf.dietaryMild' },
];

/** Severity is meaning, so it is carried by a mark and a word — never a tint. */
const SEVERITY_MARK: Record<'fatal' | 'moderate' | 'mild', { icon: IconName; tone: 'bad' | 'warn' | 'ok' }> = {
  fatal: { icon: 'octagon-alert', tone: 'bad' },
  moderate: { icon: 'triangle-alert', tone: 'warn' },
  mild: { icon: 'info', tone: 'ok' },
};

export default function DietaryScreen() {
  const theme = useTheme();
  const [profiles, setProfiles] = useState<DietaryProfile[]>([]);
  const [memberName, setMemberName] = useState('');
  const [triggers, setTriggers] = useState('');
  const [kind, setKind] = useState<'allergy' | 'condition' | 'preference'>('allergy');
  const [severity, setSeverity] = useState<'fatal' | 'moderate' | 'mild'>('moderate');
  const [checkText, setCheckText] = useState('');
  const [conflicts, setConflicts] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Inline edit of an existing profile (triggers + severity + active).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTriggers, setEditTriggers] = useState('');
  const [editSeverity, setEditSeverity] = useState<'fatal' | 'moderate' | 'mild'>('moderate');

  const load = useCallback(async () => {
    try {
      const res = await listDietaryProfiles();
      setProfiles(res.data);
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

  const add = async () => {
    if (!memberName.trim() || !triggers.trim()) return;
    try {
      await createDietaryProfile({
        note: null,
        memberName: memberName.trim(),
        kind,
        allergens: kind === 'preference' ? [] : triggers.split(',').map((s) => s.trim()).filter(Boolean),
        conditions: kind === 'preference' ? triggers.split(',').map((s) => s.trim()).filter(Boolean) : [],
        severity,
        active: true,
      });
      setMemberName('');
      setTriggers('');
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : 'Could not save');
    }
  };

  const check = async () => {
    const ingredients = checkText.split(',').map((s) => s.trim()).filter(Boolean);
    if (ingredients.length === 0) return;
    try {
      const res = await evaluateDietary(ingredients);
      setConflicts(res.conflicts.map((c) => `${c.memberName}: ${c.matchedOn.join(', ')}`));
      track(ANALYTICS_EVENTS.guardianCheck, { surface: 'evaluate', conflicts: res.conflicts.length });
    } catch {
      setConflicts([]);
    }
  };

  const saveProfile = async (p: DietaryProfile) => {
    const list = editTriggers.split(',').map((x) => x.trim()).filter(Boolean);
    try {
      await updateDietaryProfile(p.id, {
        severity: editSeverity,
        allergens: p.kind === 'preference' ? p.allergens : list,
        conditions: p.kind === 'preference' ? list : p.conditions,
      });
      setEditingId(null);
      await load();
    } catch (e) { Alert.alert(t('common.error'), e instanceof Error ? e.message : 'Could not save'); }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.dietaryTitle')}</AppText>
            <Meta>{t('nf.dietarySubtitle')}</Meta>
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

      {/* ── The household ───────────────────────────────────────────────── */}
      <Reveal index={1}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.dietaryTitle')} />
          {loading ? (
            <View
              style={styles.skeleton}
              accessibilityRole="progressbar"
              accessibilityLabel={t('common.loadingContent')}
              accessibilityState={{ busy: true }}
            >
              {[0, 1].map((i) => (
                <Skeleton key={i} height={96} radius={radius.card} />
              ))}
            </View>
          ) : profiles.length === 0 ? (
            <EmptyState image={Illustrations.nutritionCoach} title={t('nf.dietaryEmpty')} />
          ) : (
            <View style={styles.list}>
              {profiles.map((p, i) => (
                <Reveal key={p.id} index={i} distance={8}>
                  <Card level={1} style={styles.profileCard}>
                    <View style={styles.profileHead}>
                      <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]} numberOfLines={2}>
                        {p.memberName}
                      </AppText>
                      <StatusPill
                        icon={p.severity ? SEVERITY_MARK[p.severity].icon : 'info'}
                        label={p.severity
                          ? t(SEVERITIES.find((s) => s.key === p.severity)!.labelKey as never)
                          : p.severity ?? ''}
                        tone={p.severity ? SEVERITY_MARK[p.severity].tone : 'neutral'}
                      />
                    </View>
                    <Meta>
                      {p.kind === 'allergy' ? t('nf.dietaryKindAllergy') : p.kind === 'condition' ? t('nf.dietaryKindCondition') : t('nf.dietaryKindPreference')}
                    </Meta>
                    <AppText style={[typeScale.body, { color: theme.text }]}>
                      {[...p.allergens, ...p.conditions].join(', ')}
                    </AppText>

                    {editingId === p.id ? (
                      <View style={styles.editForm}>
                        <Input
                          value={editTriggers}
                          onChangeText={setEditTriggers}
                          placeholder={t('nf.dietaryTriggers')}
                          accessibilityLabel={t('nf.dietaryTriggers')}
                        />
                        <View style={styles.severityRail}>
                          {SEVERITIES.map((sv) => (
                            <MotionPressable
                              key={sv.key}
                              onPress={() => setEditSeverity(sv.key)}
                              accessibilityRole="radio"
                              accessibilityLabel={t(sv.labelKey as never)}
                              accessibilityState={{ selected: editSeverity === sv.key }}
                              style={[
                                styles.severityOption,
                                {
                                  borderColor: editSeverity === sv.key ? theme.ink : theme.border,
                                  backgroundColor: editSeverity === sv.key ? theme.surfaceMuted : theme.surface,
                                  borderWidth: editSeverity === sv.key ? 1.5 : 1,
                                },
                              ]}
                            >
                              <Icon
                                name={SEVERITY_MARK[sv.key].icon}
                                size={14}
                                color={editSeverity === sv.key ? theme.ink : theme.textSecondary}
                              />
                              <AppText style={[typeScale.captionStrong, { color: editSeverity === sv.key ? theme.text : theme.textSecondary }]}>
                                {t(sv.labelKey as never)}
                              </AppText>
                            </MotionPressable>
                          ))}
                        </View>
                        <View style={styles.editActions}>
                          <Button
                            label={t('common.save')}
                            variant="support"
                            small
                            onPress={() => void saveProfile(p)}
                            style={styles.flex}
                          />
                          <Button
                            label={t('common.cancel')}
                            variant="outline"
                            small
                            onPress={() => setEditingId(null)}
                            style={styles.flex}
                          />
                        </View>
                      </View>
                    ) : (
                      <View style={styles.profileActions}>
                        <MotionPressable
                          onPress={() => { setEditingId(p.id); setEditTriggers([...p.allergens, ...p.conditions].join(', ')); setEditSeverity(p.severity ?? 'moderate'); }}
                          accessibilityRole="button"
                          accessibilityLabel={`${t('common.edit')} ${p.memberName}`}
                          style={styles.wordAction}
                        >
                          <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.edit')}</AppText>
                        </MotionPressable>
                        <MotionPressable
                          onPress={() => void deleteDietaryProfile(p.id).then(load)}
                          accessibilityRole="button"
                          accessibilityLabel={`${t('common.delete')} ${p.memberName}`}
                          style={styles.wordAction}
                        >
                          <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('common.delete')}</AppText>
                        </MotionPressable>
                      </View>
                    )}
                  </Card>
                </Reveal>
              ))}
            </View>
          )}
        </View>
      </Reveal>

      {/* ── Add a member ────────────────────────────────────────────────── */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.dietaryAddMember')} />
          <Card level={1} style={styles.plate}>
            <Input
              value={memberName}
              onChangeText={setMemberName}
              placeholder={t('nf.dietaryMemberName')}
              accessibilityLabel={t('nf.dietaryMemberName')}
            />
            <View style={styles.chipRail}>
              {(['allergy', 'condition', 'preference'] as const).map((k) => (
                <Tag
                  key={k}
                  label={k === 'allergy' ? t('nf.dietaryKindAllergy') : k === 'condition' ? t('nf.dietaryKindCondition') : t('nf.dietaryKindPreference')}
                  selected={kind === k}
                  onPress={() => setKind(k)}
                />
              ))}
            </View>
            <Input
              value={triggers}
              onChangeText={setTriggers}
              placeholder={t('nf.dietaryTriggers')}
              accessibilityLabel={t('nf.dietaryTriggers')}
            />
            <Meta>{t('nf.dietarySeverity')}</Meta>
            <View style={styles.severityRail}>
              {SEVERITIES.map((s) => (
                <MotionPressable
                  key={s.key}
                  onPress={() => setSeverity(s.key)}
                  accessibilityRole="radio"
                  accessibilityLabel={t(s.labelKey as never)}
                  accessibilityState={{ selected: severity === s.key }}
                  style={[
                    styles.severityOption,
                    {
                      borderColor: severity === s.key ? theme.ink : theme.border,
                      backgroundColor: severity === s.key ? theme.surfaceMuted : theme.surface,
                      borderWidth: severity === s.key ? 1.5 : 1,
                    },
                  ]}
                >
                  <Icon name={SEVERITY_MARK[s.key].icon} size={14} color={severity === s.key ? theme.ink : theme.textSecondary} />
                  <AppText style={[typeScale.captionStrong, { color: severity === s.key ? theme.text : theme.textSecondary }]}>
                    {t(s.labelKey as never)}
                  </AppText>
                </MotionPressable>
              ))}
            </View>
            <Button
              label={t('nf.dietaryAddMember')}
              variant="support"
              onPress={() => void add()}
              disabled={!memberName.trim() || !triggers.trim()}
              style={styles.stretch}
            />
          </Card>
        </View>
      </Reveal>

      {/* ── Check a recipe's ingredients ────────────────────────────────── */}
      <Reveal index={3}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.dietaryCheckRecipe')} />
          <Card level={2} style={styles.plate}>
            <Input
              value={checkText}
              onChangeText={setCheckText}
              placeholder="onion, peanut butter, ghee"
              accessibilityLabel={t('nf.dietaryCheckRecipe')}
            />
            <Button
              label={t('nf.dietaryCheckRecipe')}
              onPress={() => void check()}
              disabled={!checkText.trim()}
              style={styles.stretch}
            />
            {conflicts?.length ? (
              <View style={styles.conflicts}>
                {conflicts.map((c) => (
                  <View key={c} style={[styles.conflict, { backgroundColor: theme.inkSoft }]}>
                    <Icon name="octagon-alert" size={18} color={theme.error} />
                    <AppText style={[typeScale.body, { color: theme.text, flexShrink: 1 }]}>
                      {t('nf.dietaryConflictWith', { name: c.split(':')[0] ?? c })} — {c.split(':')[1]?.trim()}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : null}
            {conflicts != null && conflicts.length === 0 ? (
              <StatusPill icon="circle-check" label={t('common.ok')} tone="ok" />
            ) : null}
          </Card>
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
  list: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  profileCard: { gap: spacing[2] },
  profileHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  profileActions: { flexDirection: 'row', gap: spacing[4], marginTop: spacing[1] },
  wordAction: { minHeight: 44, justifyContent: 'center' },
  chipRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  severityRail: { flexDirection: 'row', gap: spacing[2] },
  severityOption: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing[1], minHeight: 44, borderRadius: radius.control,
  },
  editForm: { gap: spacing[2], marginTop: spacing[1] },
  editActions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  conflicts: { gap: spacing[2] },
  conflict: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control,
  },
  stretch: { alignSelf: 'stretch' },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  skeleton: { gap: spacing[3] },
});
