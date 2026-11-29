// Welcome: sign-in/sign-up entry when signed out.
// Logo-free by design: the surface leads with the product name and a one-line
// promise, then the two auth actions. Safe-area padded, width-capped column.
import { View, ScrollView, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';

const MAX_CONTENT_WIDTH = 420;

export default function WelcomeScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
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
        <View style={{ width: 72, height: 72, borderRadius: 36, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center' }}>
          <AppText style={[typeScale.title, { color: theme.primary }]}>C</AppText>
        </View>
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
