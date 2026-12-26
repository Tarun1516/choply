// Inline preview of an encrypted attachment. Nothing is decrypted until the
// cook asks for it, so a long feed does not download every file. Images render
// inline once decrypted; video opens in an inline player; anything else is a
// chip that saves or shares the decrypted file.
import React from 'react';
import { Image, Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { saveAttachment, type OpenedAttachment } from '@/lib/attachments';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export default function AttachmentPreview({ attachment, resolved, onOpen, onLongPress }: {
  /** The message's long-press menu, which a file or picture must not swallow. */
  onLongPress?: (e: GestureResponderEvent) => void;
  attachment: { id: string; byteSize: number };
  resolved?: OpenedAttachment;
  onOpen: () => void;
}) {
  const theme = useTheme();
  const isVideo = Boolean(resolved?.mime.startsWith('video/'));
  // expo-video needs a player even for an empty source; it is created once the
  // decrypted URL exists, so a locked attachment costs nothing.
  const player = useVideoPlayer(resolved && isVideo ? resolved.url : null, (p) => { p.loop = false; });
  if (resolved?.mime.startsWith('image/')) {
    return (
      <Pressable onLongPress={onLongPress} delayLongPress={350}>
        <Image source={{ uri: resolved.url }} style={styles.image} resizeMode="cover" accessibilityLabel={resolved.name} />
      </Pressable>
    );
  }
  if (resolved && isVideo) {
    return (
      <View style={styles.video}>
        <VideoView player={player} nativeControls contentFit="contain" style={styles.videoView} />
      </View>
    );
  }
  return (
    <MotionPressable
      onPress={() => {
        haptics.selection();
        if (resolved) void saveAttachment(resolved).catch(() => undefined);
        else onOpen();
      }}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={resolved?.name ?? t('community.attachment')}
      style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
    >
      <Icon name="download" size={18} color={theme.text} />
      <View style={{ flex: 1 }}>
        <AppText variant="captionStrong" numberOfLines={1}>{resolved?.name ?? t('community.attachment')}</AppText>
        <Meta tabular>{`${Math.max(1, Math.round(attachment.byteSize / 1024))} KB`}</Meta>
      </View>
      <AppText style={[typeScale.captionStrong, { color: theme.primaryText }]}>{resolved ? t('community.open') : t('community.decrypt')}</AppText>
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  image: { width: '100%', height: 180, borderRadius: radius.control },
  video: { borderRadius: radius.control, overflow: 'hidden' },
  videoView: { width: '100%', height: 200 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[2], borderRadius: radius.control, borderWidth: 1,
  },
});
