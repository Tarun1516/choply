// Notifications settings (FR-1.5).
//
// Three groups, in the order a person actually thinks about them: what may
// reach me (six switches), when it must stay quiet (a value pair, not a
// switch), and where it may go (this device only).
//
// This screen read as broken rather than plain. Each row borrowed whichever
// translation key sat nearby, so "Pantry expiring" carried the meal-reminder
// line, "Community" carried a bare "Activity", and the device-only row printed
// the *same sentence as both its title and its description*. The trailing
// "More" row said only "More" and opened an alert restating the page. Every row
// now has its own copy (notifications.desc*), and that row is gone.
//
// Chrome: the top bar owns the status-bar inset, so <Screen> must not add it
// again. It did — pushing every row down ~47pt, which is why this page looked
// misaligned next to the rest of Settings.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, TextInput } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale, fontFamily } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Skeleton from '@/components/Skeleton';
import Toggle from '@/components/Toggle';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

type ToggleKey = 'mealReminders' | 'pantryExpiring' | 'importDone' | 'workspaceActivity' | 'community' | 'partnerSummary';

const TOGGLE_KEYS: ToggleKey[] = ['mealReminders', 'pantryExpiring', 'importDone', 'workspaceActivity', 'community', 'partnerSummary'];

/** One label and one description per row, each its own key. */
const COPY: Record<ToggleKey, { label: Parameters<typeof t>[0]; desc: Parameters<typeof t>[0] }> = {
  mealReminders: { label: 'notifications.mealReminder', desc: 'notifications.descMealReminders' },
  pantryExpiring: { label: 'notifications.pantryExpiring', desc: 'notifications.descPantryExpiring' },
  importDone: { label: 'notifications.importDone', desc: 'notifications.descImportDone' },
  workspaceActivity: { label: 'notifications.workspaceActivity', desc: 'notifications.descWorkspaceActivity' },
  community: { label: 'notifications.community', desc: 'notifications.descCommunity' },
  partnerSummary: { label: 'notifications.partnerSummary', desc: 'notifications.descPartnerSummary' },
};

interface ServerPrefs {
  perType: Partial<Record<ToggleKey, boolean>>;
  quietFrom?: string;
  quietTo?: string;
  deviceOnly?: boolean;
}

/** Map the 6 UI toggles onto the 5 flat server keys (me.ts
 *  notificationPrefs). community/partnerSummary have no server counterpart
 *  and stay local-only inside perType. */
function toServerFlat(perType: Partial<Record<ToggleKey, boolean>>): Record<string, boolean> {
  return {
    ...(perType.mealReminders !== undefined ? { mealReminders: perType.mealReminders } : {}),
    ...(perType.importDone !== undefined ? { importUpdates: perType.importDone } : {}),
    ...(perType.workspaceActivity !== undefined ? { workspaceActivity: perType.workspaceActivity } : {}),
    ...(perType.pantryExpiring !== undefined ? { pantryAlerts: perType.pantryExpiring } : {}),
  };
}

/** Read back server flat keys first, falling back to the legacy perType blob. */
function fromServerFlat(stored: Record<string, unknown>, fallback: Partial<Record<ToggleKey, boolean>>): Partial<Record<ToggleKey, boolean>> {
  const out = { ...fallback };
  if (typeof stored.mealReminders === 'boolean') out.mealReminders = stored.mealReminders;
  if (typeof stored.importUpdates === 'boolean') out.importDone = stored.importUpdates;
  if (typeof stored.workspaceActivity === 'boolean') out.workspaceActivity = stored.workspaceActivity;
  if (typeof stored.pantryAlerts === 'boolean') out.pantryExpiring = stored.pantryAlerts;
  return out;
}

