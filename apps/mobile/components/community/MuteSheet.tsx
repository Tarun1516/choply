// Mute a conversation for as long as the cook likes: from one minute to for
// ever. Muted conversations send no notifications; messages still arrive.
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Input from '@/components/Input';
import BottomSheet from '@/components/community/BottomSheet';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { muteUntil, MUTE_PRESETS, MUTE_UNITS, type MuteUnit } from '@/lib/muteDuration';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function MuteSheet({ visible, onClose, muted, busy, onMute, onUnmute }: {
  visible: boolean;
  onClose: () => void;
  muted: boolean;
  busy: boolean;
  /** `until` is an ISO instant, or null for ever. */
  onMute: (until: string | null) => void;
  onUnmute: () => void;
}) {
  const theme = useTheme();
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<MuteUnit>('minutes');
  const until = muteUntil(Number(amount), unit);

  const chip = (on: boolean) => [
    styles.chip,
    on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
  ];
  const chipText = (on: boolean) => [typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.text }];

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t('community.muteChannel')}>
      <Meta>{t('community.muteHint')}</Meta>
      <View style={styles.row}>
        {MUTE_PRESETS.map((preset) => {
          const label = t(preset.label, { count: preset.count });
          return (
            <MotionPressable
              key={preset.label + preset.count}
              onPress={() => { haptics.selection(); if (!busy) onMute(muteUntil(preset.count, preset.unit)); }}
              accessibilityRole="button"
              accessibilityLabel={label}
              style={chip(false)}
            >
              <AppText style={chipText(false)}>{label}</AppText>
            </MotionPressable>
          );
        })}
        <MotionPressable
          onPress={() => { haptics.selection(); if (!busy) onMute(null); }}
          accessibilityRole="button"
          accessibilityLabel={t('community.muteForever')}
          style={chip(false)}
        >
          <AppText style={chipText(false)}>{t('community.muteForever')}</AppText>
        </MotionPressable>
      </View>

      <AppText variant="captionStrong">{t('community.muteCustom')}</AppText>
      <View style={styles.row}>
        <Input
          value={amount}
          onChangeText={(v) => setAmount(v.replace(/[^0-9]/g, ''))}
          keyboardType="number-pad"
          placeholder="45"
          maxLength={4}
          accessibilityLabel={t('community.muteCustom')}
          style={styles.amount}
        />
        {MUTE_UNITS.map((u) => (
          <MotionPressable
            key={u.unit}
            onPress={() => { haptics.selection(); setUnit(u.unit); }}
            accessibilityRole="radio"
            accessibilityState={{ checked: unit === u.unit }}
            accessibilityLabel={t(u.label)}
            style={chip(unit === u.unit)}
          >
            <AppText style={chipText(unit === u.unit)}>{t(u.label)}</AppText>
          </MotionPressable>
        ))}
      </View>
      <Button
        label={t('community.muteAction')}
        variant="action"
        loading={busy}
        disabled={busy || !until}
        onPress={() => { if (until) onMute(until); }}
      />
      {muted ? <Button label={t('community.unmute')} variant="outline" disabled={busy} onPress={onUnmute} /> : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  chip: { paddingHorizontal: spacing[3], minHeight: 40, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  amount: { width: 96 },
});
