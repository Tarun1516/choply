import React from 'react';
import { View, StyleSheet, Image } from 'react-native';
import Icon from './Icon';
import AppText from './AppText';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import Button from './Button';
import Reveal from '@/lib/motion/Reveal';
import { translateLiteral } from '@/lib/i18n';


interface EmptyStateProps {
  title: string;
  body?: string;
  icon?: React.ComponentProps<typeof import('./Icon').default>['name'];
  /** Optional hand-drawn illustration above the title (see lib/illustrations). */
  image?: React.ComponentProps<typeof Image>['source'];
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Empty is a designed state, not a missing one.
 *
 * The mark is a disc sitting in a soft ember halo — the same two-light treatment
 * as the home hero, so an empty screen still belongs to the product. It rises
 * into place, which reads as "this finished loading and there is nothing here"
 * rather than as a static apology.
 */
export default function EmptyState({ title, body, icon = 'chef-hat', image, actionLabel, onAction }: EmptyStateProps) {
  const theme = useTheme();
  return (
    <Reveal>
      <View style={styles.container}>
        {image ? (
          // The illustration family ships on true transparency with a 10% clear
          // margin, so it is contained (never cropped) and sits straight on the
          // page in both themes.
          <Image source={image} style={styles.image} resizeMode="contain" accessibilityIgnoresInvertColors />
        ) : (
          <View style={styles.markWrap}>
            <View pointerEvents="none" style={[styles.halo, { backgroundColor: theme.secondarySoft }]} />
            <View style={[styles.mark, { backgroundColor: theme.inkSoft }]}>
              <Icon name={icon} size={32} color={theme.primary} />
            </View>
          </View>
        )}
        <View style={styles.copy}>
          <AppText style={[typeScale.title, styles.title, { color: theme.text }]}>{translateLiteral(title)}</AppText>
          {body ? (
            <AppText style={[typeScale.body, styles.body, { color: theme.textSecondary }]}>{translateLiteral(body)}</AppText>
          ) : null}
        </View>
        {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} /> : null}
      </View>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  container: { paddingVertical: spacing[8], alignItems: 'center', gap: spacing[4] },
  markWrap: { alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 152, height: 152, borderRadius: radius.pill },
  mark: { width: 72, height: 72, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  image: { width: 240, height: 190 },
  copy: { alignItems: 'center', gap: spacing[2], maxWidth: 320 },
  title: { textAlign: 'center' },
  body: { textAlign: 'center' },
});
