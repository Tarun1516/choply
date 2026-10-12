// Welcome: sign-in/sign-up entry when signed out; account control
// (avatar + sign-out) when a session is already active.
import { View, Text, Pressable, ActivityIndicator, Image } from 'react-native';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import AppLogo from '@/components/AppLogo';
import { Illustrations } from '@/lib/illustrations';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function WelcomeScreen() {
  const theme = useTheme();
  const { user, loading, signOut } = useSession();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  const initial = (user?.displayName ?? user?.email ?? '?').trim().slice(0, 1).toUpperCase() || '?';

  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
        backgroundColor: theme.bg,
      }}
    >
      <AppLogo size="lg" />
      <Image
        source={Illustrations.welcome}
        style={{ width: 280, height: 210, borderRadius: 20 }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        accessibilityLabel={t('auth.welcomeSubtitle')}
      />
      <Text style={{ fontSize: 32, fontWeight: '700' }}>{t('common.appName')}</Text>
      <Text>{t('auth.welcomeSubtitle')}</Text>
      {loading ? (
        <ActivityIndicator size="large" color={theme.primary} />
      ) : user ? (
        <>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              backgroundColor: theme.primary,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: theme.onPrimary, fontSize: 28, fontWeight: '700' }}>{initial}</Text>
          </View>
          <Text style={{ fontWeight: '600' }}>{user.displayName ?? user.email ?? ''}</Text>
          <Pressable
            onPress={() => router.replace('/(tabs)/home')}
            style={{ padding: 14, backgroundColor: theme.primary, borderRadius: 12, alignSelf: 'stretch', alignItems: 'center' }}
            accessibilityRole="button"
            accessibilityLabel={t('common.continue')}
          >
            <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.continue')}</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleSignOut()}
            disabled={signingOut}
            style={{ padding: 14, borderWidth: 1, borderColor: theme.border, borderRadius: 12, alignSelf: 'stretch', alignItems: 'center' }}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
          >
            {signingOut ? <ActivityIndicator color={theme.primary} /> : <Text style={{ fontWeight: '600' }}>Sign out</Text>}
          </Pressable>
        </>
      ) : (
        <>
          <Link href="/(auth)/login" asChild>
            <Pressable
              style={{ padding: 14, backgroundColor: theme.primary, borderRadius: 12, alignSelf: 'stretch', alignItems: 'center' }}
              accessibilityRole="button"
              accessibilityLabel={t('auth.logIn')}
            >
              <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('auth.logIn')}</Text>
            </Pressable>
          </Link>
          <Link href="/(auth)/signup" asChild>
            <Pressable
              style={{ padding: 14, borderWidth: 1, borderColor: theme.border, borderRadius: 12, alignSelf: 'stretch', alignItems: 'center' }}
              accessibilityRole="button"
              accessibilityLabel={t('auth.signup')}
            >
              <Text style={{ fontWeight: '600' }}>{t('auth.signup')}</Text>
            </Pressable>
          </Link>
        </>
      )}
    </View>
  );
}
