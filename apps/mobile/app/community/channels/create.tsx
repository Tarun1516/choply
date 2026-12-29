// Create channel form (FR-12.2) — name, description, cover image (optional),
// public/private visibility toggle.
//
// Presentation — "Paper & Ink". A short form: two fields, an optional cover
// plate, a two-way visibility choice (icon + word, ink fill when chosen) and one
// filled action. Private vs public never rests on a colour — the lock glyph
// carries it.
import { useState } from 'react';
import { View, Pressable, Alert, StyleSheet, Image } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { createChannel } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import Toggle from '@/components/Toggle';
import { Meta, Screen } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';

export default function CreateChannelScreen() {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [allowMessages, setAllowMessages] = useState(true);
  const [coverUri, setCoverUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pickCover = async () => {
    // Real image picker (was a fake Alert.alert placeholder that never opened a
    // picker and never set the field). Best-effort: denied permission is a no-op.
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return;
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      if (!res.canceled && res.assets?.[0]?.uri) setCoverUri(res.assets[0].uri);
    } catch {
      /* picker unavailable — leave cover unset */
    }
  };

  const submit = async () => {
    if (!name.trim()) {
      Alert.alert(t('channel.channelNameRequired'));
      return;
    }
    setBusy(true);
    try {
      const ch = await createChannel({
        name: name.trim(),
        description: description.trim() || undefined,
        visibility,
        coverUrl: coverUri ?? undefined,
        membersCanPost: allowMessages,
        readOnlyMembers: !allowMessages,
      });
      track(ANALYTICS_EVENTS.channelCreated, { visibility });
      // A private channel is reached by its invite link, so land on the page
      // that shows it with a copy button.
      if (ch.inviteLink) {
        router.replace({ pathname: '/community/channels/info/[id]', params: { id: ch.id, name: name.trim() } } as never);
      } else {
        router.replace(`/community/channels/${ch.id}`);
      }
    } catch (e) {
      Alert.alert(t('channel.couldNotCreateChannel'), e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <View style={styles.heading}>
        <View style={[styles.headingGlyph, { backgroundColor: theme.surfaceMuted }]}>
          <Icon name="hash" size={20} color={theme.text} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="title">{t('channel.createChannelTitle')}</AppText>
          <Meta>{t('channel.visibilityPrefix', { value: visibility })}</Meta>
        </View>
      </View>

      <View style={styles.form}>
        <Input
          value={name}
          onChangeText={setName}
          placeholder={t('channel.channelNamePlaceholder')}
          accessibilityLabel={t('channel.channelNamePlaceholder')}
        />
        <Input
          value={description}
          onChangeText={setDescription}
          placeholder={t('channel.channelDescPlaceholder')}
          accessibilityLabel={t('channel.channelDescPlaceholder')}
          multiline
        />

        <View style={styles.group}>
          <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('channel.coverImage')}</AppText>
          <Pressable
            onPress={() => { haptics.selection(); void pickCover(); }}
            accessibilityRole="button"
            accessibilityLabel={t('channel.coverPickerLabel')}
            style={[styles.coverPlate, { borderColor: theme.border, backgroundColor: theme.surface }, elevation(1, theme, theme.mode)]}
          >
            {coverUri ? (
              <Image source={{ uri: coverUri }} style={styles.cover} resizeMode="cover" />
            ) : (
              <View style={styles.coverEmpty}>
                <Icon name="image" size={20} color={theme.textSecondary} />
                <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('channel.coverPickerCTA')}</AppText>
              </View>
            )}
          </Pressable>
        </View>

        <View style={[styles.settingRow, { borderColor: theme.border }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText style={[typeScale.body, { color: theme.text }]}>{t('community.settingsAnyoneCanMessage')}</AppText>
            <Meta>{t('community.settingsAnyoneCanMessageDesc')}</Meta>
          </View>
          <Toggle value={allowMessages} onValueChange={setAllowMessages} accessibilityLabel={t('community.settingsAnyoneCanMessage')} />
        </View>

        <View style={styles.group}>
          <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('channel.visibility')}</AppText>
          <View style={styles.visibilityRow}>
            {(['public', 'private'] as const).map((v) => {
              const on = visibility === v;
              return (
                <Pressable
                  key={v}
                  onPress={() => { haptics.selection(); setVisibility(v); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('channel.visibilityPrefix', { value: v })}
                  accessibilityState={{ selected: on }}
                  style={[
                    styles.visibilityOption,
                    on
                      ? { backgroundColor: theme.ink, borderColor: theme.ink }
                      : { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  <Icon name={v === 'private' ? 'lock' : 'users'} size={14} color={on ? theme.onInverseSurface : theme.textSecondary} />
                  <AppText style={[typeScale.captionStrong, styles.capitalize, { color: on ? theme.onInverseSurface : theme.text }]}>{v}</AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      <Button
        label={t('channel.createChannelAction')}
        variant="action"
        loading={busy}
        disabled={busy}
        onPress={() => void submit()}
        style={styles.stretch}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  headingGlyph: { width: 36, height: 36, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  form: { gap: spacing[3] },
  group: { gap: spacing[2] },
  settingRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingVertical: spacing[2], paddingHorizontal: spacing[3],
    borderRadius: radius.control, borderWidth: 1, minHeight: 56,
  },
  coverPlate: {
    borderRadius: radius.card, borderWidth: 1,
    minHeight: 120, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  cover: { width: '100%', height: 160 },
  coverEmpty: { alignItems: 'center', justifyContent: 'center', gap: spacing[2], paddingVertical: spacing[6] },
  visibilityRow: { flexDirection: 'row', gap: spacing[2] },
  visibilityOption: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2],
    minHeight: 48, borderRadius: radius.control, borderWidth: 1,
  },
  capitalize: { textTransform: 'capitalize' },
  stretch: { alignSelf: 'stretch' },
});
