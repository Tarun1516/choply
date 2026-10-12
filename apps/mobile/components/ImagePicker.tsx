// ImagePicker: a placeholder tile for a selected image. The actual image
// rendering is left to the caller (avoids a hard dep on a specific image lib).
// Tapping triggers the onPress callback.
import { Pressable, Text } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface ImagePickerProps {
  uri?: string | null;
  /** Optional emoji to overlay when no image is set. */
  emoji?: string;
  width?: number;
  height?: number;
  onPress?: () => void;
  label?: string;
}

export default function ImagePicker({
  uri,
  emoji = '🖼️',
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
        borderRadius: 12,
        backgroundColor: theme.surfaceMuted,
        borderWidth: 1,
        borderColor: theme.border,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
      }}
    >
      {uri ? (
        <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700', textAlign: 'center' }}>
          {label ?? t('pantry.retakePhoto')}
        </Text>
      ) : (
        <>
          <Text style={{ fontSize: 28 }}>{emoji}</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 11, fontWeight: '600' }}>
            {label ?? t('pantry.takePhoto')}
          </Text>
        </>
      )}
    </Pressable>
  );
}
