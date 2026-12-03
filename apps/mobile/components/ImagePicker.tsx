// ImagePicker: a placeholder tile for a selected image. The actual image
// rendering is left to the caller (avoids a hard dep on a specific image lib).
// Tapping triggers the onPress callback.
import { Pressable } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

export interface ImagePickerProps {
  uri?: string | null;
  /** Optional glyph to overlay when no image is set. */
  icon?: IconName;
  width?: number;
  height?: number;
  onPress?: () => void;
  label?: string;
}

export default function ImagePicker({
  uri,
  icon = 'camera',
  width = 120,
  height = 120,
  onPress,
  label,
}: ImagePickerProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label ?? (uri ? t('pantry.retakePhoto') : t('pantry.takePhoto'))}
      style={{
        width,
        height,
        borderRadius: 10,
        backgroundColor: theme.surfaceMuted,
        borderWidth: 1,
        borderColor: theme.border,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
      }}
    >
      {uri ? (
        <AppText style={{ color: theme.text, ...typeScale.captionStrong, textAlign: 'center' }}>
          {label ?? t('pantry.retakePhoto')}
        </AppText>
      ) : (
        <>
          <Icon name={icon} size={28} color={theme.textSecondary} />
          <AppText style={{ color: theme.textSecondary, ...typeScale.overline,}}>
            {label ?? t('pantry.takePhoto')}
          </AppText>
        </>
      )}
    </Pressable>
  );
}
