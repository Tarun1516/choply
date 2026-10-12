// TaskListItem (FR-3.7): one task row with the herb-green completion tick.
// Tap to complete (user confirmation = highest confidence source), long-press
// to skip. Status vocabulary: pending | active | completed | skipped | replanned.
//
// C8 — uses design tokens (`useTheme()`) so the partner-session forced-dark
// surface picks up theme overrides without hardcoded hex literals.
import { Pressable, Text } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

interface Props {
  order: number;
  label: string;
  status: string;
  onToggle: () => void;
  /** Long-press: mark as skipped (docs/11:488, FR-3.7). */
  onSkip?: () => void;
}

export default function TaskListItem({ order, label, status, onToggle, onSkip }: Props) {
  const theme = useTheme();
  const done = status === 'completed' || status === 'done';
  const skipped = status === 'skipped';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ checked: done }}
      onPress={() => {
        if (!done && !skipped) {
          // Optional dep — haptic tick when expo-haptics is available.
          void import('expo-haptics' as string)
            .then((m) =>
              ((m as { notificationAsync?: (t: number) => Promise<unknown> }).notificationAsync?.(1) ?? null),
            )
            .catch(() => undefined);
          onToggle();
        }
      }}
      onLongPress={() => {
        if (!done && !skipped && onSkip) {
          void import('expo-haptics' as string)
            .then((m) =>
              ((m as { notificationAsync?: (t: number) => Promise<unknown> }).notificationAsync?.(2) ?? null),
            )
            .catch(() => undefined);
          onSkip();
        }
      }}
      delayLongPress={450}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 14,
        borderRadius: 12,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: status === 'active' ? theme.ai : theme.border,
        opacity: skipped ? 0.7 : 1,
      }}
    >
      <Text style={{ fontWeight: '700', width: 24, textAlign: 'center', fontSize: 16, color: done ? theme.success : skipped ? theme.warning : theme.ai }}>
        {done ? '✓' : skipped ? '–' : order}
      </Text>
      <Text
        style={{
          flex: 1,
          color: done ? theme.textSecondary : theme.text,
          textDecorationLine: done ? 'line-through' : 'none',
          fontStyle: skipped ? 'italic' : 'normal',
        }}
        numberOfLines={2}
      >
        {label}
      </Text>
    </Pressable>
  );
}
