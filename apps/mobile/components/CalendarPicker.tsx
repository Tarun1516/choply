// CalendarPicker: a minimal month-grid date picker. Avoids pulling in a heavy
// date library — renders the days of a single month and emits ISO yyyy-mm-dd
// strings. Locale is honored for month names. It can show one chosen day, a
// start-to-end range, or any set of days; today is always ringed.
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';
import { isoDay, parseDay } from '@/lib/calendarView';

export interface CalendarPickerProps {
  value?: string; // yyyy-mm-dd
  /** Several chosen days (custom dates, or both ends of a range). */
  selected?: string[];
  /** Days between these two are tinted. */
  range?: { start: string; end: string | null };
  onChange: (iso: string) => void;
  /** Initial visible month, default = today. */
  initialMonth?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
// Monday-first, like the rest of the app's calendars.
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function toIso(y: number, m: number, d: number): string {
  const mm = String(m + 1).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

export default function CalendarPicker({ value, selected, range, onChange, initialMonth }: CalendarPickerProps) {
  const theme = useTheme();
  const today = new Date();
  const todayIso = isoDay(today);
  // parseDay, not new Date(): the latter reads a bare date as UTC midnight.
  const init = initialMonth ? parseDay(initialMonth) : today;
  const [view, setView] = useState<{ y: number; m: number }>({ y: init.getFullYear(), m: init.getMonth() });

  const grid = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const startWeekday = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
    const cells: Array<{ day: number | null; iso?: string }> = [];
    for (let i = 0; i < startWeekday; i++) cells.push({ day: null });
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, iso: toIso(view.y, view.m, d) });
    while (cells.length % 7 !== 0) cells.push({ day: null });
    return cells;
  }, [view]);

  const shift = (delta: number) => {
    setView((v) => {
      const next = new Date(v.y, v.m + delta, 1);
      return { y: next.getFullYear(), m: next.getMonth() };
    });
  };

  const arrow = (delta: number, icon: 'chevron-left' | 'chevron-right', label: string, double?: boolean) => (
    <Pressable
      onPress={() => shift(delta)}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}
    >
      <Icon name={icon} size={double ? 14 : 20} color={double ? theme.textSecondary : theme.primary} />
      {double ? <View style={{ marginLeft: -8 }}><Icon name={icon} size={14} color={theme.textSecondary} /></View> : null}
    </Pressable>
  );

  return (
    <View
      style={{
        backgroundColor: theme.surface,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.border,
        padding: 12,
        gap: 8,
      }}
      accessibilityRole={'grid' as never}
      accessibilityLabel={`${MONTH_NAMES[view.m]} ${view.y}`}
    >
      {/* One chevron steps a month; the pair steps a year. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {arrow(-12, 'chevron-left', t('calendar.previousYear'), true)}
        {arrow(-1, 'chevron-left', t('common.previous'))}
        <AppText style={{ color: theme.text, textAlign: 'center', flex: 1, ...typeScale.titleMedium }}>
          {MONTH_NAMES[view.m]} {view.y}
        </AppText>
        {arrow(1, 'chevron-right', t('common.next'))}
        {arrow(12, 'chevron-right', t('calendar.nextYear'), true)}
      </View>

      <View style={{ flexDirection: 'row' }}>
        {WEEKDAYS.map((d, i) => (
          <View key={i} style={{ flex: 1, alignItems: 'center', paddingVertical: 4 }}>
            <AppText style={{ color: theme.textSecondary, ...typeScale.overline,}}>{d}</AppText>
          </View>
        ))}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {grid.map((cell, i) => {
          if (cell.day === null) {
            return <View key={i} style={{ width: `${100 / 7}%`, aspectRatio: 1 }} />;
          }
          const iso = cell.iso!;
          const chosen = value === iso || (selected?.includes(iso) ?? false);
          const inRange = Boolean(range?.end && iso >= range.start && iso <= range.end);
          const isToday = iso === todayIso;
          return (
            <Pressable
              key={i}
              onPress={() => cell.iso && onChange(cell.iso)}
              style={{
                width: `${100 / 7}%`,
                aspectRatio: 1,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: inRange ? theme.primarySoft : 'transparent',
              }}
              accessibilityRole={'gridcell' as never}
              accessibilityLabel={isToday ? `${iso}, ${t('calendar.today')}` : iso}
              accessibilityState={{ selected: chosen || inRange }}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: chosen ? theme.primary : 'transparent',
                  borderWidth: isToday ? 2 : 0,
                  borderColor: theme.ink,
                }}
              >
                <AppText
                  style={{
                    color: chosen ? theme.onPrimary : theme.text,
                    ...typeScale.body,
                  }}
                >
                  {cell.day}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
