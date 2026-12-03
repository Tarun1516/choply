// AvatarUpload: a circular avatar with a tap-to-pick-image affordance. The
// caller handles the actual picker flow (passed as onPress).
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export interface AvatarUploadProps {
  /** Initial or current avatar URL. */
  uri?: string | null;
  name?: string;
  size?: number;
  onPress?: () => void;
}

export default function AvatarUpload({ uri, name, size = 96, onPress }: AvatarUploadProps) {
  const theme = useTheme();
  const initials = name
    ? name
        .split(' ')
        .map((p) => p.slice(0, 1))
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : '+';
  return (
    <View style={{ alignItems: 'center', gap: 8 }} accessibilityLabel="Avatar">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={t('pantry.retakePhoto')}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: theme.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 2,
          borderColor: theme.border,
          overflow: 'hidden',
        }}
      >
        {uri ? (
          <AppText style={{ color: theme.primaryText, fontSize: size * 0.3, fontWeight: '600' }}>
            {/* Image would be rendered here; we fall back to initials if no loader */}
            {initials}
          </AppText>
        ) : (
          <AppText style={{ color: theme.primaryText, fontSize: size * 0.3, fontWeight: '600' }}>
            {initials}
          </AppText>
        )}
      </Pressable>
      <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button">
        <AppText style={{ color: theme.primaryText, ...typeScale.captionStrong,}}>
          {uri ? t('pantry.retakePhoto') : t('pantry.takePhoto')}
        </AppText>
      </Pressable>
    </View>
  );
}
