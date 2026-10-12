// About screen (linked from settings/index → '/settings/about', which previously
// 404'd). App identity + tagline. Token-styled to match the other settings
// screens; uses only existing i18n keys (no new locale strings).
import { View, Text, ScrollView, Linking, Pressable } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export default function AboutScreen() {
  const theme = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 18 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('settings.about')}</Text>

      <View style={{ gap: 6, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
        <Text style={{ fontSize: 18, fontWeight: '700', color: theme.text }}>{t('common.appName')}</Text>
        <Text style={{ color: theme.textSecondary }}>{t('common.tagline')}</Text>
      </View>

      <Row label={t('settings.about')} value={t('common.appName')} theme={theme} />
      <Row label="Support" value="support@choply.app" theme={theme} onPress={() => void Linking.openURL('mailto:support@choply.app')} />
      <Row label="Web" value="choply.app" theme={theme} onPress={() => void Linking.openURL('https://choply.app')} />

      <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
        Choply is the cooking partner that lives in your pocket — it saves every recipe you find, finds any recipe you want, and cooks with you.
      </Text>
    </ScrollView>
  );
}

function Row({ label, value, theme, onPress }: { label: string; value: string; theme: ReturnType<typeof useTheme>; onPress?: () => void }) {
  const content = (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
      <Text style={{ color: theme.text, fontWeight: '600' }}>{label}</Text>
      <Text style={{ color: theme.textSecondary }}>{value}</Text>
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="link" accessibilityLabel={`${label}: ${value}`}>
      {content}
    </Pressable>
  ) : content;
}
