// MealSlotPicker: a 7-day x 4-slot grid for assigning recipes to meal slots.
// Pure UI; the caller owns the underlying schedule state.
//
// FR-5.1 asks for "drag to move". A drag is strictly additive to the existing
// tap interaction, not a replacement:
//
//   * empty cell   -> the grid does NOT claim the responder, so the inner
//     Pressable fires and the caller books the recipe, as before.
//   * occupied cell, no movement -> the grid claims the responder and replays
//     `onPick`, so tap-to-move is unchanged.
//   * occupied cell, dragged     -> the grid claims the responder and calls
//     `onDropMove` with the source and target cell.
//
// A drop never mutates anything itself; the caller decides, which is what lets
// the calendar screen show its scope sheet (this / following / all) before a
// recurring series is altered.
import { Pressable, View, PanResponder, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useMemo, useRef, useState } from 'react';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

export type MealSlot = 'breakfast' | 'lunch' | 'snack' | 'dinner';

export const MEAL_SLOTS: { value: MealSlot; label: string; icon: IconName }[] = [
  { value: 'breakfast', label: 'Breakfast', icon: 'croissant' },
  { value: 'lunch', label: 'Lunch', icon: 'cooking-pot' },
  { value: 'snack', label: 'Snack', icon: 'cookie' },
  { value: 'dinner', label: 'Dinner', icon: 'utensils-crossed' },
];

function mealSlotLabel(value: MealSlot): string {
  if (value === 'breakfast') return t('calendar.breakfast');
  if (value === 'lunch') return t('calendar.lunch');
  if (value === 'dinner') return t('calendar.dinner');
  return t('calendar.snack');
}

export interface MealSlotPickerProps {
  /** ISO yyyy-mm-dd -> MealSlot -> recipe title or null. */
  schedule: Record<string, Partial<Record<MealSlot, string | null>>>;
  weekStart: string; // yyyy-mm-dd of Sunday/Monday
  onPick?: (date: string, slot: MealSlot) => void;
  /** FR-5.1 drag-to-move. Fired only for a completed drag of an occupied cell. */
  onDropMove?: (from: { date: string; slot: MealSlot }, to: { date: string; slot: MealSlot }) => void;
  /** Day labels; defaults to M/T/W/T/F/S/S. */
  dayLabels?: string[];
}

