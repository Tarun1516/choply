// Community rules (Phase 4).
//
// Everyone who can see the community reads them; the owner or a moderator
// edits them. The editor is one text field per rule, because a rules page is
// a list of short statements, not a document.
//
// Presentation: the read view is a plain numbered list in the Slack
// sidebar idiom (a number, the rule, nothing else), not a stack of plates;
// editing opens inline fields on the same rows, so the page never changes
// shape between reading and editing.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen } from '@/components/ui';
import { getCommunityRules, saveCommunityRules } from '@/lib/endpoints';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function CommunityRulesScreen() {
  const { id, canManage } = useLocalSearchParams<{ id: string; canManage?: string }>();
  const theme = useTheme();
  const editable = canManage === '1';
  const [rules, setRules] = useState<string[]>([]);
  const [draft, setDraft] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await getCommunityRules(id);
      setRules(res.data);
      setDraft(res.data.length ? res.data : ['']);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!id || busy) return;
    setBusy(true);
    try {
      const cleaned = draft.map((r) => r.trim()).filter(Boolean);
      await saveCommunityRules(id, cleaned);
      setRules(cleaned);
      setEditing(false);
    } catch (e) {
      Alert.alert(t('moderation.rulesSaveFailed'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      {/* The header is Slack's details pane: a glyph tile, the title, one
          quiet line of meta, and at most one action. */}
      <View style={styles.head}>
        <View style={[styles.headGlyph, { backgroundColor: theme.surfaceMuted }]}>
          <Icon name="book-open" size={20} color={theme.text} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="title">{t('moderation.rulesTitle')}</AppText>
          <Meta>{t('moderation.rulesSubtitle')}</Meta>
        </View>
        {editable && !editing ? <Button label={t('common.edit')} small inline variant="quiet" onPress={() => setEditing(true)} /> : null}
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}

      {editing ? (
        <View style={styles.form}>
          {draft.map((rule, i) => (
            <View key={i} style={styles.draftRow}>
              <AppText style={[typeScale.captionStrong, styles.number]}>{i + 1}</AppText>
              <View style={{ flex: 1 }}>
                <Input
                  value={rule}
                  onChangeText={(text) => setDraft((prev) => prev.map((r, j) => (j === i ? text : r)))}
                  placeholder={t('moderation.rulePlaceholder')}
                  accessibilityLabel={`${t('moderation.rulePlaceholder')} ${i + 1}`}
                  multiline
                />
              </View>
              <Button label={t('common.remove')} small inline variant="quiet" onPress={() => setDraft((prev) => prev.filter((_, j) => j !== i))} />
            </View>
          ))}
          <Button label={t('moderation.addRule')} small inline variant="outline" onPress={() => setDraft((prev) => [...prev, ''])} />
          <View style={styles.actions}>
            <Button label={t('common.cancel')} variant="quiet" inline onPress={() => { setEditing(false); setDraft(rules.length ? rules : ['']); }} />
            <Button label={t('common.save')} variant="action" loading={busy} onPress={() => void save()} />
          </View>
        </View>
      ) : (
        <View>
          {rules.length === 0 ? (
            <View style={[styles.empty, { borderColor: theme.border }]}>
              <Icon name="book-open" size={20} color={theme.textSecondary} />
              <Meta>{t('moderation.noRules')}</Meta>
            </View>
          ) : rules.map((rule, i) => (
            <View key={i} style={[styles.rule, { borderBottomColor: theme.border }]}>
              <AppText style={[typeScale.captionStrong, styles.number]}>{i + 1}</AppText>
              <AppText style={{ flex: 1 }}>{rule}</AppText>
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingBottom: spacing[3] },
  headGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  form: { gap: spacing[3] },
  draftRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing[2] },
  // A rules row is a line of a document, not a card: number, text, hairline.
  rule: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3],
    paddingVertical: spacing[3], borderBottomWidth: StyleSheet.hairlineWidth,
  },
  number: { width: 24 },
  empty: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[4], borderWidth: 1, borderRadius: radius.control },
});
