// Create channel form (FR-12.2) — name, description, cover image (optional),
// public/private visibility toggle.
import { useState } from 'react';
import { View, TextInput, Pressable, Alert, ActivityIndicator, ScrollView, Image } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { createChannel } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export default function CreateChannelScreen() {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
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
      const ch = await createChannel({ name: name.trim(), description: description.trim() || undefined, visibility, coverUrl: coverUri ?? undefined });
      track(ANALYTICS_EVENTS.channelCreated, { visibility });
      router.replace(`/community/channels/${ch.id}`);
    } catch (e) {
      Alert.alert(t('channel.couldNotCreateChannel'), e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('channel.createChannelTitle')}</AppText>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder={t('channel.channelNamePlaceholder')}
        placeholderTextColor={theme.textSecondary}
        style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text }}
      />
      <TextInput
        value={description}
        onChangeText={setDescription}
        placeholder={t('channel.channelDescPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        multiline
        style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text, minHeight: 80, textAlignVertical: 'top' }}
      />

      <View style={{ gap: 8 }}>
        <AppText style={{ fontWeight: '600', color: theme.text }}>{t('channel.coverImage')}</AppText>
        <Pressable
          onPress={pickCover}
          accessibilityRole="button"
          accessibilityLabel={t('channel.coverPickerLabel')}
          style={{ padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surfaceMuted, overflow: 'hidden' }}
        >
          {coverUri ? (
            <Image source={{ uri: coverUri }} style={{ width: '100%', height: 120, borderRadius: 8 }} resizeMode="cover" />
          ) : (
            <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('channel.coverPickerCTA')}</AppText>
          )}
        </Pressable>
      </View>

      <View style={{ gap: 8 }}>
        <AppText style={{ fontWeight: '600', color: theme.text }}>{t('channel.visibility')}</AppText>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['public', 'private'] as const).map((v) => (
            <Pressable
              key={v}
              onPress={() => setVisibility(v)}
              accessibilityRole="button"
              accessibilityLabel={t('channel.visibilityPrefix', { value: v })}
              accessibilityState={{ selected: visibility === v }}
              style={{ flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center', backgroundColor: visibility === v ? theme.ai : theme.surface, borderWidth: 1, borderColor: visibility === v ? theme.ai : theme.border }}
            >
              <AppText style={{ color: visibility === v ? theme.onAi : theme.text, fontWeight: '600', textTransform: 'capitalize' }}>{v}</AppText>
            </Pressable>
          ))}
        </View>
      </View>

      <Pressable
        onPress={submit}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={t('channel.createChannelTitle')}
        style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }}
      >
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('channel.createChannelAction')}</AppText>}
      </Pressable>
    </ScrollView>
  );
}
