// 404 route fallback (expo-router +not-found). Themed to match ErrorState/
// EmptyState: icon, title, explanation, and a primary button back into the
// app — never a bare link on an unthemed screen.
import { View } from 'react-native';
import { typeScale } from '@choply/config';
import { router } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export default function NotFoundScreen() {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.bg,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: 32,
      }}
      accessibilityRole="alert"
      accessibilityLabel={`${t('notFound.title')}. ${t('notFound.body')}`}
    >
      <Icon name="utensils-crossed" size={44} color={theme.textSecondary} />
      <AppText style={{ color: theme.text, ...typeScale.liveSubtitle, textAlign: 'center' }}>
        {t('notFound.title')}
      </AppText>
      <AppText style={{ color: theme.textSecondary, ...typeScale.body, textAlign: 'center' }}>
        {t('notFound.body')}
      </AppText>
      <Button
        label={t('notFound.goHome')}
        onPress={() => router.replace('/(tabs)/home')}
        variant="primary"
        style={{ marginTop: 8 }}
      />
    </View>
  );
}
