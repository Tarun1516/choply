// NF5 — community substitution graph (new_features.md): browse what other home
// cooks use instead, look up a swap, contribute your own (Pro gate server-side).
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import {
  browseSubstitutions, lookupSubstitution, contributeSubstitution, voteSubstitution,
  type Substitution,
} from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';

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

  const load = useCallback(async () => {
    try {
      const res = await browseSubstitutions();
      setRows(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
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

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.displayL, color: theme.text }}>{t('nf.substitutionsTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.substitutionsSubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
        <TextInput
          value={from}
          onChangeText={(v) => { setFrom(v); setSearched(false); setHit(null); setPending(false); }}
          placeholder={t('nf.substitutionsFrom')}
          placeholderTextColor={theme.textSecondary}
          style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }}
        />
        <TextInput
          value={to}
          onChangeText={(v) => { setTo(v); setSearched(false); setHit(null); setPending(false); }}
          placeholder={t('nf.substitutionsTo')}
          placeholderTextColor={theme.textSecondary}
          style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }}
        />
        <Pressable onPress={() => void lookup()} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.ai, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
          <AppText style={{ color: theme.onPrimary }}>{t('nf.substitutionsLookup')}</AppText>
        </Pressable>

        {searched && !hit ? <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.substitutionsNoHit')}</AppText> : null}
        {hit ? (
          <View style={{ padding: 12, borderRadius: 12, backgroundColor: theme.aiSoft, gap: 4 }}>
            <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{hit.fromKey} → {hit.toKey}</AppText>
            {hit.ratioText ? <AppText style={{ ...typeScale.body, color: theme.text }}>{t('nf.substitutionsRatio')}: {hit.ratioText}</AppText> : null}
            {hit.techniqueDelta ? <AppText style={{ ...typeScale.body, color: theme.text }}>{hit.techniqueDelta}</AppText> : null}
            {hit.flavorNote ? <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{hit.flavorNote}</AppText> : null}
          </View>
        ) : null}

        <Pressable onPress={() => void contribute()} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
          <AppText style={{ color: theme.onPrimary }}>{t('nf.substitutionsContribute')}</AppText>
        </Pressable>
        {pending ? <AppText style={{ ...typeScale.caption, color: theme.success }}>{t('nf.substitutionsPending')}</AppText> : null}
      </View>

      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('nf.substitutionsBrowse')}</AppText>
      {rows.map((r) => (
        <View key={r.id} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{r.fromKey} → {r.toKey}</AppText>
            <Pressable
              onPress={() => void voteSubstitution(r.id).then(load)}
              accessibilityRole="button"
              accessibilityLabel={`+1 ${r.fromKey}`}
              style={{ paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' }}
            >
              <AppText style={{ color: theme.ai }}>▲ {r.upvotes}</AppText>
            </Pressable>
          </View>
          {r.ratioText ? <AppText style={{ ...typeScale.body, color: theme.text }}>{t('nf.substitutionsRatio')}: {r.ratioText}</AppText> : null}
          {r.techniqueDelta ? <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{r.techniqueDelta}</AppText> : null}
          {r.flavorNote ? <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{r.flavorNote}</AppText> : null}
        </View>
      ))}

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}
    </ScrollView>
  );
}
