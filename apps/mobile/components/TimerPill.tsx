// TimerPill (FR-3.8): named countdown chip with local ticking; red when
// fired, muted when cancelled. Timers are server-persisted (session_timers)
// and fire server-side via the sweep, so a killed app never loses one.
//
// C8 — uses design tokens via `useTheme()` instead of hardcoded hex literals.
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { typeScale } from '@choply/config';
import { haptics } from '@/lib/haptics';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

interface Props {
  label: string;
  endsAt: string | null;
  status: string;
  onCancel?: () => void;
}

export default function TimerPill({ label, endsAt, status, onCancel }: Props) {
  const theme = useTheme();
  const [remaining, setRemaining] = useState(() => remainingSeconds(endsAt));

  useEffect(() => {
    if (status !== 'running') return;
    const t = setInterval(() => setRemaining(remainingSeconds(endsAt)), 1000);
    return () => clearInterval(t);
  }, [endsAt, status]);

  const fired = status === 'fired' || (status === 'running' && remaining <= 0);
  const wasFired = useRef(fired);
  useEffect(() => {
    if (fired && !wasFired.current) haptics.warning();
    wasFired.current = fired;
  }, [fired]);

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 999,
        backgroundColor: theme.surfaceMuted,
        borderWidth: 1,
        borderColor: fired ? theme.success : theme.border,
      }}
    >
      <AppText style={{ ...typeScale.caption, color: theme.text, maxWidth: 140 }} numberOfLines={1}>
        {label}
      </AppText>
      <AppText style={{ ...typeScale.timerNumeral, color: fired ? theme.success : theme.ai }}>
        {status === 'cancelled'
          ? t('common.cancel')
          : status === 'paused'
            ? t('common.loading')
            : remaining > 0
              ? format(remaining)
              : t('common.done')}
      </AppText>
      {onCancel && !fired && status === 'running' ? (
        <Pressable
          onPress={onCancel}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel')}
          style={{ paddingHorizontal: 4 }}
        >
          <Icon name="x" size={16} color={theme.textSecondary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function remainingSeconds(endsAt: string | null): number {
  if (!endsAt) return 0;
  return Math.max(0, Math.round((new Date(endsAt).getTime() - Date.now()) / 1000));
}

function format(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
