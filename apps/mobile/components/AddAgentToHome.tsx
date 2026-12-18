// "Add to home" prompt for an agent.
//
// Asks the one question the feature needs answered before doing anything:
// Home PAGE (a shortcut row inside the app's Home tab) or Home SCREEN (the
// phone's launcher)? It never assumes: each choice is a separate, labelled
// plate, and the outcome is reported back in words instead of a silent no-op.
//
// A `Modal` rather than `Alert.alert`: React Native Web's Alert is a stub, so
// an Alert-based prompt was invisible in the browser build and the pin did
// nothing at all there.
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';
import { addAgentToHomeScreen } from '@/lib/homeAgents';
import { pinAgent, unpinAgent, type PinnedAgent } from '@/lib/homeAgentPins';
import AppText from './AppText';
import Button from './Button';
import SheetClose from './SheetClose';

export type HomeTarget = 'home_page' | 'home_screen';

export interface HomeAgentRequest {
  type: string;
  name: string;
  pinned: PinnedAgent | null;
}

/** Controlled prompt: mount it with the agent to ask about (`request`), and
 *  read the updated pin list back from `onDone`. */
export default function AddAgentToHomeSheet({
  request,
  onDone,
  onClose,
}: {
  request: HomeAgentRequest | null;
  onDone: (pins: PinnedAgent[] | null) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [outcome, setOutcome] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const finish = (pins: PinnedAgent[] | null) => {
    setOutcome(null);
    onDone(pins);
  };

  const pin = async (target: HomeTarget) => {
    if (!request || busy) return;
    setBusy(true);
    try {
      if (target === 'home_page') {
        finish(await pinAgent({ type: request.type, name: request.name }, 'home_page'));
        return;
      }
      const result = await addAgentToHomeScreen({ type: request.type, name: request.name });
      const message = {
        installed: t('homeAgents.alreadyInstalled'),
        prompted: t('homeAgents.installPrompted'),
        instructions: t('homeAgents.installInstructions'),
        shortcut: t('homeAgents.shortcutSaved'),
        shared: t('homeAgents.linkShared'),
      }[result];
      // Keep the agent at the top of Home too, so the two destinations agree.
      await pinAgent({ type: request.type, name: request.name }, 'home_screen');
      setOutcome(message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!request || busy) return;
    setBusy(true);
    try { finish(await unpinAgent(request.type)); } finally { setBusy(false); }
  };

  return (
    <Modal visible={request !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
        <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={(e) => e.stopPropagation()}>
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <View style={styles.head}>
            <View style={{ flex: 1, gap: spacing[1] }}>
              <AppText variant="title">
                {request?.pinned ? t('homeAgents.pinnedTitle', { name: request.name }) : t('homeAgents.addTitle', { name: request?.name ?? '' })}
              </AppText>
              <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
                {request?.pinned ? t('homeAgents.pinnedBody') : t('homeAgents.addBody')}
              </AppText>
            </View>
            <SheetClose onClose={onClose} />
          </View>

          {outcome ? (
            <View style={[styles.outcome, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
              <AppText style={[typeScale.caption, { color: theme.text }]}>{outcome}</AppText>
            </View>
          ) : null}

          <View style={{ gap: spacing[2] }}>
            <Button label={t('homeAgents.homePage')} variant="support" onPress={() => void pin('home_page')} disabled={busy} />
            <Button label={t('homeAgents.homeScreen')} variant="outline" onPress={() => void pin('home_screen')} disabled={busy} />
            {request?.pinned ? (
              <Button label={t('homeAgents.removeFromHome')} variant="danger" onPress={() => void remove()} disabled={busy} />
            ) : null}
          </View>

          {outcome ? (
            <Button label={t('common.close')} variant="quiet" onPress={onClose} />
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, borderBottomWidth: 0,
    padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3],
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  outcome: { padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
});
