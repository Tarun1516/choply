import React from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { SvgBackArrow, SvgChatBubble, SvgCalendarIcon, SvgProfileIcon } from './SvgIcons';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { palette } from '@/lib/theme/tokens';

interface ChoplyTopBarProps {
  onBack?: () => void;
  showBack?: boolean;
}

/** SVG-derived chrome: 37x38 squircle, 88x40 frosted pill, 36x36 avatar. */
export default function ChoplyTopBar({ onBack, showBack = true }: ChoplyTopBarProps) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDark = theme.mode === 'dark';
  const iconColor = palette.ink;

  const handleBack = () => {
    haptics.selection();
    if (onBack) onBack();
    else if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/home');
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 12) }]}>
      <View style={styles.leftContainer}>
        {showBack ? (
          <Pressable
            onPress={handleBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={({ pressed }) => [styles.backButton, { backgroundColor: theme.glassFill, borderColor: theme.glassBorder, opacity: pressed ? 0.7 : 1 }]}
          >
            <SvgBackArrow size={18} color={iconColor} />
          </Pressable>
        ) : <View style={{ width: 38 }} />}
      </View>

      <View style={styles.rightContainer}>
        <View style={[styles.pillWrapper, { borderColor: theme.glassBorder, backgroundColor: theme.glassFill }]}>
          <BlurView intensity={isDark ? 40 : 24} tint={isDark ? 'dark' : 'light'} style={styles.pillBlur}>
            <View style={styles.pillInner}>
              <Pressable
                onPress={() => { haptics.selection(); router.push('/(tabs)/ai'); }}
                accessibilityRole="button"
                accessibilityLabel="Ask Choply"
                style={({ pressed }) => [styles.pillIconBtn, pressed && styles.pressed]}
              >
                <SvgChatBubble size={20} color={iconColor} />
              </Pressable>
              <View style={[styles.pillDivider, { backgroundColor: theme.glassBorder }]} />
              <Pressable
                onPress={() => { haptics.selection(); router.push('/(tabs)/calendar'); }}
                accessibilityRole="button"
                accessibilityLabel="Meal calendar"
                style={({ pressed }) => [styles.pillIconBtn, pressed && styles.pressed]}
              >
                <SvgCalendarIcon size={20} color={iconColor} />
              </Pressable>
            </View>
          </BlurView>
        </View>

        <Pressable
          onPress={() => { haptics.selection(); router.push('/settings'); }}
          accessibilityRole="button"
          accessibilityLabel="Profile and settings"
          style={({ pressed }) => [styles.avatarButton, pressed && styles.pressed]}
        >
          <SvgProfileIcon size={36} color={iconColor} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 12,
  },
  leftContainer: { alignItems: 'flex-start' },
  rightContainer: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backButton: {
    width: 37, height: 38, borderRadius: 18.5,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  pillWrapper: {
    height: 40, borderRadius: 20, overflow: 'hidden', borderWidth: 1,
  },
  pillBlur: { height: '100%', justifyContent: 'center' },
  pillInner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 6 },
  pillIconBtn: { width: 34, height: 36, alignItems: 'center', justifyContent: 'center' },
  pillDivider: { width: 1, height: 18 },
  avatarButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
});
