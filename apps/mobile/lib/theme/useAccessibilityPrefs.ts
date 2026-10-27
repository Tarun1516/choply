// Accessibility display preferences (design_changes.md §9).
//
// Reduce Motion, Reduce Transparency and High Text Contrast all change how the
// app should render. React Native exposes the current values as promises and as
// change events; this hook reads both and keeps the values live while mounted.
//
// iOS owns Reduce Transparency and Android owns High Text Contrast — querying
// or subscribing to the other platform's API is guarded so neither is called
// where it is meaningless.
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

export interface AccessibilityPreferences {
  /** Reduce Motion — iOS and Android. */
  reduceMotion: boolean;
  /** Reduce Transparency — iOS only. */
  reduceTransparency: boolean;
  /** High Text Contrast — Android only. */
  highTextContrast: boolean;
}

const DEFAULTS: AccessibilityPreferences = {
  reduceMotion: false,
  reduceTransparency: false,
  highTextContrast: false,
};

export function useAccessibilityPrefs(): AccessibilityPreferences {
  const [prefs, setPrefs] = useState<AccessibilityPreferences>(DEFAULTS);

  useEffect(() => {
    let active = true;

    const update = (key: keyof AccessibilityPreferences, value: boolean) => {
      if (active) setPrefs((prev) => ({ ...prev, [key]: value }));
    };

    const read = (
      key: keyof AccessibilityPreferences,
      query: (() => Promise<boolean>) | undefined,
    ) => {
      if (typeof query !== 'function') return;
      void query()
        .then((value) => update(key, value))
        .catch(() => undefined);
    };

    read('reduceMotion', AccessibilityInfo.isReduceMotionEnabled);
    if (Platform.OS === 'ios') {
      read('reduceTransparency', AccessibilityInfo.isReduceTransparencyEnabled);
    }
    if (Platform.OS === 'android') {
      read('highTextContrast', AccessibilityInfo.isHighTextContrastEnabled);
    }

    const subscriptions = [
      AccessibilityInfo.addEventListener('reduceMotionChanged', (value) =>
        update('reduceMotion', value),
      ),
    ];
    if (Platform.OS === 'ios') {
      subscriptions.push(
        AccessibilityInfo.addEventListener('reduceTransparencyChanged', (value) =>
          update('reduceTransparency', value),
        ),
      );
    }
    if (Platform.OS === 'android') {
      subscriptions.push(
        AccessibilityInfo.addEventListener('highTextContrastChanged', (value) =>
          update('highTextContrast', value),
        ),
      );
    }

    return () => {
      active = false;
      subscriptions.forEach((sub) => sub.remove());
    };
  }, []);

  return prefs;
}

/** Convenience for motion-sensitive surfaces (docs/11 §8). */
export function useReducedMotion(): boolean {
  return useAccessibilityPrefs().reduceMotion;
}
