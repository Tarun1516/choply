import { View, Text } from 'react-native';
import { Link } from 'expo-router';
import { t } from '@/lib/i18n';

export default function NotFoundScreen() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      <Text>{t('notFound.title')}</Text>
      <Link href="/">{t('notFound.goHome')}</Link>
    </View>
  );
}
