// Welcome: sign-in/sign-up entry when signed out; account control
// (avatar + sign-out) when a session is already active.
//
// Logo-free by design (task C2): the auth surfaces lead with the product name
// and the illustration, not a brand lockup.
//
// Responsive (task C1): the content lives in a ScrollView inside a
// width-capped, safe-area-inset column, so a 5" handset, a notched phone and a
// tablet all get a layout that fits instead of a fixed-size block overflowing.
import { View, Text, Pressable, ActivityIndicator, Image, ScrollView, useWindowDimensions } from 'react-native';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { Illustrations } from '@/lib/illustrations';
import { useTheme } from '@/lib/theme/ThemeProvider';

/** Content never grows past this; the illustration is the widest element. */
const MAX_CONTENT_WIDTH = 420;

export default function WelcomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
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

  // Scale the illustration to the available width on small screens instead of
  // pinning 280x210, which is wider than a compact phone once padding lands.
  const gutter = 24;
  const illustrationWidth = Math.min(280, Math.max(180, width - gutter * 2));
  const illustrationHeight = Math.round(illustrationWidth * 0.75);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: gutter,
        paddingTop: insets.top + gutter,
        paddingBottom: insets.bottom + gutter,
      }}
    >
      <View style={{ width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignItems: 'center', gap: 16 }}>
        <Image
          source={Illustrations.welcome}
          style={{ width: illustrationWidth, height: illustrationHeight, borderRadius: 20 }}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          accessibilityLabel={t('auth.welcomeSubtitle')}
        />
        <Text style={{ fontSize: 32, fontWeight: '700', textAlign: 'center' }}>{t('common.appName')}</Text>
        <Text style={{ textAlign: 'center' }}>{t('auth.welcomeSubtitle')}</Text>
        {loading ? (
          <ActivityIndicator size="large" color={theme.primary} style={{ marginVertical: 24 }} />
        ) : user ? (
          <View style={{ width: '100%', gap: 12 }}>
            <View
              style={{
                width: 64,
                height: 64,
                borderRadius: 32,
                backgroundColor: theme.primary,
                alignItems: 'center',
                justifyContent: 'center',
                alignSelf: 'center',
              }}
            >
              <Text style={{ color: theme.onPrimary, fontSize: 28, fontWeight: '700' }}>{initial}</Text>
            </View>
            <Text style={{ fontWeight: '600', textAlign: 'center' }}>{user.displayName ?? user.email ?? ''}</Text>
            <Pressable
              onPress={() => router.replace('/(tabs)/home')}
              style={{ padding: 14, backgroundColor: theme.primary, borderRadius: 12, alignItems: 'center' }}
              accessibilityRole="button"
              accessibilityLabel={t('common.continue')}
            >
              <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.continue')}</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSignOut()}
              disabled={signingOut}
              style={{ padding: 14, borderWidth: 1, borderColor: theme.border, borderRadius: 12, alignItems: 'center' }}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
            >
              {signingOut ? <ActivityIndicator color={theme.primary} /> : <Text style={{ fontWeight: '600' }}>Sign out</Text>}
            </Pressable>
          </View>
        ) : (
          <View style={{ width: '100%', gap: 12 }}>
            <Link href="/(auth)/login" asChild>
              <Pressable
                style={{ padding: 14, backgroundColor: theme.primary, borderRadius: 12, alignItems: 'center' }}
                accessibilityRole="button"
                accessibilityLabel={t('auth.logIn')}
              >
                <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('auth.logIn')}</Text>
              </Pressable>
            </Link>
            <Link href="/(auth)/signup" asChild>
              <Pressable
                style={{ padding: 14, borderWidth: 1, borderColor: theme.border, borderRadius: 12, alignItems: 'center' }}
                accessibilityRole="button"
                accessibilityLabel={t('auth.signup')}
              >
                <Text style={{ fontWeight: '600' }}>{t('auth.signup')}</Text>
              </Pressable>
            </Link>
          </View>
        )}
      </View>
    </ScrollView>
  );
}
