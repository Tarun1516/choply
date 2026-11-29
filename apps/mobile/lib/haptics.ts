// Haptics (docs/11 §8): thin, failure-safe wrapper around expo-haptics.
// Haptics are not motion, so they fire even when Reduce Motion is on.
import * as Haptics from 'expo-haptics';

const swallow = () => undefined;

export const haptics = {
  success: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(swallow),
  warning: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(swallow),
  light: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(swallow),
  medium: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(swallow),
  selection: () => void Haptics.selectionAsync().catch(swallow),
  impact: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(swallow),
};
