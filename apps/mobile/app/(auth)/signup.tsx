// Sign-up: email/password via Clerk custom flow (email-code verification) +
// India-first phone OTP. Works in Expo Go with the app's own UI.
import { useState } from 'react';
import { View, Text, TextInput, Pressable, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import AppLogo from '@/components/AppLogo';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function SignupScreen() {
  const theme = useTheme();

const input = { borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 14, marginBottom: 12, backgroundColor: theme.surface } as const;
  const { signUp, pendingVerification, verifyEmailCode, resendEmailCode, cancelVerification } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  // Inline error (Alert.alert is a no-op on web — the message must also be
  // visible in the layout itself for the failure to be seen everywhere).
  const [error, setError] = useState<string | null>(null);

  const verifying = pendingVerification?.mode === 'signup-email';

  const submit = async () => {
    if (password !== confirm) {
      Alert.alert(t('auth.passwordsDiffer'), t('auth.passwordsDifferBody'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await signUp(email.trim(), password);
      if (!res.emailVerificationPending) router.replace('/(auth)/onboarding');
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('library.unknownError');
      setError(`${t('auth.signupFailed')}: ${msg}`);
      Alert.alert(t('auth.signupFailed'), msg);
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async () => {
    setBusy(true);
    setError(null);
    try {
      await verifyEmailCode(code.trim());
      router.replace('/(auth)/onboarding');
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('library.unknownError');
      setError(`${t('auth.verifyFailed')}: ${msg}`);
      Alert.alert(t('auth.verifyFailed'), msg);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setError(null);
    try {
      await resendEmailCode();
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('library.unknownError');
      setError(`${t('auth.otpSendFailed')}: ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: theme.bg }}
    >
      <AppLogo size="md" style={{ marginBottom: 16 }} />
      {verifying ? (
        <>
          <Text style={{ fontSize: 28, fontWeight: '700', marginBottom: 4 }}>{t('auth.verifyEmailTitle')}</Text>
          <Text style={{ color: theme.textSecondary, marginBottom: 24 }}>{t('auth.verifyEmailBody')}</Text>
          <TextInput value={code} onChangeText={setCode} placeholder={t('auth.otpCode')} keyboardType="number-pad" maxLength={6} style={input} />
          {error ? (
            <Text accessibilityRole="alert" style={{ color: '#B3261E', marginBottom: 12 }}>
              {error}
            </Text>
          ) : null}
          <Pressable onPress={submitCode} disabled={busy || code.trim().length < 6} accessibilityRole="button" accessibilityLabel={t('auth.verifyLogin')} style={[btn, { backgroundColor: theme.primary }]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('auth.verifyLogin')}</Text>}
          </Pressable>
          <View style={{ flexDirection: 'row', gap: 16, marginTop: 12, justifyContent: 'center' }}>
            <Pressable onPress={resend} disabled={busy} accessibilityRole="button" accessibilityLabel={t('auth.resendCode')}>
              <Text style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('auth.resendCode')}</Text>
            </Pressable>
            <Pressable onPress={cancelVerification} accessibilityRole="button" accessibilityLabel={t('auth.startOver')}>
              <Text style={{ color: theme.textSecondary }}>{t('auth.startOver')}</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Text style={{ fontSize: 28, fontWeight: '700', marginBottom: 4 }}>{t('auth.signup')}</Text>
          <Text style={{ color: theme.textSecondary, marginBottom: 24 }}>{t('auth.signupSubtitle')}</Text>
          <TextInput value={email} onChangeText={setEmail} placeholder={t('auth.email')} autoCapitalize="none" keyboardType="email-address" style={input} />
          <TextInput value={password} onChangeText={setPassword} placeholder={t('auth.passwordMin8')} secureTextEntry style={input} />
          <TextInput value={confirm} onChangeText={setConfirm} placeholder={t('auth.confirmPassword')} secureTextEntry style={input} />
          {error ? (
            <Text accessibilityRole="alert" style={{ color: '#B3261E', marginBottom: 12 }}>
              {error}
            </Text>
          ) : null}
          <Pressable onPress={submit} disabled={busy} accessibilityRole="button" accessibilityLabel={t('auth.signup')} style={[btn, { backgroundColor: theme.primary }]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('auth.signup')}</Text>}
          </Pressable>
        </>
      )}
      {/* Required for sign-up flows on Expo web. Clerk skips the browser CAPTCHA on iOS and Android. */}
      <View nativeID="clerk-captcha" />
    </KeyboardAvoidingView>
  );
}


const btn = { padding: 14, borderRadius: 12, alignItems: 'center' } as const;
