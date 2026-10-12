// Section: titled wrapper that stacks a header above arbitrary children. Used
// for grouping forms, settings, and feed clusters.
import { type ReactNode } from 'react';
import { View, Text, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface SectionProps {
  title?: string;
  description?: string;
  /** Optional element rendered to the right of the title (e.g. "See all"). */
  action?: ReactNode;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

export default function Section({ title, description, action, children, style, contentStyle }: SectionProps) {
  const theme = useTheme();
  return (
    <View style={[{ paddingVertical: 8 }, style]}>
      {title || action ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: 6,
          }}
        >
          {title ? (
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }}>{title}</Text>
          ) : (
            <View />
          )}
          {action ? <View>{action}</View> : null}
        </View>
      ) : null}
      {description ? (
        <Text
          style={{
            color: theme.textSecondary,
            fontSize: 12,
            paddingHorizontal: 16,
            paddingBottom: 6,
          }}
        >
          {description}
        </Text>
      ) : null}
      <View style={contentStyle}>{children}</View>
    </View>
  );
}
