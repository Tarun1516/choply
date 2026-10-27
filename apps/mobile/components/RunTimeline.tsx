// RunTimeline: a vertical timeline of agent run events. Renders each step as
// a row with a status dot, title, and timestamp.
import { View } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export type RunEventStatus = 'pending' | 'running' | 'success' | 'failed' | 'skipped';

export interface RunEvent {
  id: string;
  title: string;
  detail?: string;
  status: RunEventStatus;
  at?: string;
}

export interface RunTimelineProps {
  events: RunEvent[];
}

const STATUS_COLOR: Record<RunEventStatus, keyof ReturnType<typeof useTheme>> = {
  pending: 'border',
  running: 'primary',
  success: 'success',
  failed: 'error',
  skipped: 'textSecondary',
};

export default function RunTimeline({ events }: RunTimelineProps) {
  const theme = useTheme();
  return (
    <View style={{ padding: 12 }} accessibilityRole="list" accessibilityLabel={t('agents.runHistory')}>
      {events.map((e, idx) => {
        const colorKey = STATUS_COLOR[e.status];
        const color = theme[colorKey] as string;
        const isLast = idx === events.length - 1;
        return (
          <View
            key={e.id}
            style={{ flexDirection: 'row', gap: 12 }}
            accessibilityRole={'listitem' as never}
            accessibilityLabel={`${e.title}, ${e.status}`}
          >
            <View style={{ alignItems: 'center', width: 16 }}>
              <View
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  backgroundColor: color,
                  marginTop: 8,
                }}
              />
              {!isLast ? (
                <View
                  style={{
                    width: 2,
                    flex: 1,
                    backgroundColor: theme.border,
                    marginTop: 4,
                  }}
                />
              ) : null}
            </View>
            <View style={{ flex: 1, paddingBottom: isLast ? 0 : 16 }}>
              <AppText style={{ color: theme.text, ...typeScale.bodyStrong,}}>{e.title}</AppText>
              {e.detail ? (
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption }} numberOfLines={3}>
                  {e.detail}
                </AppText>
              ) : null}
              {e.at ? (
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption,marginTop: 4 }}>{e.at}</AppText>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
