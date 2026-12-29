// Deleting an account is final, so the cook types their account name first.
// The button stays off until it matches exactly.
import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { accountName } from '@uneats/shared';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Input from '@/components/Input';
import { Meta } from '@/components/ui';
import { api } from '@/lib/client';
import { errorMessage } from '@/lib/useEndpoint';
import { useSession } from '@/lib/session';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import { t } from '@/lib/i18n';

export default function DeleteAccountDialog({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const theme = useTheme();
  const { user, signOut } = useSession();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = accountName(user?.displayName, user?.email);
  const matches = Boolean(name) && typed.trim() === name;

  const close = () => {
    if (busy) return;
    setTyped('');
    setError(null);
    onClose();
  };

  const erase = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.del('/me', { confirm: typed.trim() });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      return;
    }
    // The account is gone: clear this device and leave.
    onClose();
    await signOut();
    router.replace('/(auth)/welcome');
    Alert.alert(t('settings.accountDeleted'), t('settings.accountDeletedBody'));
  };

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={t('common.close')}>
          <Pressable
            onPress={(e) => e.stopPropagation()}
            accessibilityViewIsModal
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.error }, elevation(3, theme, theme.mode)]}
          >
            <AppText variant="titleMedium" style={{ color: theme.error }}>{t('settings.deleteAccountTitle')}</AppText>
            <Meta>{t('settings.deleteAccountWarning')}</Meta>
            <AppText variant="caption">{t('settings.deleteAccountTypeName', { name })}</AppText>
            <Input
              value={typed}
              onChangeText={setTyped}
              placeholder={name}
              accessibilityLabel={t('settings.deleteAccountTypeName', { name })}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              editable={!busy}
            />
            {error ? <AppText variant="caption" style={{ color: theme.error }}>{error}</AppText> : null}
            <View style={styles.actions}>
              <Button label={t('common.cancel')} variant="outline" onPress={close} disabled={busy} style={styles.action} />
              <Button
                label={t('settings.deleteAccountAction')}
                variant="danger"
                loading={busy}
                disabled={!matches || busy}
                onPress={() => void erase()}
                style={styles.action}
              />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: spacing[5] },
  card: { width: '100%', maxWidth: 420, borderWidth: 1, borderRadius: radius.control, padding: spacing[5], gap: spacing[3] },
  actions: { gap: spacing[2] },
  action: { alignSelf: 'stretch' },
});
