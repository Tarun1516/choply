// Welcome: sign-in/sign-up entry when signed out.
// The first screen a cook sees leads with the app's own mark, then the
// product name and a one-line promise, then the two auth actions. It used to
// open with an illustration; the logo is what the brand is, and the
// illustration belongs to empty states inside the app, not to the front door.
import { View, ScrollView, Image } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import { AppIcon } from '@/lib/illustrations';

const MAX_CONTENT_WIDTH = 420;

export default function WelcomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const gutter = 24;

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
          source={AppIcon.icon}
          style={{ width: 112, height: 112, borderRadius: 28 }}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
          accessibilityLabel={t('common.appName')}
        />
        <AppText style={[typeScale.display, { color: theme.text, textAlign: 'center' }]}>
          {t('auth.welcomeTitle')}
        </AppText>
        <AppText style={[typeScale.bodyLarge, { color: theme.textSecondary, textAlign: 'center' }]}>
          {t('auth.welcomeSubtitle')}
        </AppText>
        <View style={{ width: '100%', gap: 12, marginTop: 16 }}>
          <Button label={t('auth.login')} variant="action" onPress={() => router.push('/(auth)/login')} />
          <Button label={t('auth.signup')} variant="quiet" onPress={() => router.push('/(auth)/signup')} />
        </View>
      </View>
    </ScrollView>
  );
}
