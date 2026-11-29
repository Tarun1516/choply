// Section: titled wrapper that stacks a header above arbitrary children. Used
// for grouping forms, settings, and feed clusters.
import { type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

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
            paddingBottom: 8,
          }}
        >
          {title ? (
            <AppText style={{ color: theme.text, ...typeScale.titleMedium,}}>{title}</AppText>
          ) : (
            <View />
          )}
          {action ? <View>{action}</View> : null}
        </View>
      ) : null}
      {description ? (
        <AppText
          style={{
            color: theme.textSecondary,
            ...typeScale.caption,paddingHorizontal: 16,
            paddingBottom: 8,
          }}
        >
          {description}
        </AppText>
      ) : null}
      <View style={contentStyle}>{children}</View>
    </View>
  );
}
