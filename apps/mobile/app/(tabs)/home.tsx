// Home tab: resume/cook CTA, ask-Choply bar, pantry alerts, planned meals.
// FR-3.10: an interrupted live session surfaces a "Resume session?" banner.
// Strings ride the i18n runtime (F9) with English fallbacks inline.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { listPantry, listCalendar, fetchPartnerSession, listInbox } from '@/lib/endpoints';
import { getActiveSessionId, clearActiveSession } from '@/lib/powersync';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function HomeScreen() {
  const { user, signOut } = useSession();
  const theme = useTheme();
  const [alerts, setAlerts] = useState<Array<{ id: string; name: string; expiryDate: string | null }>>([]);
  const [meals, setMeals] = useState<Array<{ id: string; recipeId: string; date: string; slot: string; servings: number }>>([]);
  const [resumable, setResumable] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unreadInbox, setUnreadInbox] = useState(0);

  const load = useCallback(async () => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const week = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
      const [expiring, calendar, inbox] = await Promise.all([
        listPantry('expiring'),
        listCalendar(today, week),
        listInbox({ unread: true, limit: 50 }).catch(() => ({ data: [] as Array<{ readAt: string | null }>, page: { nextCursor: null, hasMore: false } })),
      ]);
      setAlerts(expiring.data);
      setMeals(calendar.data);
      setUnreadInbox(inbox.data?.filter((m) => !m.readAt).length ?? 0);

      // Resume detection (FR-3.10): a locally-tracked live session that the
      // server still reports active → offer to continue where you left off.
      try {
        const sid = await getActiveSessionId();
        if (sid) {
          const s = await fetchPartnerSession(sid);
          if (s.state === 'active' || s.state === 'connecting') setResumable(sid);
          else {
            await clearActiveSession();
            setResumable(null);
          }
        }
      } catch {
        /* server unreachable — keep quiet, banner returns on next refresh */
      }

      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 14 }}
      data={[{ key: 'body' }]}
      renderItem={() => (
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View>
              <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>
                {t('home.greeting', { time: greetingTime(), name: user?.displayName?.split(' ')[0] ?? t('common.appName') })}
              </Text>
              <Text style={{ color: theme.textSecondary }}>{t('common.tagline')}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Pressable
                onPress={() => router.push('/inbox')}
                accessibilityRole="button"
                accessibilityLabel={t('inbox.title')}
                style={{ padding: 8 }}
              >
                <Text style={{ color: theme.textSecondary }}>✉</Text>
                {unreadInbox > 0 ? (
                  <View style={{ position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: theme.error, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: theme.onPrimary, fontSize: 10, fontWeight: '700' }}>{unreadInbox}</Text>
                  </View>
                ) : null}
              </Pressable>
              <Pressable onPress={() => router.push('/workspaces')} accessibilityRole="button" accessibilityLabel={t('workspaces.title')} style={{ padding: 8 }}>
                <Text style={{ color: theme.textSecondary }}>👥</Text>
              </Pressable>
              {/* Settings entry point. Every settings screen (billing, vault,
                  privacy, notifications, appearance, language, profile,
                  autobuy, delete-account, linked-accounts) shipped but had no
                  inbound navigation anywhere in the app, so all of them were
                  unreachable except by hand-typed deep link. */}
              <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel={t('settings.title')} style={{ padding: 8 }}>
                <Text style={{ color: theme.textSecondary }}>⚙️</Text>
              </Pressable>
              <Pressable onPress={() => void signOut()} accessibilityRole="button" accessibilityLabel={t('settings.signOut')} style={{ padding: 8 }}>
                <Text style={{ color: theme.textSecondary }}>{t('settings.signOut')}</Text>
              </Pressable>
            </View>
          </View>

          {resumable ? (
            <Pressable onPress={() => router.push(`/partner/session/${resumable}`)} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.ai }}>
              <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.resumeSession')}</Text>
              <Text style={{ color: theme.onPrimary, opacity: 0.85 }}>{t('partner.backWithYou')}</Text>
            </Pressable>
          ) : null}

          <Pressable onPress={() => router.push('/ai')} style={[askBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={{ color: theme.textSecondary }}>{t('home.askChoply')}</Text>
          </Pressable>

          <Text style={[sectionTitle, { color: theme.text }]}>{t('pantry.expiringSoon')}</Text>
          {alerts.length === 0 ? <Text style={{ color: theme.textSecondary }}>{t('calendar.allIngredientsFresh')}</Text> : alerts.slice(0, 3).map((a) => (
            <Pressable key={a.id} onPress={() => router.push('/pantry')} style={[alertRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={{ fontWeight: '600', color: theme.text }}>{a.name}</Text>
              <Text style={{ color: theme.warning }}>{t('pantry.expiryShort', { date: a.expiryDate ?? '' })}</Text>
            </Pressable>
          ))}

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={[sectionTitle, { color: theme.text, marginBottom: 0 }]}>{t('calendar.planned')}</Text>
            {/* The only link to /calendar used to live inside the meals.map()
                branch, so a user with nothing planned had no way to reach the
                calendar at all. Make the heading itself the entry point. */}
            <Pressable
              onPress={() => router.push('/calendar')}
              accessibilityRole="button"
              accessibilityLabel={t('calendar.open')}
            >
              <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('calendar.open')}</Text>
            </Pressable>
          </View>
          {meals.length === 0 ? <Text style={{ color: theme.textSecondary }}>{t('calendar.empty')}</Text> : meals.map((m) => (
            <Pressable key={m.id} onPress={() => router.push(`/calendar`)} style={[alertRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={{ fontWeight: '600', color: theme.text }}>{m.slot} · {m.date}</Text>
              <Text style={{ color: theme.textSecondary }}>{t('library.servingsShort', { count: m.servings })}</Text>
            </Pressable>
          ))}

          {error ? (
            <Pressable onPress={() => void load()}>
              <Text style={{ color: theme.error }}>{error} — {t('library.tapToRetry')}</Text>
            </Pressable>
          ) : null}
        </View>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}

const askBar = { padding: 16, borderRadius: 16, borderWidth: 1 } as const;
const sectionTitle = { fontSize: 16, fontWeight: '700', marginTop: 8 } as const;
const alertRow = { flexDirection: 'row', justifyContent: 'space-between', padding: 14, borderRadius: 12, borderWidth: 1 } as const;

/** Localized greeting half-day bucket for home.greeting's {{time}} var. */
function greetingTime(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Morning';
  if (h < 17) return 'Afternoon';
  return 'Evening';
}
