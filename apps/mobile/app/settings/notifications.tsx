// Notifications settings (FR-1.5). Per-type toggles (meal reminders, pantry
// expiring, import done, workspace activity, community, partner summary),
// quiet hours, and the device-only sync note per spec.
import { useEffect, useState } from 'react';
import { View, Switch, ScrollView, Alert, Pressable, TextInput } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

type ToggleKey = 'mealReminders' | 'pantryExpiring' | 'importDone' | 'workspaceActivity' | 'community' | 'partnerSummary';

const TOGGLE_KEYS: ToggleKey[] = ['mealReminders', 'pantryExpiring', 'importDone', 'workspaceActivity', 'community', 'partnerSummary'];

/** Row copy reuses the closest existing keys (notifications.* for labels,
 *  settings.notif*Desc for descriptions). */
function toggleLabel(key: ToggleKey): string {
  switch (key) {
    case 'mealReminders': return t('notifications.mealReminder');
    case 'pantryExpiring': return t('notifications.pantryExpiring');
    case 'importDone': return t('notifications.importDone');
    case 'workspaceActivity': return t('notifications.workspaceActivity');
    case 'community': return t('notifications.community');
    case 'partnerSummary': return t('notifications.partnerSummary');
  }
}

function toggleDesc(key: ToggleKey): string {
  switch (key) {
    case 'mealReminders': return t('settings.notifRemindersDesc');
    case 'pantryExpiring': return t('settings.notifRemindersDesc');
    case 'importDone': return t('settings.notifImportUpdatesDesc');
    case 'workspaceActivity': return t('settings.notifWorkspaceActivityDesc');
    case 'community': return t('inbox.activity');
    case 'partnerSummary': return t('memory.rememberSummariesLabel');
  }
}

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

  useEffect(() => {
    void (async () => {
      try {
        const me = await api.get<{ settings?: { notificationPrefs?: ServerPrefs & Record<string, unknown> } | null }>('/me');
        const p = me.settings?.notificationPrefs;
        if (p) setPrefs({ ...DEFAULTS, ...p, perType: { ...DEFAULTS.perType, ...fromServerFlat(p, p.perType ?? {}) } });
      } catch {
        // defaults + local flip still work offline
      }
      setLoaded(true);
    })();
  }, []);

  const flip = (key: ToggleKey) => {
    const next: ServerPrefs = {
      ...prefs,
      perType: { ...prefs.perType, [key]: !prefs.perType[key] },
    };
    setPrefs(next);
    void api
      .patch('/me/settings', { notificationPrefs: { ...toServerFlat(next.perType), perType: next.perType } })
      .catch(() => Alert.alert(t('settings.notifNotPersistedTitle'), t('settings.notifNotPersistedBody')));
  };

  const setQuiet = (field: 'quietFrom' | 'quietTo', value: string) => {
    const next = { ...prefs, [field]: value };
    setPrefs(next);
    void api
      .patch('/me/settings', { notificationPrefs: { quietFrom: next.quietFrom, quietTo: next.quietTo } })
      .catch(() => undefined);
  };

  const setDeviceOnly = (value: boolean) => {
    const next = { ...prefs, deviceOnly: value };
    setPrefs(next);
    void api
      .patch('/me/settings', { notificationPrefs: { deviceOnly: value } })
      .catch(() => undefined);
  };

  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg }}>
        <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText>
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('settings.notificationsTitle')}</AppText>

      <View style={{ gap: 4 }}>
        {TOGGLE_KEYS.map((key) => (
          <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: theme.border }}>
            <View style={{ flex: 1 }}>
              <AppText style={{ fontWeight: '600', color: theme.text }}>{toggleLabel(key)}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{toggleDesc(key)}</AppText>
            </View>
            <Switch
              value={Boolean(prefs.perType[key])}
              onValueChange={() => flip(key)}
              trackColor={{ true: theme.ai }}
              accessibilityLabel={toggleLabel(key)}
            />
          </View>
        ))}
      </View>

      <View style={{ padding: 16, borderRadius: 16, gap: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('notifications.quietHours')}</AppText>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <AppText style={{ color: theme.textSecondary, width: 60 }}>{t('notifications.quietFrom')}</AppText>
          <TextInput
            value={prefs.quietFrom ?? ''}
            onChangeText={(v) => setQuiet('quietFrom', v)}
            placeholder="22:00"
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel={t('notifications.quietHours')}
            style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 10, padding: 12, color: theme.text, backgroundColor: theme.surfaceMuted }}
          />
          <AppText style={{ color: theme.textSecondary, width: 30 }}>{t('notifications.quietTo')}</AppText>
          <TextInput
            value={prefs.quietTo ?? ''}
            onChangeText={(v) => setQuiet('quietTo', v)}
            placeholder="07:00"
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel={t('notifications.quietHours')}
            style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 10, padding: 12, color: theme.text, backgroundColor: theme.surfaceMuted }}
          />
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ color: theme.text, fontWeight: '600' }}>{t('settings.notifPersistedLocally')}</AppText>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('settings.notifPersistedLocally')}</AppText>
        </View>
        <Switch value={Boolean(prefs.deviceOnly)} onValueChange={setDeviceOnly} trackColor={{ true: theme.ai }} accessibilityLabel={t('settings.notifPersistedLocally')} />
      </View>

      <Pressable
        onPress={() => Alert.alert(t('common.ok'), t('settings.notifSyncNote'))}
        accessibilityRole="button"
        accessibilityLabel={t('common.more')}
        style={{ alignSelf: 'flex-start', paddingVertical: 4 }}
      >
        <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('common.more')}</AppText>
      </Pressable>
    </ScrollView>
  );
}
