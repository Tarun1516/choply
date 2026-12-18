// About screen (linked from settings/index → '/settings/about', which previously
// 404'd). App identity + tagline. Token-styled to match the other settings
// screens; uses only existing i18n keys (no new locale strings).
//
// Presentation: the identity plate is the one place on this screen with a large
// voice — the product name in Fraunces over a quiet tagline — then the practical
// rows below it, then the one-paragraph description as the footnote.
import { View, StyleSheet, Linking, Image } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import { Meta, Screen } from '@/components/ui';
import { AppIcon } from '@/lib/illustrations';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

export default function AboutScreen() {
  const theme = useTheme();
  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <AppText variant="display">{t('settings.about')}</AppText>
      </Reveal>

      <Reveal index={1}>
        <Card level={1} style={styles.identity}>
          {/* The app's own mark, not a stand-in glyph: this is the one screen
              whose whole job is to say what the product is. */}
          <Image
            source={AppIcon.icon}
            style={styles.mark}
            accessibilityIgnoresInvertColors
            accessibilityLabel={t('common.appName')}
          />
          <AppText style={[typeScale.title, { color: theme.text }]}>{t('common.appName')}</AppText>
          <Meta>{t('common.tagline')}</Meta>
        </Card>
      </Reveal>

      <Reveal index={2}>
        <Card padded={false}>
          <Row label={t('settings.about')} value={t('common.appName')} first />
          <Row label="Support" value="support@choply.app" onPress={() => void Linking.openURL('mailto:support@choply.app')} />
          <Row label="Web" value="choply.app" onPress={() => void Linking.openURL('https://choply.app')} />
        </Card>
      </Reveal>

      <Reveal index={3}>
        <AppText style={[typeScale.caption, styles.footnote, { color: theme.textSecondary }]}>
          Choply is the cooking partner that lives in your pocket — it saves every recipe you find, finds any recipe you want, and cooks with you.
        </AppText>
      </Reveal>
    </Screen>
  );
}

function Row({ label, value, onPress, first }: {
  label: string;
  value: string;
  onPress?: () => void;
  /** The first row of a plate draws no divider. */
  first?: boolean;
}) {
  const theme = useTheme();
  const divider = first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border };
  const body = (
    <>
      <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{label}</AppText>
      <AppText style={[typeScale.body, { color: theme.textSecondary }]} numberOfLines={1}>{value}</AppText>
      {onPress ? <Icon name="arrow-up-right" size={14} color={theme.textSecondary} /> : null}
    </>
  );
  if (!onPress) return <View style={[styles.row, divider]}>{body}</View>;
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.row, divider]}
    >
      {body}
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  identity: { alignItems: 'center', gap: spacing[2], paddingVertical: spacing[6] },
  mark: {
    width: 72, height: 72, borderRadius: radius.control,
    marginBottom: spacing[1],
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 56, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  footnote: { lineHeight: 20 },
});
