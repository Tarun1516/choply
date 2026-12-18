// Channel huddle (Phase 7) — the call surface for a community event.
//
// The token is minted by the API for a member (or subscriber) of the channel;
// this screen only joins it. The room client is the app's LiveKit wrapper
// (lib/livekit), which degrades honestly in Expo Go / web: the screen then
// says "degraded" instead of pretending there is audio.
//
// Presentation: the room name is the one display line, the call controls are
// icon plates whose STATE is a filled plate plus a word, never colour alone.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import { Meta, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import type { RoomHandle } from '@/lib/livekit';

export default function CallScreen() {
  const { url, token, title } = useLocalSearchParams<{ url: string; token: string; title?: string }>();
  const theme = useTheme();
  const handle = useRef<RoomHandle | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const [state, setState] = useState<'joining' | 'live' | 'degraded' | 'left' | 'failed'>('joining');
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(false);
  // Who else is in the room: ids only, never their media.
  const [peers, setPeers] = useState<Array<{ identity: string; speaking?: boolean }>>([]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!url || !token) { setState('failed'); return; }
      try {
        const { joinRoom } = await import('@/lib/livekit');
        const room = await joinRoom({ url, token });
        if (!alive) { await room.disconnect(); return; }
        handle.current = room;
        const mic = (await room.enableMic?.()) ?? false;
        setMicOn(mic);
        setPeers(room.participants?.() ?? []);
        unsubscribe.current = room.onParticipantsChanged?.(setPeers) ?? null;
        setState(room.isLive ? 'live' : 'degraded');
      } catch {
        if (alive) setState('failed');
      }
    })();
    return () => {
      alive = false;
      unsubscribe.current?.();
      unsubscribe.current = null;
      void handle.current?.disconnect().catch(() => undefined);
      handle.current = null;
    };
  }, [url, token]);

  const toggleMic = useCallback(async () => {
    haptics.selection();
    const next = await handle.current?.setMicEnabled?.(!micOn);
    setMicOn(Boolean(next));
  }, [micOn]);

  const toggleCamera = useCallback(async () => {
    haptics.selection();
    const next = !cameraOn;
    await handle.current?.setCameraEnabled?.(next);
    setCameraOn(next);
  }, [cameraOn]);

  const leave = useCallback(async () => {
    await handle.current?.disconnect().catch(() => undefined);
    handle.current = null;
    setState('left');
    router.back();
  }, []);

  const CONTROL = (on: boolean) => ({
    borderColor: on ? theme.ink : theme.border,
    backgroundColor: on ? theme.ink : 'transparent',
    fg: on ? theme.onInverseSurface : theme.text,
  });

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <View style={styles.body}>
        <Reveal>
          <View style={styles.header}>
            <View style={[styles.headerGlyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name="mic" size={20} color={theme.text} />
            </View>
            <View style={{ flex: 1, gap: spacing[1] }}>
              <AppText variant="title" numberOfLines={2}>{title ?? t('community.huddle')}</AppText>
              <StatusPill
                icon={state === 'live' ? 'mic' : state === 'joining' ? 'hourglass' : 'info'}
                label={t(`community.call${state[0]!.toUpperCase()}${state.slice(1)}` as 'community.callLive')}
                tone={state === 'live' ? 'ok' : state === 'failed' ? 'bad' : 'warn'}
              />
            </View>
          </View>
        </Reveal>

        <Card level={2} style={styles.stage}>
          <Icon name="mic" size={32} color={theme.textSecondary} />
          {/* The room's roster: who else is here, as initials, never media. */}
          {peers.length > 0 ? (
            <View style={styles.roster}>
              {peers.map((p) => (
                <View key={p.identity} style={[styles.peer, { backgroundColor: p.speaking ? theme.ink : theme.surfaceMuted, borderColor: theme.border }]}>
                  <AppText style={[typeScale.captionStrong, { color: p.speaking ? theme.onInverseSurface : theme.text }]}>
                    {p.identity.slice(0, 2).toUpperCase()}
                  </AppText>
                </View>
              ))}
            </View>
          ) : null}
          {peers.length > 0 ? <Meta>{t('community.inRoom', { count: peers.length })}</Meta> : null}
          <Meta>
            {state === 'live'
              ? t('community.callConnected')
              : state === 'degraded'
                ? t('community.callDegraded')
                : state === 'joining'
                  ? t('community.callJoining')
                  : state === 'left'
                    ? t('community.callLeft')
                    : t('community.callFailed')}
          </Meta>
        </Card>

        {/* Controls: two toggle plates and one leave plate. */}
        <View style={styles.controls}>
          <MotionPressable
            onPress={() => void toggleMic()}
            accessibilityRole="switch"
            accessibilityState={{ checked: micOn }}
            accessibilityLabel={t('community.mic')}
            style={[styles.control, CONTROL(micOn)]}
          >
            <Icon name={micOn ? 'mic' : 'mic-off'} size={20} color={CONTROL(micOn).fg} />
            <AppText style={[typeScale.captionStrong, { color: CONTROL(micOn).fg }]}>{micOn ? t('community.micOn') : t('community.micOff')}</AppText>
          </MotionPressable>
          <MotionPressable
            onPress={() => void toggleCamera()}
            accessibilityRole="switch"
            accessibilityState={{ checked: cameraOn }}
            accessibilityLabel={t('community.camera')}
            style={[styles.control, CONTROL(cameraOn)]}
          >
            <Icon name="video" size={20} color={CONTROL(cameraOn).fg} />
            <AppText style={[typeScale.captionStrong, { color: CONTROL(cameraOn).fg }]}>{cameraOn ? t('community.cameraOn') : t('community.cameraOff')}</AppText>
          </MotionPressable>
        </View>
        <Button label={t('community.leaveCall')} variant="outline" onPress={() => void leave()} style={styles.stretch} accessibilityLabel={t('community.leaveCall')} />
        {state === 'failed' ? <Meta>{t('community.callFailedBody')}</Meta> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1, paddingHorizontal: spacing[5], paddingTop: spacing[3], gap: spacing[5] },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  headerGlyph: { width: 36, height: 36, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  stage: { minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: spacing[3] },
  controls: { flexDirection: 'row', gap: spacing[3] },
  roster: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], justifyContent: 'center' },
  peer: { minWidth: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[2] },
  control: { flex: 1, borderWidth: 1, minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: spacing[1] },
  stretch: { alignSelf: 'stretch' },
});
