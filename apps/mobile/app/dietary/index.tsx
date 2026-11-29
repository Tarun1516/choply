// NF7 — health guardian (new_features.md): household allergy/condition
// profiles enforced across recipes, live sessions, swaps and carts.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import {
  listDietaryProfiles, createDietaryProfile, deleteDietaryProfile, updateDietaryProfile, evaluateDietary,
  type DietaryProfile,
} from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';

const SEVERITIES: Array<{ key: 'fatal' | 'moderate' | 'mild'; labelKey: string }> = [
  { key: 'fatal', labelKey: 'nf.dietaryFatal' },
  { key: 'moderate', labelKey: 'nf.dietaryModerate' },
  { key: 'mild', labelKey: 'nf.dietaryMild' },
];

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

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.display, color: theme.text }}>{t('nf.dietaryTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.dietarySubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      {profiles.length === 0 ? (
        <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.dietaryEmpty')}</AppText>
      ) : null}

      {profiles.map((p) => (
        <View key={p.id} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ ...typeScale.body, color: theme.text }}>{p.memberName}</AppText>
            <Pressable
              onPress={() => void deleteDietaryProfile(p.id).then(load)}
              accessibilityRole="button"
              accessibilityLabel={`${t('common.delete')} ${p.memberName}`}
              style={{ paddingHorizontal: 8, minHeight: 44, justifyContent: 'center' }}
            >
              <AppText style={{ color: theme.error }}>{t('common.delete')}</AppText>
            </Pressable>
          </View>
          <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>
            {p.kind === 'allergy' ? t('nf.dietaryKindAllergy') : p.kind === 'condition' ? t('nf.dietaryKindCondition') : t('nf.dietaryKindPreference')}
            {p.severity ? ` · ${SEVERITIES.find((s) => s.key === p.severity)?.labelKey ? t(SEVERITIES.find((s) => s.key === p.severity)!.labelKey as never) : p.severity}` : ''}
          </AppText>
          <AppText style={{ ...typeScale.body, color: theme.text }}>{[...p.allergens, ...p.conditions].join(', ')}</AppText>

          {editingId === p.id ? (
            <View style={{ gap: 8, marginTop: 8 }}>
              <TextInput
                value={editTriggers}
                onChangeText={setEditTriggers}
                placeholder={t('nf.dietaryTriggers')}
                placeholderTextColor={theme.textSecondary}
                accessibilityLabel={t('nf.dietaryTriggers')}
                style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {SEVERITIES.map((sv) => (
                  <Pressable
                    key={sv.key}
                    onPress={() => setEditSeverity(sv.key)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: editSeverity === sv.key }}
                    style={{ flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center', borderWidth: 1, borderColor: editSeverity === sv.key ? theme.primary : theme.border, backgroundColor: editSeverity === sv.key ? theme.primarySoft : theme.bg }}
                  >
                    <AppText style={{ color: editSeverity === sv.key ? theme.primary : theme.textSecondary }}>{t(sv.labelKey as never)}</AppText>
                  </Pressable>
                ))}
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  onPress={async () => {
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
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.save')}
                  style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
                >
                  <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.save')}</AppText>
                </Pressable>
                <Pressable onPress={() => setEditingId(null)} accessibilityRole="button" accessibilityLabel={t('common.cancel')} style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.border }}>
                  <AppText style={{ color: theme.textSecondary }}>{t('common.cancel')}</AppText>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              onPress={() => { setEditingId(p.id); setEditTriggers([...p.allergens, ...p.conditions].join(', ')); setEditSeverity(p.severity ?? 'moderate'); }}
              accessibilityRole="button"
              accessibilityLabel={`${t('common.edit')} ${p.memberName}`}
              style={{ alignSelf: 'flex-start', paddingVertical: 8 }}
            >
              <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('common.edit')}</AppText>
            </Pressable>
          )}
        </View>
      ))}

      <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
        <AppText style={{ ...typeScale.body, color: theme.text }}>{t('nf.dietaryAddMember')}</AppText>
        <TextInput
          value={memberName}
          onChangeText={setMemberName}
          placeholder={t('nf.dietaryMemberName')}
          placeholderTextColor={theme.textSecondary}
          style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['allergy', 'condition', 'preference'] as const).map((k) => (
            <Pressable
              key={k}
              onPress={() => setKind(k)}
              accessibilityRole="button"
              style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: kind === k ? theme.primary : theme.surfaceMuted, minHeight: 44, justifyContent: 'center' }}
            >
              <AppText style={{ color: kind === k ? theme.onPrimary : theme.textSecondary }}>
                {k === 'allergy' ? t('nf.dietaryKindAllergy') : k === 'condition' ? t('nf.dietaryKindCondition') : t('nf.dietaryKindPreference')}
              </AppText>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={triggers}
          onChangeText={setTriggers}
          placeholder={t('nf.dietaryTriggers')}
          placeholderTextColor={theme.textSecondary}
          style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {SEVERITIES.map((s) => (
            <Pressable
              key={s.key}
              onPress={() => setSeverity(s.key)}
              accessibilityRole="button"
              style={{ flex: 1, paddingVertical: 8, borderRadius: 12, backgroundColor: severity === s.key ? theme.aiSoft : theme.surfaceMuted, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}
            >
              <AppText style={{ ...typeScale.caption, color: severity === s.key ? theme.ai : theme.textSecondary }}>{t(s.labelKey as never)}</AppText>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => void add()} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
          <AppText style={{ ...typeScale.body, color: theme.onPrimary }}>{t('nf.dietaryAddMember')}</AppText>
        </Pressable>
      </View>

      <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai, gap: 8 }}>
        <AppText style={{ ...typeScale.body, color: theme.ai }}>{t('nf.dietaryCheckRecipe')}</AppText>
        <TextInput
          value={checkText}
          onChangeText={setCheckText}
          placeholder="onion, peanut butter, ghee"
          placeholderTextColor={theme.textSecondary}
          style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surface, color: theme.text }}
        />
        <Pressable onPress={() => void check()} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.ai, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
          <AppText style={{ color: theme.onPrimary }}>{t('nf.dietaryCheckRecipe')}</AppText>
        </Pressable>
        {conflicts?.length ? conflicts.map((c) => (
          <View key={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="alert-triangle" size={14} color={theme.warning} />
            <AppText style={{ ...typeScale.body, color: theme.error, flexShrink: 1 }}>
              {t('nf.dietaryConflictWith', { name: c.split(':')[0] ?? c })} — {c.split(':')[1]?.trim()}
            </AppText>
          </View>
        )) : null}
        {conflicts != null && conflicts.length === 0 ? (
          <Icon name="check" size={16} color={theme.success} />
        ) : null}
      </View>

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}
    </ScrollView>
  );
}
