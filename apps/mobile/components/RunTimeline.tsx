// RunTimeline: a vertical timeline of agent run events. Renders each step as
// a row with a status dot, title, and timestamp.
import { Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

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
                  marginTop: 6,
                }}
              />
              {!isLast ? (
                <View
                  style={{
                    width: 2,
                    flex: 1,
                    backgroundColor: theme.border,
                    marginTop: 2,
                  }}
                />
              ) : null}
            </View>
            <View style={{ flex: 1, paddingBottom: isLast ? 0 : 16 }}>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }}>{e.title}</Text>
              {e.detail ? (
                <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={3}>
                  {e.detail}
                </Text>
              ) : null}
              {e.at ? (
                <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 2 }}>{e.at}</Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
