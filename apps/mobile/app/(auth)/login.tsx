// Login: email/password (+ email-code second factor) and India-first
// phone OTP (PRD §5, docs/10 §4), via Clerk custom flow.
import { useState } from 'react';
import { View, type ViewStyle, Text, TextInput, Pressable, ActivityIndicator, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppLogo from '@/components/AppLogo';

export default function LoginScreen() {
  const { signIn, sendPhoneOtp, verifyPhoneOtp, pendingVerification, verifyEmailCode, resendEmailCode, cancelVerification } = useSession();
  const theme = useTheme();
  const st = styles(theme);
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [busy, setBusy] = useState(false);
  // Inline error (Alert.alert is a no-op on web — the message must also be
  // visible in the layout itself for the failure to be seen everywhere).
  const [error, setError] = useState<string | null>(null);

  const emailVerifying = pendingVerification?.mode === 'signin-email-code';

  const submitEmail = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await signIn(email.trim(), password);
      if (!res.emailVerificationPending) router.replace('/(tabs)/home');
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('library.unknownError');
      setError(`${t('auth.signinFailed')}: ${msg}`);
      Alert.alert(t('auth.signinFailed'), msg);
    } finally {
      setBusy(false);
    }
  };

  const submitEmailCode = async () => {
    setBusy(true);
    setError(null);
    try {
      await verifyEmailCode(emailCode.trim());
      router.replace('/(tabs)/home');
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('library.unknownError');
      setError(`${t('auth.verifyFailed')}: ${msg}`);
      Alert.alert(t('auth.verifyFailed'), msg);
    } finally {
      setBusy(false);
    }
  };

  const resendCode = async () => {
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

  const submitPhone = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!otpSent) {
        await sendPhoneOtp(phone.trim().startsWith('+') ? phone.trim() : `+91${phone.trim()}`);
        setOtpSent(true);
      } else {
        await verifyPhoneOtp(phone.trim(), otp);
        router.replace('/(tabs)/home');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('library.unknownError');
      setError(`${otpSent ? t('auth.verifyFailed') : t('auth.otpSendFailed')}: ${msg}`);
      Alert.alert(otpSent ? t('auth.verifyFailed') : t('auth.otpSendFailed'), msg);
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
      <Text style={{ fontSize: 28, fontWeight: '700', marginBottom: 4 }}>{t('auth.welcomeBack')}</Text>
      <Text style={{ color: theme.textSecondary, marginBottom: 24 }}>{t('auth.loginSubtitle')}</Text>

      {emailVerifying ? (
        <>
          <Text style={{ fontWeight: '600', marginBottom: 12 }}>{t('auth.verifyEmailBody')}</Text>
          <TextInput value={emailCode} onChangeText={setEmailCode} placeholder={t('auth.otpCode')} keyboardType="number-pad" maxLength={6} style={st.input} />
          {error ? (
            <Text accessibilityRole="alert" style={{ color: theme.error, marginBottom: 12 }}>
              {error}
            </Text>
          ) : null}
          <Pressable
            onPress={submitEmailCode}
            disabled={busy || emailCode.trim().length < 6}
            accessibilityRole="button"
            accessibilityLabel={t('auth.verifyLogin')}
            style={[st.btn, { backgroundColor: theme.primary }]}
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('auth.verifyLogin')}</Text>}
          </Pressable>
          <View style={{ flexDirection: 'row', gap: 16, marginTop: 12, justifyContent: 'center' }}>
            <Pressable onPress={resendCode} disabled={busy} accessibilityRole="button" accessibilityLabel={t('auth.resendCode')}>
              <Text style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('auth.resendCode')}</Text>
            </Pressable>
            <Pressable onPress={cancelVerification} accessibilityRole="button" accessibilityLabel={t('auth.startOver')}>
              <Text style={{ color: theme.textSecondary }}>{t('auth.startOver')}</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
            {(['email', 'phone'] as const).map((m) => (
              <Pressable
                key={m}
                onPress={() => setMode(m)}
                accessibilityRole="button"
                accessibilityLabel={m === 'email' ? t('auth.email') : t('auth.otp')}
                accessibilityState={{ selected: mode === m }}
                style={[st.tabBtn, mode === m && st.tabActive]}
              >
                <Text style={{ fontWeight: '600' }}>{m === 'email' ? t('auth.email') : t('auth.phoneOtp')}</Text>
              </Pressable>
            ))}
          </View>

          {mode === 'email' ? (
            <>
              <TextInput value={email} onChangeText={setEmail} placeholder={t('auth.email')} autoCapitalize="none" keyboardType="email-address" style={st.input} />
              <TextInput value={password} onChangeText={setPassword} placeholder={t('auth.password')} secureTextEntry style={st.input} />
              {error ? (
                <Text accessibilityRole="alert" style={{ color: theme.error, marginBottom: 12 }}>
                  {error}
                </Text>
              ) : null}
              <Pressable
                onPress={submitEmail}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('auth.logIn')}
                style={[st.btn, { backgroundColor: theme.primary }]}
              >
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('auth.logIn')}</Text>}
              </Pressable>
            </>
          ) : (
            <>
              <TextInput
                value={phone}
                onChangeText={setPhone}
                placeholder={t('auth.phonePlaceholder')}
                keyboardType="phone-pad"
                editable={!otpSent}
                style={st.input}
              />
              {otpSent ? (
                <TextInput value={otp} onChangeText={setOtp} placeholder={t('auth.otpCode')} keyboardType="number-pad" maxLength={6} style={st.input} />
              ) : null}
              {error ? (
                <Text accessibilityRole="alert" style={{ color: theme.error, marginBottom: 12 }}>
                  {error}
                </Text>
              ) : null}
              <Pressable
                onPress={submitPhone}
                disabled={busy || (otpSent ? otp.length < 6 : phone.length < 8)}
                accessibilityRole="button"
                accessibilityLabel={otpSent ? t('auth.verifyLogin') : t('auth.sendOtp')}
                style={[st.btn, { backgroundColor: theme.ai }]}
              >
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{otpSent ? t('auth.verifyLogin') : t('auth.sendOtp')}</Text>
                )}
              </Pressable>
            </>
          )}
        </>
      )}

      <Pressable onPress={() => router.back()} style={{ marginTop: 12, alignItems: 'center' }} accessibilityRole="button" accessibilityLabel={t('common.back')}>
        <Text style={{ color: theme.textSecondary }}>{t('common.back')}</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const styles = (theme: { border: string; surface: string; primarySoft: string; primary: string }) => ({
  input: { borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 14, marginBottom: 12, backgroundColor: theme.surface } as ViewStyle,
  btn: { padding: 14, borderRadius: 12, alignItems: 'center' } as ViewStyle,
  tabBtn: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface } as ViewStyle,
  tabActive: { backgroundColor: theme.primarySoft, borderColor: theme.primary } as ViewStyle,
});
