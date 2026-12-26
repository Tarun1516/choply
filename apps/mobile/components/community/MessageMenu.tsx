// The long-press menu of one message: a small card beside the message that was
// pressed, not a sheet across the screen. A strip of reactions on top, then the
// actions.
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppText from '@/components/AppText';
import Icon, { type IconName } from '@/components/Icon';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { placeMenu, type Point } from '@/lib/menuPlacement';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { t } from '@/lib/i18n';

export interface MessageAction {
  key: string;
  icon: IconName;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}

const WIDTH = 224;

export default function MessageMenu({ anchor, onClose, actions, emoji, onReact, onMoreEmoji }: {
  /** Where the press landed, in window coordinates; null keeps it closed. */
  anchor: Point | null;
  onClose: () => void;
  actions: MessageAction[];
  emoji?: string[];
  onReact?: (emoji: string) => void;
  onMoreEmoji?: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [height, setHeight] = useState(0);
  if (!anchor) return null;
  const at = placeMenu(anchor, { width: WIDTH, height }, window, insets);

  return (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common.close')}>
        <Pressable
          onPress={(e) => e.stopPropagation()}
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          accessibilityViewIsModal
          accessibilityRole="menu"
          style={[
            styles.card,
            { left: at.left, top: at.top, opacity: height ? 1 : 0, backgroundColor: theme.surface, borderColor: theme.border },
            elevation(3, theme, theme.mode),
          ]}
        >
          {emoji && onReact ? (
            <View style={[styles.reactions, { borderBottomColor: theme.border }]}>
              {emoji.map((e) => (
                <Pressable key={e} onPress={() => { haptics.selection(); onReact(e); }} accessibilityRole="button" accessibilityLabel={e} style={styles.emoji}>
                  <AppText style={styles.emojiText}>{e}</AppText>
                </Pressable>
              ))}
              {onMoreEmoji ? (
                <Pressable onPress={onMoreEmoji} accessibilityRole="button" accessibilityLabel={t('community.pickEmoji')} style={styles.emoji}>
                  <Icon name="plus" size={14} color={theme.textSecondary} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {actions.map((action) => (
            <MotionPressable
              key={action.key}
              onPress={() => { haptics.selection(); action.onPress(); }}
              accessibilityRole="menuitem"
              accessibilityLabel={action.label}
              style={styles.row}
            >
              <Icon name={action.icon} size={18} color={action.destructive ? theme.error : theme.textSecondary} />
              <AppText style={[typeScale.caption, styles.label, { color: action.destructive ? theme.error : theme.text }]}>{action.label}</AppText>
            </MotionPressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { position: 'absolute', width: WIDTH, borderWidth: 1, borderRadius: radius.control, paddingVertical: spacing[1] },
  reactions: {
    flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: spacing[1],
    paddingBottom: spacing[1], borderBottomWidth: StyleSheet.hairlineWidth,
  },
  emoji: { width: 34, height: 36, alignItems: 'center', justifyContent: 'center' },
  emojiText: { fontSize: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 40, paddingHorizontal: spacing[3] },
  label: { flex: 1, fontWeight: '500' },
});
