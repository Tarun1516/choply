// The short silent loop of the real app shown before the questions. It plays by
// itself; with reduced motion it waits for the cook to start it.
import { useEffect } from 'react';
import { View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useReducedMotion } from 'react-native-reanimated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius } from '@/lib/theme/tokens';

const DEMO = require('../../assets/video/choply-demo.mp4');

export default function DemoVideo({ height, label }: { height: number; label: string }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const player = useVideoPlayer(DEMO, (p) => {
    p.loop = true;
    p.muted = true;
  });
  // Started once the view is mounted: on web a play() made before there is a
  // video element is dropped.
  useEffect(() => {
    if (!reduced) player.play();
  }, [player, reduced]);

  return (
    <View
      accessible={!reduced}
      accessibilityLabel={label}
      style={{ height, aspectRatio: 9 / 16, alignSelf: 'center', borderRadius: radius.card, overflow: 'hidden', borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
    >
      <VideoView player={player} style={{ width: '100%', height: '100%' }} contentFit="cover" nativeControls={reduced} />
    </View>
  );
}
