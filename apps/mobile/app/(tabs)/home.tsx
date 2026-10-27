// Home tab: resume/cook CTA, ask-Choply bar, pantry alerts, planned meals.
// FR-3.10: an interrupted live session surfaces a "Resume session?" banner.
// Strings ride the i18n runtime (F9) with English fallbacks inline.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { useSession } from '@/lib/session';
import { listPantry, listCalendar, fetchPartnerSession, listInbox } from '@/lib/endpoints';
import { getActiveSessionId, clearActiveSession } from '@/lib/powersync';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';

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
      contentContainerStyle={{ padding: 16, gap: 16 }}
      data={[{ key: 'body' }]}
      renderItem={() => (
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View>
              <AppText style={{ ...typeScale.displayL, color: theme.text }}>
                {t('home.greeting', { time: greetingTime(), name: user?.displayName?.split(' ')[0] ?? t('common.appName') })}
              </AppText>
              <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('common.tagline')}</AppText>
            </View>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Pressable
                onPress={() => router.push('/inbox')}
                accessibilityRole="button"
                accessibilityLabel={t('inbox.title')}
                style={{ padding: 8, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <Icon name="mail" size={24} color={theme.textSecondary} />
                {unreadInbox > 0 ? (
                  <View style={{ position: 'absolute', top: 4, right: 4, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: theme.error, alignItems: 'center', justifyContent: 'center' }}>
                    <AppText style={{ ...typeScale.overline, color: theme.onError }}>{unreadInbox}</AppText>
                  </View>
                ) : null}
              </Pressable>
              <Pressable onPress={() => router.push('/workspaces')} accessibilityRole="button" accessibilityLabel={t('workspaces.title')} style={{ padding: 8, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="users" size={24} color={theme.textSecondary} />
              </Pressable>
              {/* Settings entry point. Every settings screen (billing, vault,
                  privacy, notifications, appearance, language, profile,
                  autobuy, delete-account, linked-accounts) shipped but had no
                  inbound navigation anywhere in the app, so all of them were
                  unreachable except by hand-typed deep link. */}
              <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel={t('settings.title')} style={{ padding: 8, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="settings" size={24} color={theme.textSecondary} />
              </Pressable>
              <Pressable onPress={() => void signOut()} accessibilityRole="button" accessibilityLabel={t('settings.signOut')} style={{ padding: 8, minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
                <AppText style={{ color: theme.textSecondary }}>{t('settings.signOut')}</AppText>
              </Pressable>
            </View>
          </View>

          {resumable ? (
            <Pressable onPress={() => router.push(`/partner/session/${resumable}`)} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.ai }}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.onPrimary }}>{t('partner.resumeSession')}</AppText>
              <AppText style={{ ...typeScale.body, color: theme.onPrimary, opacity: 0.85 }}>{t('partner.backWithYou')}</AppText>
            </Pressable>
          ) : null}

          <Pressable onPress={() => router.push('/ai')} style={[askBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('home.askChoply')}</AppText>
          </Pressable>

          {/* Quick actions: Agent Hub (FR-4 entry point) and grocery carts.
              Both screens shipped but had no inbound navigation — the hub was
              deep-link-only and carts were reachable only from calendar and
              channel deep links. */}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Pressable
              onPress={() => router.push('/agents')}
              accessibilityRole="button"
              accessibilityLabel={t('agents.title')}
              style={{ flex: 1, padding: 16, borderRadius: 16, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai, minHeight: 44 }}
            >
              <AppText style={{ ...typeScale.bodyStrong, color: theme.ai }}>{t('agents.title')}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('agents.subtitle')}</AppText>
            </Pressable>
            <Pressable
              onPress={() => router.push('/shopping')}
              accessibilityRole="button"
              accessibilityLabel={t('shopping.title')}
              style={{ flex: 1, padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, minHeight: 44 }}
            >
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{t('shopping.title')}</AppText>
            </Pressable>
          </View>

          {/* §9.8 new_features.md: savings card (the paywall's ROI number lives
              here) + kitchen tools row for the new-feature surfaces. */}
          <Pressable
            onPress={() => router.push('/savings')}
            accessibilityRole="button"
            accessibilityLabel={t('nf.savingsTitle')}
            style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.success, minHeight: 44 }}
          >
            <AppText style={{ ...typeScale.bodyStrong, color: theme.success }}>{t('nf.savingsTitle')}</AppText>
            <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('nf.savingsSubtitle')}</AppText>
          </Pressable>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {([
              ['/dietary', t('nf.dietaryTitle')],
              ['/substitutions', t('nf.substitutionsTitle')],
              ['/heirloom', t('nf.heirloomTitle')],
              ['/cooking-iq', t('nf.cookingIqTitle')],
              ['/creator', t('nf.creatorTitle')],
              ['/ops', t('nf.opsTitle')],
            ] as const).map(([route, label]) => (
              <Pressable
                key={route}
                onPress={() => router.push(route)}
                accessibilityRole="button"
                accessibilityLabel={label}
                style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, minHeight: 44, justifyContent: 'center' }}
              >
                <AppText style={{ ...typeScale.caption, color: theme.text }}>{label}</AppText>
              </Pressable>
            ))}
          </View>

          <AppText style={[sectionTitle, { color: theme.text }]}>{t('pantry.expiringSoon')}</AppText>
          {alerts.length === 0 ? <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('calendar.allIngredientsFresh')}</AppText> : alerts.slice(0, 3).map((a) => (
            <Pressable key={a.id} onPress={() => router.push('/pantry')} style={[alertRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{a.name}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.warningText }}>{t('pantry.expiryShort', { date: a.expiryDate ?? '' })}</AppText>
            </Pressable>
          ))}

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <AppText style={[sectionTitle, { color: theme.text, marginBottom: 0 }]}>{t('calendar.planned')}</AppText>
            {/* The only link to /calendar used to live inside the meals.map()
                branch, so a user with nothing planned had no way to reach the
                calendar at all. Make the heading itself the entry point. */}
            <Pressable
              onPress={() => router.push('/calendar')}
              accessibilityRole="button"
              accessibilityLabel={t('calendar.open')}
            >
              <AppText style={{ ...typeScale.bodyStrong, color: theme.ai }}>{t('calendar.open')}</AppText>
            </Pressable>
          </View>
          {meals.length === 0 ? <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('calendar.empty')}</AppText> : meals.map((m) => (
            <Pressable key={m.id} onPress={() => router.push(`/calendar`)} style={[alertRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{m.slot} · {m.date}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{t('library.servingsShort', { count: m.servings })}</AppText>
            </Pressable>
          ))}

          {error ? (
            <Pressable onPress={() => void load()}>
              <AppText style={{ ...typeScale.body, color: theme.error }}>{error} — {t('library.tapToRetry')}</AppText>
            </Pressable>
          ) : null}
        </View>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}

const askBar = { padding: 16, borderRadius: 16, borderWidth: 1 } as const;
const sectionTitle = { ...typeScale.titleL, marginTop: 8 } as const;
const alertRow = { flexDirection: 'row', justifyContent: 'space-between', padding: 16, borderRadius: 12, borderWidth: 1 } as const;

/** Localized greeting half-day bucket for home.greeting's {{time}} var. */
function greetingTime(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Morning';
  if (h < 17) return 'Afternoon';
  return 'Evening';
}
