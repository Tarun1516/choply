// Profile: display name + bio + avatar URL → PATCH /me (FR-12.5 lightweight
// community profile fields live here too).
import { useEffect, useState } from 'react';
import { View, TextInput, Pressable, Alert, ActivityIndicator } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { updateMe, uploadAvatar } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

export default function ProfileScreen() {
  const { user, refreshMe } = useSession();
  const theme = useTheme();
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user?.displayName) setDisplayName(user.displayName);
    void (async () => {
      try {
        const me = await import('@/lib/endpoints').then((m) => m.fetchMe());
        setBio((me as unknown as { bio?: string }).bio ?? '');
        setAvatarUrl((me as unknown as { avatarUrl?: string }).avatarUrl ?? '');
      } catch {
        /* profile fetch already handled by the session */
      }
    })();
  }, [user]);

  // Pick a photo from the library and upload it (POST /me/avatar → R2).
  const [uploading, setUploading] = useState(false);
  const pickAndUploadAvatar = async () => {
    setUploading(true);
    try {
      const picker = (await import('expo-image-picker' as string).catch(() => null)) as {
        launchImageLibraryAsync?: (o?: Record<string, unknown>) => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
      } | null;
      if (!picker?.launchImageLibraryAsync) throw new Error(t('common.unavailable'));
      const res = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const out = await uploadAvatar(res.assets[0]!.uri);
      setAvatarUrl(out.avatarUrl);
      await refreshMe();
      Alert.alert(t('common.saved'));
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await updateMe({
        displayName: displayName.trim(),
        ...(bio.trim() ? { bio: bio.trim() } : {}),
        ...(avatarUrl.trim().startsWith('http') ? { avatarUrl: avatarUrl.trim() } : {}),
      });
      await refreshMe();
      Alert.alert(t('common.saved'));
      router.back();
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, padding: 16, gap: 12, backgroundColor: theme.bg }}>
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('settings.profile')}</AppText>
      <AppText style={{ color: theme.textSecondary }}>{user?.email}</AppText>
      <TextInput value={displayName} onChangeText={setDisplayName} placeholder={t('settings.displayNamePlaceholder')} placeholderTextColor={theme.textSecondary} style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
      <TextInput value={bio} onChangeText={setBio} placeholder={t('settings.bioPlaceholder')} placeholderTextColor={theme.textSecondary} multiline maxLength={280} style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text, minHeight: 80 }]} />
      <TextInput value={avatarUrl} onChangeText={setAvatarUrl} placeholder={t('settings.avatarUrlPlaceholder')} placeholderTextColor={theme.textSecondary} autoCapitalize="none" style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
      <Pressable
        onPress={() => void pickAndUploadAvatar()}
        disabled={uploading}
        accessibilityRole="button"
        accessibilityLabel={t('settings.changePhoto')}
        style={{ padding: 16, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.primary, minHeight: 44, opacity: uploading ? 0.6 : 1 }}
      >
        <AppText style={{ color: theme.primary, fontWeight: '700' }}>{uploading ? t('common.loading') : t('settings.changePhoto')}</AppText>
      </Pressable>
      <Pressable onPress={save} disabled={busy} style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.save')}</AppText>}
      </Pressable>
    </View>
  );
}

const input = { borderWidth: 1, borderRadius: 12, padding: 12 };
