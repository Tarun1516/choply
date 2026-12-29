// The pantry's two actions, rounded and resting just above the dock, where the
// thumb already is: scan a product (the lead) and add an item by hand. Scanning
// happens in a sheet over the list, never on a page of its own.
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AppText from '@/components/AppText';
import Icon, { type IconName } from '@/components/Icon';
import ScanSheet from '@/components/pantry/ScanSheet';
import { dockClearance } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useLayout } from '@/lib/theme/layout';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import { t } from '@/lib/i18n';

const HEIGHT = 56;
/** Room a pantry list leaves at its end so the last row clears the bar. */
export const PANTRY_ACTIONS_CLEARANCE = HEIGHT + spacing[4];

export default function PantryActions({ onAdd, onChanged }: { onAdd: () => void; onChanged: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const layout = useLayout();
  const [scanning, setScanning] = useState(false);

  return (
    <>
      <View pointerEvents="box-none" style={[styles.wrap, { bottom: dockClearance(insets.bottom, spacing[2]) }]}>
        <View pointerEvents="box-none" style={[styles.row, { width: layout.dockWidth }]}>
          <Pill
            icon="camera"
            label={t('pantry.scanEntry')}
            filled
            onPress={() => setScanning(true)}
          />
          <Pill icon="plus" label={t('pantry.addItem')} onPress={onAdd} />
        </View>
      </View>
      <ScanSheet visible={scanning} onClose={() => setScanning(false)} onChanged={onChanged} />
    </>
  );
}

function Pill({ icon, label, filled, onPress }: { icon: IconName; label: string; filled?: boolean; onPress: () => void }) {
  const theme = useTheme();
  const fg = filled ? theme.onPrimary : theme.text;
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.pill,
        filled
          ? { backgroundColor: theme.primary, borderColor: theme.primary, flex: 1.3 }
          : { backgroundColor: theme.surface, borderColor: theme.border },
        elevation(2, theme, theme.mode),
      ]}
    >
      <Icon name={icon} size={20} color={fg} />
      <AppText variant="captionStrong" numberOfLines={2} style={{ color: fg, flexShrink: 1, textAlign: 'center' }}>{label}</AppText>
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  row: { flexDirection: 'row', gap: spacing[2] },
  pill: {
    flex: 1, height: HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing[2], paddingHorizontal: spacing[3], borderRadius: radius.pill, borderWidth: 1,
  },
});
