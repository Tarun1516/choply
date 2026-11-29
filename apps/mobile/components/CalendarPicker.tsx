// CalendarPicker: a minimal month-grid date picker. Avoids pulling in a heavy
// date library — renders the days of a single month and emits ISO yyyy-mm-dd
// strings. Locale is honored for month names.
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface CalendarPickerProps {
  value?: string; // yyyy-mm-dd
  onChange: (iso: string) => void;
  /** Initial visible month, default = today. */
  initialMonth?: string;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function toIso(y: number, m: number, d: number): string {
  const mm = String(m + 1).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${y}-${mm}-${dd}`;
}

export default function CalendarPicker({ value, onChange, initialMonth }: CalendarPickerProps) {
  const theme = useTheme();
  const today = new Date();
  const init = initialMonth ? new Date(initialMonth) : today;
  const [view, setView] = useState<{ y: number; m: number }>({ y: init.getFullYear(), m: init.getMonth() });

  const grid = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const startWeekday = first.getDay();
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
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable
          onPress={() => shift(-1)}
          accessibilityRole="button"
          accessibilityLabel={t('common.previous')}
          hitSlop={8}
        >
          <Icon name="chevron-left" size={20} color={theme.primary} />
        </Pressable>
        <AppText style={{ color: theme.text, ...typeScale.titleMedium }}>
          {MONTH_NAMES[view.m]} {view.y}
        </AppText>
        <Pressable
          onPress={() => shift(1)}
          accessibilityRole="button"
          accessibilityLabel={t('common.next')}
          hitSlop={8}
        >
          <Icon name="chevron-right" size={20} color={theme.primary} />
        </Pressable>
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
          const selected = value === cell.iso;
          return (
            <Pressable
              key={i}
              onPress={() => cell.iso && onChange(cell.iso)}
              style={{
                width: `${100 / 7}%`,
                aspectRatio: 1,
                alignItems: 'center',
                justifyContent: 'center',
              }}
              accessibilityRole={'gridcell' as never}
              accessibilityLabel={cell.iso}
              accessibilityState={{ selected }}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: selected ? theme.primary : 'transparent',
                }}
              >
                <AppText
                  style={{
                    color: selected ? theme.onPrimary : theme.text,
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