const DEFAULT_DAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export default function MealSlotPicker({
  schedule,
  weekStart,
  onPick,
  onDropMove,
  dayLabels = DEFAULT_DAY_LABELS,
}: MealSlotPickerProps) {
  const theme = useTheme();
  const start = new Date(weekStart);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d.toISOString().slice(0, 10);
  });

  // ── Drag-to-move geometry ────────────────────────────────────────────────
  // The grid is uniform: a fixed-width label gutter, a 7-wide day header, then
  // 4 equally-tall slot rows. Measuring the container and the header is enough
  // to hit-test a touch point back to a cell without a ref per cell.
  const LABEL_W = 80;
  const [gridH, setGridH] = useState(0);
  const [headerH, setHeaderH] = useState(0);
  const [dragFrom, setDragFrom] = useState<{ date: string; slot: MealSlot } | null>(null);
  const [hover, setHover] = useState<{ date: string; slot: MealSlot } | null>(null);
  const gridW = useRef(0);
  const panStart = useRef<{ x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const DRAG_THRESHOLD = 6;

  const cellAt = useMemo(
    () =>
      (x: number, y: number): { date: string; slot: MealSlot } | null => {
        const bodyY = y - headerH;
        if (gridW.current <= 0 || headerH <= 0 || gridH <= 0) return null;
        const rowH = (gridH - headerH) / MEAL_SLOTS.length;
        if (bodyY < 0 || rowH <= 0) return null;
        const col = Math.floor((x - LABEL_W) / ((gridW.current - LABEL_W) / 7));
        const row = Math.floor(bodyY / rowH);
        if (col < 0 || col > 6 || row < 0 || row >= MEAL_SLOTS.length) return null;
        // The header is also draggable-looking; do not treat a tap in it as a cell.
        if (x < LABEL_W) return null;
        return { date: days[col]!, slot: MEAL_SLOTS[row]!.value };
      },
    [days, gridH, headerH],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Only claim a gesture that STARTS on an occupied cell, so empty cells
        // keep their normal Pressable behaviour.
        onStartShouldSetPanResponder: (e: GestureResponderEvent) => {
          const { locationX, locationY } = e.nativeEvent;
          const cell = cellAt(locationX, locationY);
          if (!cell) return false;
          if (schedule[cell.date]?.[cell.slot] == null) return false;
          panStart.current = { x: locationX, y: locationY };
          dragging.current = false;
          return true;
        },
        onMoveShouldSetPanResponder: (_e, g) => {
          if (!panStart.current) return false;
          return Math.hypot(g.dx, g.dy) > DRAG_THRESHOLD;
        },
        onPanResponderGrant: (e: GestureResponderEvent) => {
          const cell = cellAt(e.nativeEvent.locationX, e.nativeEvent.locationY);
          if (cell) {
            setDragFrom(cell);
            setHover(cell);
          }
        },
        onPanResponderMove: (e: GestureResponderEvent) => {
          if (!panStart.current) return;
          if (!dragging.current && Math.hypot(e.nativeEvent.locationX - panStart.current.x, e.nativeEvent.locationY - panStart.current.y) > DRAG_THRESHOLD) {
            dragging.current = true;
          }
          if (dragging.current) setHover(cellAt(e.nativeEvent.locationX, e.nativeEvent.locationY));
        },
        onPanResponderRelease: (e: GestureResponderEvent) => {
          const from = dragFrom;
          const to = cellAt(e.nativeEvent.locationX, e.nativeEvent.locationY);
          const moved = dragging.current;
          panStart.current = null;
          dragging.current = false;
          setDragFrom(null);
          setHover(null);
          if (!from) return;
          if (moved && to && (to.date !== from.date || to.slot !== from.slot)) {
            onDropMove?.(from, to);   // a real drag
          } else if (!moved) {
            onPick?.(from.date, from.slot); // replay the tap
          }
        },
        onPanResponderTerminate: () => {
          panStart.current = null;
          dragging.current = false;
          setDragFrom(null);
          setHover(null);
        },
      }),
    [cellAt, dragFrom, onDropMove, onPick, schedule],
  );

  return (
    <View
      {...panResponder.panHandlers}
      onLayout={(e: LayoutChangeEvent) => {
        gridW.current = e.nativeEvent.layout.width;
        setGridH(e.nativeEvent.layout.height);
      }}
      style={{ backgroundColor: theme.surface, borderRadius: 16, borderWidth: 1, borderColor: theme.border, padding: 8 }}
      accessibilityRole={'grid' as never}
      accessibilityLabel={t('calendar.title')}
      accessibilityHint={t('calendar.dragHint')}
    >
      <View
        style={{ flexDirection: 'row' }}
        onLayout={(e: LayoutChangeEvent) => setHeaderH(e.nativeEvent.layout.height)}
      >
        <View style={{ width: 80 }} />
        {days.map((d, i) => (
          <View key={d} style={{ flex: 1, alignItems: 'center', paddingVertical: 4 }}>
            <AppText style={{ color: theme.textSecondary, ...typeScale.overline,}}>
              {dayLabels[i] ?? ''}
            </AppText>
          </View>
        ))}
      </View>
      {MEAL_SLOTS.map((slot) => (
        <View key={slot.value} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 80, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name={slot.icon} size={16} color={theme.textSecondary} />
            <AppText style={{ color: theme.text, ...typeScale.captionStrong,}}>
              {mealSlotLabel(slot.value)}
            </AppText>
          </View>
          {days.map((d) => {
            const assigned = schedule[d]?.[slot.value];
            const isHover = hover?.date === d && hover?.slot === slot.value;
            return (
              <Pressable
                key={`${d}-${slot.value}`}
                onPress={() => onPick?.(d, slot.value)}
                // While a drag is in flight the grid owns the gesture, so the
                // target is marked with a dashed-looking outline rather than
                // implying it can be pressed.
                style={{
                  flex: 1,
                  margin: 4,
                  minHeight: 44,
                  borderRadius: 8,
                  backgroundColor: isHover ? theme.aiSoft : assigned ? theme.primarySoft : theme.surfaceMuted,
                  borderWidth: isHover ? 2 : 1,
                  borderColor: isHover ? theme.ai : assigned ? theme.primary : theme.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 4,
                }}
                accessibilityRole="button"
                accessibilityLabel={`${mealSlotLabel(slot.value)} on ${d}${assigned ? `, ${assigned}` : ', empty'}`}
              >
                <AppText
                  numberOfLines={1}
                  style={{ color: assigned ? theme.primaryText : theme.textSecondary, ...typeScale.overline,}}
                >
                  {assigned ?? '+'}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
