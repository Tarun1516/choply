// A setting that saves itself: flipping the toggle is the whole action, so there
// is no Save button. The switch moves at once and moves back if the save fails.
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Toggle from '@/components/Toggle';
import { Meta } from '@/components/ui';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';

/**
 * Values that save one change at a time. `server` is the last known truth;
 * `save` writes a patch. Saves run in order, so quick flips cannot overtake
 * each other on the way to the server.
 */
export function useAutoSave<T extends Record<string, boolean>>(
  server: T | null,
  save: (patch: Partial<T>) => Promise<unknown>,
  onError: (e: unknown) => void,
) {
  const [values, setValues] = useState<T | null>(server);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const key = JSON.stringify(server);

  useEffect(() => {
    // A refetch must not undo a flip that is still on its way.
    if (pending.current === 0) setValues(server);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- compared by value
  }, [key]);

  const change = useCallback((patch: Partial<T>) => {
    setValues((v) => (v ? { ...v, ...patch } : v));
    pending.current += 1;
    queue.current = queue.current
      .then(() => save(patch))
      .catch((e) => {
        // Put back only what this save was changing.
        setValues((v) => (v ? { ...v, ...Object.fromEntries(Object.entries(patch).map(([k, on]) => [k, !on])) } : v));
        onError(e);
      })
      .finally(() => { pending.current -= 1; });
  }, [save, onError]);

  return [values, change] as const;
}

export default function ToggleRow({ label, description, value, onValueChange }: {
  label: string; description?: string; value: boolean; onValueChange: (v: boolean) => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <View style={styles.text}>
        <AppText style={[typeScale.body, { color: theme.text }]}>{label}</AppText>
        {description ? <Meta>{description}</Meta> : null}
      </View>
      <Toggle value={value} onValueChange={onValueChange} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingVertical: spacing[2], paddingHorizontal: spacing[3],
    borderRadius: radius.control, borderWidth: 1, minHeight: 56,
  },
  text: { flex: 1, gap: 2 },
});
