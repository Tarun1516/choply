// TaskListItem (FR-3.7): one task row with the herb-green completion tick.
// Tap to complete (user confirmation = highest confidence source), long-press
// to skip. Status vocabulary: pending | active | completed | skipped | replanned.
//
// C8 — uses design tokens (`useTheme()`) so the partner-session forced-dark
// surface picks up theme overrides without hardcoded hex literals.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { haptics } from '@/lib/haptics';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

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
          haptics.success();
          onToggle();
        }
      }}
      onLongPress={() => {
        if (!done && !skipped && onSkip) {
          haptics.warning();
          onSkip();
        }
      }}
      delayLongPress={450}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 16,
        borderRadius: 12,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: status === 'active' ? theme.ai : theme.border,
        opacity: skipped ? 0.7 : 1,
      }}
    >
      {done || skipped ? (
        <View style={{ width: 24, alignItems: 'center' }}>
          <Icon name={done ? 'check' : 'minus'} size={20} color={done ? theme.success : theme.warningText} />
        </View>
      ) : (
        <AppText style={{ ...typeScale.bodyLarge, fontWeight: '700', width: 24, textAlign: 'center', color: theme.ai }}>
          {order}
        </AppText>
      )}
      <AppText
        style={{
          flex: 1,
          color: done ? theme.textSecondary : theme.text,
          textDecorationLine: done ? 'line-through' : 'none',
          fontStyle: skipped ? 'italic' : 'normal',
        }}
        numberOfLines={2}
      >
        {label}
      </AppText>
    </Pressable>
  );
}
