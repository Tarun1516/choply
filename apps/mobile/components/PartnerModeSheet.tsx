// PartnerModeSheet — the one-time capture-mode picker (changes.md §5).
//
// Shown exactly once per account, before the first Cooking Partner session.
// Afterwards the in-session toggle is the only way to change the mode.
//
// Copy is deliberate:
//  - the three names are fixed strings ("Watch closely" / "Balanced" /
//    "Save minutes") — they describe the COOKING experience, not the tech;
//  - each option shows REAL minutes available from the caller's quota, so the
//    trade-off is legible without a percentage or a technical burn rate;
//  - "You can change this any time while cooking" matters more than the choice
//    itself: a cook at the stove cannot be made to feel locked in;
//  - no FPS, tokens, LLM or "mode" anywhere in the copy.
//
// Dismissing without choosing defaults to `phase_auto`, never `continuous`.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, Modal, ActivityIndicator } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { fetchMinutesBalance } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import type { FrameModePref } from '@/lib/partnerMode';
import AppText from '@/components/AppText';
import SheetClose from '@/components/SheetClose';

const OPTIONS: Array<{ id: FrameModePref; titleKey: 'partner.modeWatch' | 'partner.modeBalanced' | 'partner.modeSave'; descKey: 'partner.modeWatchDesc' | 'partner.modeBalancedDesc' | 'partner.modeSaveDesc'; burn: number }> = [
  { id: 'continuous', titleKey: 'partner.modeWatch', descKey: 'partner.modeWatchDesc', burn: 1.6 },
  { id: 'phase_auto', titleKey: 'partner.modeBalanced', descKey: 'partner.modeBalancedDesc', burn: 1.0 },
  { id: 'ondemand', titleKey: 'partner.modeSave', descKey: 'partner.modeSaveDesc', burn: 0.7 },
];

interface Props {
  visible: boolean;
  /** Called with the chosen mode. A dismissal (no pick) yields 'phase_auto'. */
  onChoose: (mode: FrameModePref) => void;
}

export default function PartnerModeSheet({ visible, onChoose }: Props) {
  const theme = useTheme();
  const [projections, setProjections] = useState<Record<string, number | null> | null>(null);

  // Real minutes per option come from the server so the numbers cannot drift
  // from the caller's actual quota (plan + add-ons already consumed).
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void fetchMinutesBalance()
      .then((b) => {
        if (!cancelled) setProjections(b.projections ?? {});
      })
      .catch(() => {
        // Offline: fall back to the burn-rate ratio against a blank quota so
        // the sheet still renders; the ratio is the honest relative claim.
        if (!cancelled) setProjections(null);
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const minutesFor = useCallback(
    (mode: FrameModePref): string => {
      const p = projections?.[mode];
      if (typeof p === 'number' && p >= 0) return `~${Math.floor(p)} min`;
      if (p === -1) return t('partner.modeUnlimited');
      return '';
    },
    [projections],
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => onChoose('phase_auto')}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }}>
        <View
          style={{
            backgroundColor: theme.surface,
            padding: 20,
            paddingBottom: 32,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            gap: 12,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppText style={{ color: theme.text, ...typeScale.title, flex: 1 }}>{t('partner.modeSheetTitle')}</AppText>
            <SheetClose onClose={() => onChoose('phase_auto')} />
          </View>
          <AppText style={{ color: theme.textSecondary }}>{t('partner.modeSheetBody')}</AppText>

          {OPTIONS.map((opt) => (
            <Pressable
              key={opt.id}
              onPress={() => onChoose(opt.id)}
              accessibilityRole="button"
              accessibilityLabel={`${t(opt.titleKey)}. ${minutesFor(opt.id)}`}
              style={{
                padding: 16,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.surface,
                gap: 4,
              }}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <AppText style={{ color: theme.text, ...typeScale.titleMedium,}}>{t(opt.titleKey)}</AppText>
                <AppText
                  style={{
                    color: opt.id === 'continuous' ? theme.secondaryText : opt.id === 'phase_auto' ? theme.primaryText : theme.ai,
                    fontWeight: '600',
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {minutesFor(opt.id)}
                </AppText>
              </View>
              <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>{t(opt.descKey)}</AppText>
            </Pressable>
          ))}

          {/* The reassurance matters more than the choice: cooking cannot be
              paused to revisit a setting. */}
          <AppText style={{ color: theme.textSecondary, ...typeScale.body,textAlign: 'center', marginTop: 4 }}>
            {t('partner.modeChangeAnytime')}
          </AppText>

          <Pressable
            onPress={() => onChoose('phase_auto')}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
            style={{ padding: 12, alignItems: 'center' }}
          >
            <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('common.close')}</AppText>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

/** Kept for the loading state callers may want to render. */
export function ModeSheetLoading() {
  const theme = useTheme();
  return <ActivityIndicator color={theme.primary} />;
}
