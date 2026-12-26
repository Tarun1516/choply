// Where to forward a message to: every chat, group and channel the cook is in.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import BottomSheet from '@/components/community/BottomSheet';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { listChannels, listCommunities, listDirectConversations } from '@/lib/endpoints';
import { loadMyChannels } from '@/lib/communityChannels';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

export interface ForwardTarget { id: string; name: string; kind?: string }

/** One row per conversation, whichever list it came from. */
async function loadTargets(): Promise<ForwardTarget[]> {
  const [direct, standalone, communities] = await Promise.all([
    listDirectConversations().then((r) => r.data),
    listChannels(undefined, true).then((r) => r.data).catch(() => []),
    listCommunities().then((r) => r.data).catch(() => []),
  ]);
  const inCommunities = Object.values(await loadMyChannels(communities)).flat();
  const seen = new Map<string, ForwardTarget>();
  for (const c of [...direct, ...standalone, ...inCommunities]) {
    if (c.isMember === false || c.membersCanPost === false) continue;
    if (!seen.has(c.id)) seen.set(c.id, { id: c.id, name: c.name, kind: c.kind });
  }
  return [...seen.values()];
}

export default function ForwardSheet({ visible, onClose, onPick, busyId }: {
  visible: boolean;
  onClose: () => void;
  onPick: (target: ForwardTarget) => void;
  /** The destination being sent to right now. */
  busyId: string | null;
}) {
  const theme = useTheme();
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setTargets(null);
    setError(null);
    void loadTargets()
      .then((rows) => { if (alive) setTargets(rows); })
      .catch((e) => { if (alive) setError(errorMessage(e)); });
    return () => { alive = false; };
  }, [visible]);

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t('community.forwardTo')}>
      {error ? <AppText style={[typeScale.caption, { color: theme.error }]}>{error}</AppText> : null}
      {!targets && !error ? <ActivityIndicator color={theme.textSecondary} accessibilityLabel={t('common.loading')} /> : null}
      {targets && targets.length === 0 ? <Meta>{t('community.forwardNowhere')}</Meta> : null}
      <ScrollView style={styles.list}>
        {(targets ?? []).map((target) => (
          <MotionPressable
            key={target.id}
            onPress={() => { if (!busyId) onPick(target); }}
            accessibilityRole="button"
            accessibilityLabel={target.name}
            accessibilityState={{ busy: busyId === target.id }}
            style={styles.row}
          >
            <Icon name={target.kind === 'dm' ? 'message-circle' : target.kind === 'group' ? 'users' : 'hash'} size={18} color={theme.textSecondary} />
            <View style={styles.name}><AppText numberOfLines={1}>{target.name}</AppText></View>
            {busyId === target.id ? <ActivityIndicator color={theme.textSecondary} /> : <Icon name="forward" size={18} color={theme.textSecondary} />}
          </MotionPressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  list: { maxHeight: 360, flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 48 },
  name: { flex: 1 },
});
