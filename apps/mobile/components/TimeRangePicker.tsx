// TimeRangePicker: choose the time frame a planned meal occupies.
//
// The calendar used to book a meal into a slot ("dinner") with no clock. A cook
// planning a day needs the actual window — "prep at 5, eat at 7" — so this
// control edits a start and an end as minutes from midnight and renders them
// as a localised clock. It is deliberately two steppers over a text field:
// on a phone, tapping + / − is one thumb and never opens a keyboard, and the
// value stays valid at every step (end always after start).
//
// The frame is stored timezone-free (minutes on a date), so the same booking
// reads correctly in any locale.
import { View, StyleSheet } from 'react-native';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import MotionPressable from '@/lib/motion/MotionPressable';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';

export interface TimeFrame { start: number; end: number }

/** The slot's default window, used when the cook has not changed anything. */
export const SLOT_DEFAULT_FRAME: Record<'breakfast' | 'lunch' | 'dinner' | 'snack', TimeFrame> = {
  breakfast: { start: 7 * 60 + 30, end: 8 * 60 + 30 },
  lunch: { start: 12 * 60, end: 13 * 60 },
  dinner: { start: 19 * 60, end: 20 * 60 },
  snack: { start: 16 * 60 + 30, end: 17 * 60 },
};

/** Quick frames offered above the steppers: one tap for the common case. */
const PRESETS: Array<{ label: string; frame: TimeFrame }> = [
  { label: '30 min', frame: { start: 19 * 60, end: 19 * 60 + 30 } },
  { label: '1 hr', frame: { start: 19 * 60, end: 20 * 60 } },
  { label: '2 hr', frame: { start: 19 * 60, end: 21 * 60 } },
];

/** 19:30 in the device's 12/24-hour convention. */
export function clockLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const d = new Date(2000, 0, 1, h, m);
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

const STEP = 15;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export default function TimeRangePicker({ value, onChange }: { value: TimeFrame; onChange: (next: TimeFrame) => void }) {
  const theme = useTheme();

  const setStart = (start: number) => {
    const s = clamp(start, 0, 1439);
    onChange({ start: s, end: Math.max(s + STEP, value.end) });
  };
  const setEnd = (end: number) => {
    const e = clamp(end, 1, 1440);
    onChange({ start: Math.min(value.start, e - STEP), end: e });
  };

  const Stepper = ({ label, minutes, onStep, at }: { label: string; minutes: number; onStep: (delta: number) => void; at: 'start' | 'end' }) => (
    <View style={[styles.stepper, { borderColor: theme.border, backgroundColor: theme.surface }]}>
      <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{label}</AppText>
      <View style={styles.stepperRow}>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel={`${label} earlier`}
          onPress={() => { haptics.selection(); onStep(-STEP); }}
          style={[styles.stepBtn, { borderColor: theme.border }]}
        >
          <Icon name="minus" size={14} color={theme.text} />
        </MotionPressable>
        <AppText tabular style={[typeScale.titleMedium, { color: theme.text, flex: 1, textAlign: 'center' }]}>
          {clockLabel(minutes)}
        </AppText>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel={`${label} later`}
          onPress={() => { haptics.selection(); onStep(STEP); }}
          style={[styles.stepBtn, { borderColor: theme.border }]}
        >
          <Icon name="plus" size={14} color={theme.text} />
        </MotionPressable>
      </View>
      <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{at === 'start' ? 'starts' : 'ends'}</AppText>
    </View>
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.presetRow}>
        {PRESETS.map((p) => {
          const len = value.end - value.start;
          const presetLen = p.frame.end - p.frame.start;
          // Only the duration is a preset choice; the start is the cook's.
          const on = len === presetLen;
          return (
            <MotionPressable
              key={p.label}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => {
                haptics.selection();
                // A preset that would run past midnight keeps the start and
                // ends at 24:00 rather than wrapping silently.
                onChange({ start: value.start, end: Math.min(1440, value.start + presetLen) });
              }}
              style={[
                styles.preset,
                on
                  ? { backgroundColor: theme.ink, borderColor: theme.ink }
                  : { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }]}>
                {p.label}
              </AppText>
            </MotionPressable>
          );
        })}
      </View>
      <View style={styles.steppers}>
        <Stepper label="From" minutes={value.start} onStep={(d) => setStart(value.start + d)} at="start" />
        <Stepper label="To" minutes={value.end} onStep={(d) => setEnd(value.end + d)} at="end" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing[2] },
  presetRow: { flexDirection: 'row', gap: spacing[2] },
  preset: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingVertical: 8, borderRadius: radius.control, borderWidth: 1, minHeight: 36,
  },
  steppers: { flexDirection: 'row', gap: spacing[2] },
  stepper: { flex: 1, gap: 2, padding: spacing[2], borderRadius: radius.control, borderWidth: 1 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  stepBtn: {
    width: 32, height: 32, borderRadius: radius.pill, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
});