/** "22:00", "7:5", "7" → "22:00" / "07:05" / "07:00"; unparseable → null. */
function normaliseTime(input: string): string | null {
  const m = /^\s*(\d{1,2})\s*[:.]?\s*(\d{1,2})?\s*$/.exec(input);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

const DEFAULTS: ServerPrefs = {
  perType: {
    mealReminders: true,
    pantryExpiring: true,
    importDone: true,
    workspaceActivity: true,
    community: true,
    partnerSummary: true,
  },
};

export default function NotificationsSettingsScreen() {
  const theme = useTheme();
  const [prefs, setPrefs] = useState<ServerPrefs>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);
  /** 'saving' → 'saved' → null. One indicator for the whole plate: the switches
   *  save as you touch them, and a per-row spinner would only flicker. */
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'failed' | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (savedTimer.current) clearTimeout(savedTimer.current); }, []);

  useEffect(() => {
    void (async () => {
      try {
        const me = await api.get<{ settings?: { notificationPrefs?: ServerPrefs & Record<string, unknown> } | null }>('/me');
        const p = me.settings?.notificationPrefs;
        if (p) setPrefs({ ...DEFAULTS, ...p, perType: { ...DEFAULTS.perType, ...fromServerFlat(p, p.perType ?? {}) } });
      } catch {
        // Defaults plus local flips still behave correctly offline.
      }
      setLoaded(true);
    })();
  }, []);

  const persist = useCallback((body: Record<string, unknown>) => {
    setSaveState('saving');
    if (savedTimer.current) clearTimeout(savedTimer.current);
    void api
      .patch('/me/settings', { notificationPrefs: body })
      .then(() => {
        setSaveState('saved');
        savedTimer.current = setTimeout(() => setSaveState(null), 1800);
      })
      .catch(() => setSaveState('failed'));
  }, []);

  const flip = (key: ToggleKey) => {
    const next: ServerPrefs = { ...prefs, perType: { ...prefs.perType, [key]: !prefs.perType[key] } };
    setPrefs(next);
    persist({ ...toServerFlat(next.perType), perType: next.perType });
  };

  const setQuiet = (field: 'quietFrom' | 'quietTo', value: string) => {
    setPrefs((prev) => ({ ...prev, [field]: value }));
  };

  /** Committed only once the text reads as a time, so a half-typed "2" never
   *  reaches the server. */
  const commitQuiet = (field: 'quietFrom' | 'quietTo', value: string) => {
    const normalised = normaliseTime(value);
    if (!normalised || normalised === prefs[field]) return;
    const next = { ...prefs, [field]: normalised };
    setPrefs(next);
    persist({ quietFrom: next.quietFrom, quietTo: next.quietTo });
  };

  const setDeviceOnly = (value: boolean) => {
    setPrefs((prev) => ({ ...prev, deviceOnly: value }));
    persist({ deviceOnly: value });
  };

  const quietInvalid = useMemo(
    () => (prefs.quietFrom ? normaliseTime(prefs.quietFrom) === null : false)
      || (prefs.quietTo ? normaliseTime(prefs.quietTo) === null : false),
    [prefs.quietFrom, prefs.quietTo],
  );

  const quietSummary = useMemo(() => {
    const from = prefs.quietFrom ? normaliseTime(prefs.quietFrom) : null;
    const to = prefs.quietTo ? normaliseTime(prefs.quietTo) : null;
    return from && to ? `${from} → ${to}` : null;
  }, [prefs.quietFrom, prefs.quietTo]);

  if (!loaded) {
    return (
      <Screen topInset={false}>
        <UneatsTopBar />
        <Reveal>
          <AppText variant="display">{t('notifications.title')}</AppText>
        </Reveal>
        <View style={styles.skeleton} accessibilityRole="progressbar" accessibilityLabel={t('common.loadingContent')} accessibilityState={{ busy: true }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={styles.skeletonRow}>
              <View style={{ flex: 1, gap: spacing[2] }}>
                <Skeleton width="56%" height={14} />
                <Skeleton width="80%" height={11} />
              </View>
              <Skeleton width={52} height={32} radius={radius.pill} />
            </View>
          ))}
        </View>
      </Screen>
    );
  }

  return (
    <Screen topInset={false}>
      <UneatsTopBar />

      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <AppText variant="display">{t('notifications.title')}</AppText>
            {saveState ? (
              <View
                style={[
                  styles.savedChip,
                  {
                    backgroundColor: saveState === 'failed' ? theme.surfaceMuted : theme.secondarySoft,
                    borderColor: saveState === 'failed' ? theme.error : theme.border,
                  },
                ]}
                accessibilityLiveRegion="polite"
              >
                <Icon
                  name={saveState === 'failed' ? 'octagon-alert' : 'circle-check'}
                  size={14}
                  color={saveState === 'failed' ? theme.error : theme.secondaryText}
                />
                <AppText style={[typeScale.caption, { color: saveState === 'failed' ? theme.error : theme.secondaryText }]}>
                  {saveState === 'failed'
                    ? t('notifications.saveFailed')
                    : saveState === 'saving'
                      ? t('common.saving')
                      : t('notifications.saved')}
                </AppText>
              </View>
            ) : null}
          </View>
          <Meta>{t('notifications.subtitle')}</Meta>
        </View>
      </Reveal>

      <Reveal index={1}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.notifications')} />
          <Card padded={false}>
            {TOGGLE_KEYS.map((key, i) => (
              <View
                key={key}
                style={[
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                ]}
              >
                <View style={styles.rowCopy}>
                  <AppText style={[typeScale.body, { color: theme.text }]}>{t(COPY[key].label)}</AppText>
                  <Meta>{t(COPY[key].desc)}</Meta>
                </View>
                <Toggle
                  value={Boolean(prefs.perType[key])}
                  onValueChange={() => flip(key)}
                  accessibilityLabel={t(COPY[key].label)}
                />
              </View>
            ))}
          </Card>
        </View>
      </Reveal>

      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('notifications.quietHours')} />
          <Card level={1} style={styles.quiet}>
            <View style={styles.quietHeader}>
              <Icon name="volume-x" size={18} color={theme.textSecondary} />
              <AppText style={[typeScale.captionStrong, { color: theme.text, flex: 1 }]}>
                {quietSummary ? `${t('notifications.quietHours')}, ${quietSummary}` : t('notifications.quietHours')}
              </AppText>
            </View>
            <View style={styles.quietRow}>
              <View style={styles.fieldCol}>
                <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('notifications.quietFrom')}</AppText>
                <TextInput
                  value={prefs.quietFrom ?? ''}
                  onChangeText={(v) => setQuiet('quietFrom', v)}
                  onEndEditing={() => commitQuiet('quietFrom', prefs.quietFrom ?? '')}
                  placeholder="22:00"
                  placeholderTextColor={theme.textSecondary}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                  accessibilityLabel={`${t('notifications.quietFrom')} — ${t('notifications.quietHours')}`}
                  style={[{ fontFamily: fontFamily.system }, [styles.timeField, { borderColor: quietInvalid ? theme.error : theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]]}
                />
              </View>
              <View style={styles.fieldCol}>
                <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('notifications.quietTo')}</AppText>
                <TextInput
                  value={prefs.quietTo ?? ''}
                  onChangeText={(v) => setQuiet('quietTo', v)}
                  onEndEditing={() => commitQuiet('quietTo', prefs.quietTo ?? '')}
                  placeholder="07:00"
                  placeholderTextColor={theme.textSecondary}
                  keyboardType="numbers-and-punctuation"
                  maxLength={5}
                  accessibilityLabel={`${t('notifications.quietTo')} — ${t('notifications.quietHours')}`}
                  style={[{ fontFamily: fontFamily.system }, [styles.timeField, { borderColor: quietInvalid ? theme.error : theme.border, backgroundColor: theme.surfaceMuted, color: theme.text }]]}
                />
              </View>
            </View>
            {quietInvalid ? (
              <AppText style={[typeScale.caption, { color: theme.error }]}>{t('notifications.quietInvalid')}</AppText>
            ) : (
              <Meta>{t('notifications.descQuietHours')}</Meta>
            )}
          </Card>
        </View>
      </Reveal>

      <Reveal index={3}>
        <Card level={1}>
          <View style={styles.rowFlat}>
            <View style={styles.rowCopy}>
              <AppText style={[typeScale.body, { color: theme.text }]}>{t('settings.notifPersistedLocally')}</AppText>
              <Meta>{t('notifications.descDeviceOnly')}</Meta>
            </View>
            <Toggle
              value={Boolean(prefs.deviceOnly)}
              onValueChange={setDeviceOnly}
              accessibilityLabel={t('settings.notifPersistedLocally')}
            />
          </View>
        </Card>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  savedChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[2], paddingVertical: 4,
    borderRadius: radius.pill, borderWidth: 1,
  },
  section: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 68, paddingHorizontal: spacing[4], paddingVertical: spacing[3],
  },
  rowFlat: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 68 },
  rowCopy: { flex: 1, gap: 2 },
  quiet: { gap: spacing[3] },
  quietHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  quietRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[3] },
  fieldCol: { flex: 1, gap: spacing[1] },
  timeField: {
    minHeight: 48, borderWidth: 1, borderRadius: radius.control,
    paddingHorizontal: spacing[3], ...typeScale.body,
  },
  skeleton: { gap: spacing[5] },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
});
