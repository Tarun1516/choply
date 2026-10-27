// SessionCostHud — in-session quota/cost visibility (changes.md §6).
//
// The `/effort`-style surface: minutes used / remaining, the live burn rate
// for the CURRENT mode, and the phase when phase_auto is routing. Numbers come
// from the server (quota units, not wall-clock), so what the cook sees is what
// billing charges.
//
// Warning state is amber at 20% remaining — cooking can't be paused to deal
// with a paywall, so the warning arrives while there is still a real chance to
// change behaviour (e.g. switching to "Save minutes").
//
// Burn rate never renders 0 or negative: `quotaBurn` is clamped to a floor of
// 0.1 before display.
import { View } from 'react-native';
import { typeScale } from '@choply/config';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import type { FrameMode, PartnerPhase } from '@/lib/endpoints';
import AppText from '@/components/AppText';

const MODE_LABEL: Record<FrameMode, 'partner.modeWatch' | 'partner.modeBalanced' | 'partner.modeSave'> = {
  continuous: 'partner.modeWatch',
  phase_auto: 'partner.modeBalanced',
  ondemand: 'partner.modeSave',
};

const PHASE_LABEL: Record<PartnerPhase, 'partner.phaseWatch' | 'partner.phaseWaiting' | 'partner.phaseTalking'> = {
  active: 'partner.phaseWatch',
  waiting: 'partner.phaseWaiting',
  qa: 'partner.phaseTalking',
};

interface Props {
  frameMode: FrameMode;
  /** Quota units remaining (-1 = unlimited*). */
  minutesRemaining: number | null;
  /** Quota units used this session (or this period — caller's choice). */
  minutesUsed: number;
  /** Quota burn rate for the current mode (1.6 / 1.0 / 0.7). */
  burnRate: number;
  /** Real minutes the remaining balance buys in this mode. */
  estimatedRealMinutesRemaining: number | null;
  /** Current phase when phase_auto is routing. */
  phase?: PartnerPhase | null;
}

export default function SessionCostHud({
  frameMode,
  minutesRemaining,
  minutesUsed,
  burnRate,
  estimatedRealMinutesRemaining,
  phase,
}: Props) {
  const theme = useTheme();

  const unlimited = minutesRemaining === null || minutesRemaining < 0;
  // Clamp so a bad value can never render "0×" or "−1×" at the stove.
  const safeBurn = Number.isFinite(burnRate) && burnRate > 0 ? burnRate : 1;
  const remainingPct = !unlimited && minutesRemaining !== null && minutesUsed + minutesRemaining > 0
    ? (minutesRemaining / (minutesUsed + minutesRemaining)) * 100
    : 100;
  const warn = !unlimited && remainingPct <= 20;

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${t(MODE_LABEL[frameMode])}, ${unlimited ? t('partner.unlimitedPartnerTime') : `${Math.floor(minutesRemaining ?? 0)} ${t('partner.hudMinLeft')}`}`}
      style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: warn ? theme.warning : theme.border,
        backgroundColor: warn ? theme.surfaceMuted : theme.surface,
        padding: 12,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <AppText style={{ color: theme.text, ...typeScale.bodyStrong }}>{t(MODE_LABEL[frameMode])}</AppText>
        <AppText
          style={{
            color: warn ? theme.warningText : theme.textSecondary,
            ...typeScale.bodyStrong,fontVariant: ['tabular-nums'],
          }}
        >
          {unlimited ? t('partner.unlimitedPartnerTime') : t('partner.hudMinLeft', { n: Math.max(0, Math.floor(minutesRemaining ?? 0)) })}
        </AppText>
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        {/* "~1.6× quota" — the effort metaphor. Never 0, never negative. */}
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption,fontVariant: ['tabular-nums'] }}>
          {t('partner.hudBurn', { x: safeBurn.toFixed(1) })}
        </AppText>
        {unlimited || estimatedRealMinutesRemaining === null || estimatedRealMinutesRemaining < 0 ? null : (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption,fontVariant: ['tabular-nums'] }}>
            {t('partner.hudAboutLeft', { n: Math.floor(estimatedRealMinutesRemaining) })}
          </AppText>
        )}
      </View>

      {phase && frameMode === 'phase_auto' ? (
        <AppText style={{ color: theme.ai, ...typeScale.captionStrong,}}>{t(PHASE_LABEL[phase])}</AppText>
      ) : null}

      {warn && !unlimited ? (
        <AppText style={{ color: theme.warningText, ...typeScale.captionStrong,}}>{t('partner.hudLow')}</AppText>
      ) : null}
    </View>
  );
}
