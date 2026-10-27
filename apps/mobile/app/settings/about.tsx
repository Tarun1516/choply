// About screen (linked from settings/index → '/settings/about', which previously
// 404'd). App identity + tagline. Token-styled to match the other settings
// screens; uses only existing i18n keys (no new locale strings).
import { View, ScrollView, Linking, Pressable } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export default function AboutScreen() {
  const theme = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('settings.about')}</AppText>

      <View style={{ gap: 8, padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
        <AppText style={{ ...typeScale.liveSubtitle, color: theme.text }}>{t('common.appName')}</AppText>
        <AppText style={{ color: theme.textSecondary }}>{t('common.tagline')}</AppText>
      </View>

      <Row label={t('settings.about')} value={t('common.appName')} theme={theme} />
      <Row label="Support" value="support@choply.app" theme={theme} onPress={() => void Linking.openURL('mailto:support@choply.app')} />
      <Row label="Web" value="choply.app" theme={theme} onPress={() => void Linking.openURL('https://choply.app')} />

      <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
        Choply is the cooking partner that lives in your pocket — it saves every recipe you find, finds any recipe you want, and cooks with you.
      </AppText>
    </ScrollView>
  );
}

function Row({ label, value, theme, onPress }: { label: string; value: string; theme: ReturnType<typeof useTheme>; onPress?: () => void }) {
  const content = (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
      <AppText style={{ color: theme.text, fontWeight: '600' }}>{label}</AppText>
      <AppText style={{ color: theme.textSecondary }}>{value}</AppText>
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="link" accessibilityLabel={`${label}: ${value}`}>
      {content}
    </Pressable>
  ) : content;
}
