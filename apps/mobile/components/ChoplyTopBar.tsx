import React, { useState } from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import Icon from './Icon';
import ProfileAvatar from './ProfileAvatar';
import CommunitySidebar from './CommunitySidebar';
import SlideInPanel from '@/lib/motion/SlideInPanel';
import { useSession } from '@/lib/session';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import { t } from '@/lib/i18n';

interface ChoplyTopBarProps {
  onBack?: () => void;
  showBack?: boolean;
  /** The channel this bar sits over, so the sidebar can mark it as current. */
  channelId?: string;
  /**
   * Draw the sidebar control under the back button. Defaults to whether this
   * screen is part of the community: the drawer lists channels, communities
   * and DMs, so a hash on the pantry or settings would be a door to somewhere
   * unrelated. Pass explicitly only to override.
   */
  showSidebar?: boolean;
}

/** True for the community hub and everything routed under /community. */
function isCommunityRoute(pathname: string): boolean {
  return pathname === '/community' || pathname === '/(tabs)/community' || pathname.startsWith('/community/');
}

/** SVG-derived chrome: 37x38 squircle, 88x40 frosted pill, 36x36 avatar. */
export default function ChoplyTopBar({ onBack, showBack = true, channelId, showSidebar }: ChoplyTopBarProps) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { user } = useSession();
  const pathname = usePathname() ?? '';
  const sidebarVisible = showSidebar ?? isCommunityRoute(pathname);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Every glyph in the chrome is full ink: it is the only value with enough
  // contrast against both the glass pill and the page wash.
  const iconColor = theme.ink;

  const handleBack = () => {
    haptics.selection();
    if (onBack) onBack();
    else if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/home');
  };

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 12) }]}>
      {/* Left stack: the way out on top, the way around under it. A back
          control is never absent from a screen that can be deeper than the
          tabs, and the sidebar is the one control that reaches every channel,
          community and DM from anywhere in the product. */}
      <View style={styles.leftStack}>
        {showBack ? (
          <MotionPressable
            onPress={handleBack}
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
            accessibilityHint="Returns to the previous screen"
            hitSlop={6}
            style={[
              styles.backButton,
              { backgroundColor: theme.surface, borderColor: theme.border },
              elevation(2, theme, theme.mode),
            ]}
          >
            <Icon name="chevron-left" size={22} color={iconColor} />
          </MotionPressable>
        ) : null}
        {sidebarVisible ? (
          <MotionPressable
            onPress={() => { haptics.selection(); setSidebarOpen(true); }}
            accessibilityRole="button"
            accessibilityLabel={t('community.openSidebar')}
            accessibilityHint={t('community.openSidebarHint')}
            hitSlop={6}
            style={[
              styles.backButton,
              { backgroundColor: theme.surface, borderColor: theme.border },
              elevation(1, theme, theme.mode),
            ]}
          >
            <Icon name="hash" size={20} color={iconColor} />
          </MotionPressable>
        ) : null}
      </View>

      <View style={styles.rightContainer}>
        <View style={[styles.pillWrapper, { borderColor: theme.glassBorder, backgroundColor: theme.glassFill }]}>
          <BlurView intensity={24} tint="light" style={styles.pillBlur}>
            <View style={styles.pillInner}>
              <Pressable
                onPress={() => { haptics.selection(); router.push('/(tabs)/ai'); }}
                accessibilityRole="button"
                accessibilityLabel="Ask Choply"
                style={({ pressed }) => [styles.pillIconBtn, pressed && styles.pressed]}
              >
                <Icon name="message-circle" size={20} color={iconColor} />
              </Pressable>
              <View style={[styles.pillDivider, { backgroundColor: theme.glassBorder }]} />
              <Pressable
                onPress={() => { haptics.selection(); router.push('/(tabs)/calendar'); }}
                accessibilityRole="button"
                accessibilityLabel="Meal calendar"
                style={({ pressed }) => [styles.pillIconBtn, pressed && styles.pressed]}
              >
                <Icon name="calendar-days" size={20} color={iconColor} />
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
          <ProfileAvatar uri={user?.avatarUrl} size={36} name={user?.displayName} />
        </Pressable>
      </View>

      <SlideInPanel visible={sidebarOpen} onClose={() => setSidebarOpen(false)} side="left">
        <CommunitySidebar
          onClose={() => setSidebarOpen(false)}
          currentChannelId={channelId}
        />
      </SlideInPanel>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingBottom: 12,
  },
  // Two controls stacked: back above, sidebar below, both 44pt plates.
  leftStack: { alignItems: 'flex-start', gap: 8 },
  rightContainer: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  // A solid plate, not glass. The previous version was 80%-transparent white
  // over a #F7EDE9 page — a 1.06:1 difference, which is why nobody could see
  // it. An opaque surface with an opaque border reads as a control at any
  // scroll position and over any content behind it.
  backButton: {
    width: 44, height: 44, borderRadius: radius.control,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  pillWrapper: {
    height: 44, borderRadius: 22, overflow: 'hidden', borderWidth: 1,
  },
  pillBlur: { height: '100%', justifyContent: 'center' },
  pillInner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2, gap: 2 },
  pillIconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pillDivider: { width: 1, height: 18 },
  avatarButton: {
    width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
});
