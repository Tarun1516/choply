// Profile: display name + bio + avatar URL → PATCH /me (FR-12.5 lightweight
// community profile fields live here too).
import { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, Alert, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { updateMe } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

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
    <View style={{ flex: 1, padding: 20, gap: 12, backgroundColor: theme.bg }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('settings.profile')}</Text>
      <Text style={{ color: theme.textSecondary }}>{user?.email}</Text>
      <TextInput value={displayName} onChangeText={setDisplayName} placeholder={t('settings.displayNamePlaceholder')} placeholderTextColor={theme.textSecondary} style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
      <TextInput value={bio} onChangeText={setBio} placeholder={t('settings.bioPlaceholder')} placeholderTextColor={theme.textSecondary} multiline maxLength={280} style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text, minHeight: 80 }]} />
      <TextInput value={avatarUrl} onChangeText={setAvatarUrl} placeholder={t('settings.avatarUrlPlaceholder')} placeholderTextColor={theme.textSecondary} autoCapitalize="none" style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
      <Pressable onPress={save} disabled={busy} style={{ padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.save')}</Text>}
      </Pressable>
    </View>
  );
}

const input = { borderWidth: 1, borderRadius: 12, padding: 12 };
