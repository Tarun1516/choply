// A date, typed or picked. Typing stays available; the calendar button opens a
// month grid with one-tap month and year jumps, because an expiry date is often
// a year or two away and nobody should press "next" twenty times.
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import CalendarPicker from '@/components/CalendarPicker';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import SheetClose from '@/components/SheetClose';
import { parseDateInput } from '@/lib/dateInput';
import { isoDay, parseDay } from '@/lib/calendarView';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { t, translateLiteral } from '@/lib/i18n';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function DateField({ label, value, onChange }: {
  label: string;
  /** ISO yyyy-mm-dd once complete; whatever was typed until then. */
  value: string;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const chosen = parseDateInput(value);
  const [month, setMonth] = useState(() => chosen ?? isoDay(new Date()));
  const shown = parseDay(month);
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 13 }, (_, i) => thisYear - 2 + i);

  const openCalendar = () => {
    haptics.selection();
    setMonth(chosen ?? isoDay(new Date()));
    setOpen(true);
  };

  const jump = (year: number, m: number) => {
    haptics.selection();
    setMonth(`${year}-${String(m + 1).padStart(2, '0')}-01`);
  };

  const chip = (on: boolean) => [
    styles.chip,
    on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
  ];
  const chipText = (on: boolean) => [typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.text }];

  return (
    <View>
      <Input
        label={label}
        value={value}
        onChangeText={(v) => { setTouched(false); onChange(v); }}
        onBlur={() => { setTouched(true); if (chosen) onChange(chosen); }}
        placeholder="YYYY-MM-DD"
        accessibilityLabel={translateLiteral(label)}
        autoCorrect={false}
        keyboardType="numbers-and-punctuation"
        error={touched && value.trim() && !chosen ? t('common.invalidDate') : undefined}
        helperText={t('common.dateTypeHint')}
        trailing={(
          <View style={styles.trailing}>
            {value ? (
              <Pressable onPress={() => { onChange(''); setTouched(false); }} accessibilityRole="button" accessibilityLabel={t('common.clearDate')} style={styles.button}>
                <Icon name="x" size={14} color={theme.textSecondary} />
              </Pressable>
            ) : null}
            <Pressable onPress={openCalendar} accessibilityRole="button" accessibilityLabel={`${t('common.pickDate')}: ${translateLiteral(label)}`} style={styles.button}>
              <Icon name="calendar-days" size={20} color={theme.primaryText} />
            </Pressable>
          </View>
        )}
      />

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel={t('common.close')} />
          <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]} accessibilityViewIsModal>
            <View style={styles.head}>
              <AppText variant="titleMedium" style={styles.flex}>{translateLiteral(label)}</AppText>
              <SheetClose onClose={() => setOpen(false)} />
            </View>
            <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} accessibilityLabel={t('common.year')}>
                {years.map((y) => (
                  <Pressable key={y} onPress={() => jump(y, shown.getMonth())} accessibilityRole="radio" accessibilityState={{ selected: y === shown.getFullYear() }} style={chip(y === shown.getFullYear())}>
                    <AppText tabular style={chipText(y === shown.getFullYear())}>{y}</AppText>
                  </Pressable>
                ))}
              </ScrollView>
              <View style={styles.months}>
                {MONTHS.map((name, i) => (
                  <Pressable key={name} onPress={() => jump(shown.getFullYear(), i)} accessibilityRole="radio" accessibilityState={{ selected: i === shown.getMonth() }} style={[chip(i === shown.getMonth()), styles.month]}>
                    <AppText style={chipText(i === shown.getMonth())}>{name}</AppText>
                  </Pressable>
                ))}
              </View>
              {/* Keyed by month so a jump above moves the grid. */}
              <CalendarPicker
                key={month.slice(0, 7)}
                value={chosen ?? undefined}
                initialMonth={month}
                onChange={(iso) => { haptics.selection(); onChange(iso); setTouched(false); setOpen(false); }}
              />
              <Button label={t('common.cancel')} variant="quiet" onPress={() => setOpen(false)} />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  trailing: { flexDirection: 'row', alignItems: 'center' },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[4] },
  dialog: { width: '100%', maxWidth: 380, maxHeight: '92%', borderRadius: radius.sheet, borderWidth: 1, padding: spacing[4], gap: spacing[3] },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  body: { gap: spacing[3] },
  row: { gap: spacing[2] },
  months: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
  chip: { minHeight: 44, paddingHorizontal: spacing[3], borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  month: { flexGrow: 1, flexBasis: '15%', paddingHorizontal: spacing[1] },
});
