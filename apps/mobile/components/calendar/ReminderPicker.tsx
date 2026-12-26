// How long before a meal to be reminded: 2, 5, 10 or 15 minutes with one tap,
// or any time of the cook's own in minutes or hours.
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { MAX_REMINDER_MINUTES, REMINDER_PRESETS, reminderLabel, sortReminders } from '@/lib/reminders';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function ReminderPicker({ value, onChange }: {
  /** Minutes before the meal. */
  value: number[];
  onChange: (next: number[]) => void;
}) {
  const theme = useTheme();
  const [customOpen, setCustomOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<1 | 60>(1);
  const custom = value.filter((m) => !REMINDER_PRESETS.includes(m));
  const minutes = Math.round(Number(amount) * unit);
  const valid = Number.isFinite(minutes) && minutes >= 1 && minutes <= MAX_REMINDER_MINUTES;

  const toggle = (m: number) => {
    haptics.selection();
    onChange(value.includes(m) ? value.filter((x) => x !== m) : sortReminders([...value, m]));
  };

  const addCustom = () => {
    if (!valid) return;
    haptics.selection();
    onChange(sortReminders([...value, minutes]));
    setAmount('');
    setCustomOpen(false);
  };

  const chip = (on: boolean) => [
    styles.chip,
    on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
  ];
  const chipText = (on: boolean) => [typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }];

  return (
    <View style={styles.block}>
      <View style={styles.row}>
        {[...REMINDER_PRESETS, ...custom].map((m) => {
          const on = value.includes(m);
          return (
            <MotionPressable
              key={m}
              onPress={() => toggle(m)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={reminderLabel(m)}
              style={chip(on)}
            >
              <AppText style={chipText(on)}>{reminderLabel(m)}</AppText>
            </MotionPressable>
          );
        })}
        <MotionPressable
          onPress={() => { haptics.selection(); setCustomOpen((v) => !v); }}
          accessibilityRole="button"
          accessibilityState={{ expanded: customOpen }}
          accessibilityLabel={t('calendar.customTime')}
          style={chip(false)}
        >
          <Icon name={customOpen ? 'x' : 'plus'} size={14} color={theme.textSecondary} />
          <AppText style={chipText(false)}>{t('calendar.customTime')}</AppText>
        </MotionPressable>
      </View>

      {customOpen ? (
        <View style={styles.row}>
          <Input
            value={amount}
            onChangeText={(v) => setAmount(v.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            placeholder="30"
            accessibilityLabel={t('calendar.customAmount')}
            maxLength={5}
            autoFocus
            onSubmitEditing={addCustom}
            style={styles.amount}
          />
          {([[1, t('calendar.unitMinutes')], [60, t('calendar.unitHours')]] as Array<[1 | 60, string]>).map(([u, label]) => (
            <MotionPressable
              key={u}
              onPress={() => { haptics.selection(); setUnit(u); }}
              accessibilityRole="radio"
              accessibilityState={{ checked: unit === u }}
              accessibilityLabel={label}
              style={chip(unit === u)}
            >
              <AppText style={chipText(unit === u)}>{label}</AppText>
            </MotionPressable>
          ))}
          <Button label={t('community.add')} variant="support" small disabled={!valid} onPress={addCustom} />
        </View>
      ) : null}

      <Meta>{value.length ? t('calendar.remindHint') : t('calendar.remindNone')}</Meta>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing[2] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[3], minHeight: 40, borderRadius: radius.control, borderWidth: 1, justifyContent: 'center',
  },
  amount: { width: 96 },
});
