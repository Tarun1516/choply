// ExpiringBadge: small status pill for items nearing or past their expiry.
// Uses theme.warning for "soon" and theme.error for "today/expired".
import { View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

export interface ExpiringBadgeProps {
  daysLeft: number;
  size?: 'sm' | 'md';
}

export default function ExpiringBadge({ daysLeft, size = 'md' }: ExpiringBadgeProps) {
  const theme = useTheme();
  const tone = daysLeft <= 1 ? theme.error : theme.warning;
  const label = daysLeft <= 0 ? 'EXPIRES TODAY' : daysLeft === 1 ? '1 DAY LEFT' : `${daysLeft} DAYS LEFT`;
  return (
    <View
      style={{
        paddingHorizontal: size === 'sm' ? 6 : 8,
        paddingVertical: size === 'sm' ? 2 : 3,
        borderRadius: 8,
        backgroundColor: tone,
        alignSelf: 'flex-start',
      }}
      accessibilityLabel={`Expiring in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}
    >
      <AppText
        style={{
          color: theme.onSecondary,
          fontSize: size === 'sm' ? 10 : 11,
          fontWeight: '700',
        }}
      >
        {label}
      </AppText>
    </View>
  );
}
