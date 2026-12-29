// Classroom (Phase 6) — a channel's learning layer in one place: courses,
// upcoming events, the leaderboard and the member directory, and the staff's
// authoring for courses, lessons and events.
//
// Tabs rather than four screens: they answer the same question ("what is
// happening in this channel beyond the feed") and share the channel context.
// Lesson bodies are E2E: the author encrypts on this device against the id
// they choose, and the reader (/community/courses/[id]) decrypts on the device.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Alert } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { t } from '@/lib/i18n';
import type { I18nKey } from '@uneats/shared/src/i18n/generated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import {
  listChannelCourses, listChannelEvents, fetchChannelLeaderboard, fetchChannelDirectory,
  joinChannelEvent, createCourse, createLesson, createChannelEvent, rsvpEvent, runEventReminders,
  type CourseBrief, type CommunityEventView, type LeaderboardRow, type DirectoryRow,
} from '@/lib/endpoints';
import { encryptForChannel } from '@/lib/e2eSession';
import { useSession } from '@/lib/session';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Tag from '@/components/Tag';
import { Meta, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

type Tab = 'courses' | 'events' | 'ranks' | 'members';

const REMIND_OPTIONS: Array<{ minutes: number | null; key: I18nKey }> = [
  { minutes: null, key: 'community.remindNone' },
  { minutes: 15, key: 'community.remind15' },
  { minutes: 60, key: 'community.remind60' },
  { minutes: 1440, key: 'community.remind1440' },
];

export default function ClassroomScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const theme = useTheme();
  // The signed-in cook is the AAD sender for anything authored here.
  const { user } = useSession();
  const viewerId = user?.id ?? '';
  const [tab, setTab] = useState<Tab>('courses');
  const [courses, setCourses] = useState<CourseBrief[]>([]);
  const [events, setEvents] = useState<CommunityEventView[]>([]);
  const [ranks, setRanks] = useState<LeaderboardRow[]>([]);
  const [directory, setDirectory] = useState<DirectoryRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  // Authoring state. `canManage` comes back from the course detail; the
  // classroom list has no role flag, so the create controls are shown always
  // and the API refuses non-staff (the server is the authority).
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [courseTitle, setCourseTitle] = useState('');
  const [courseDescription, setCourseDescription] = useState('');
  const [lessonFor, setLessonFor] = useState<string | null>(null);
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonBody, setLessonBody] = useState('');
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventHours, setEventHours] = useState('24');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [co, ev, lr, dir] = await Promise.all([
        listChannelCourses(id).catch(() => ({ data: [] })),
        listChannelEvents(id).catch(() => ({ data: [] })),
        fetchChannelLeaderboard(id).catch(() => ({ data: [] })),
        fetchChannelDirectory(id).catch(() => ({ data: [] })),
      ]);
      setCourses(co.data ?? []);
      setEvents(ev.data ?? []);
      setRanks(lr.data ?? []);
      setDirectory(dir.data ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  // Reminders fire lazily: opening the classroom asks the server to dispatch
  // any due ones into the inbox (idempotent, so a re-open sends nothing twice).
  useEffect(() => {
    if (!id) return;
    void runEventReminders().catch(() => undefined);
  }, [id]);

  const createCourseNow = useCallback(async () => {
    if (!id || !courseTitle.trim() || busy) return;
    setBusy(true);
    try {
      await createCourse(id, { title: courseTitle.trim(), ...(courseDescription.trim() ? { description: courseDescription.trim() } : {}) });
      setCourseTitle(''); setCourseDescription(''); setShowCourseForm(false);
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [id, courseTitle, courseDescription, busy, load]);

  const addLesson = useCallback(async (courseId: string) => {
    if (!id || !lessonTitle.trim() || busy) return;
    setBusy(true);
    try {
      // The lesson id is chosen HERE because the AAD binds it: encrypt first,
      // then create the row under the same id.
      const lessonId = crypto.randomUUID();
      const body = lessonBody.trim();
      const envelope = body
        ? await encryptForChannel(id, viewerId, lessonId, body, 'lesson')
        : null;
      if (body && !envelope) {
        Alert.alert(t('common.error'), t('community.lessonUnreadable'));
        return;
      }
      await createLesson(courseId, {
        id: lessonId,
        title: lessonTitle.trim(),
        ...(envelope ? { bodyCiphertext: envelope.ciphertext, encryptionMeta: envelope.encryptionMeta } : {}),
      });
      setLessonFor(null); setLessonTitle(''); setLessonBody('');
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [id, lessonTitle, lessonBody, busy, load, viewerId]);

  const scheduleEvent = useCallback(async () => {
    const hours = Number(eventHours);
    if (!id || !eventTitle.trim() || !Number.isFinite(hours) || hours <= 0 || busy) return;
    setBusy(true);
    try {
      await createChannelEvent(id, { title: eventTitle.trim(), startsAt: new Date(Date.now() + hours * 3_600_000).toISOString() });
      setEventTitle(''); setShowEventForm(false);
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  }, [id, eventTitle, eventHours, busy, load]);

  // The API mints the short-lived room token; the call screen joins it (and
  // owns mic/camera/leave). A failed mint is shown here, before navigating.
  const joinEvent = useCallback(async (event: CommunityEventView) => {
    try {
      const res = await joinChannelEvent(event.id);
      router.push({ pathname: '/community/call', params: { url: res.url, token: res.participantToken, title: event.title } } as never);
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    }
  }, []);

  const rsvp = useCallback(async (event: CommunityEventView, status: 'going' | 'maybe' | 'not_going', remindMinutes: number | null) => {
    try {
      await rsvpEvent(event.id, { status, remindMinutes });
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.error'));
    }
  }, [load]);

  const TABS: Array<{ key: Tab; label: string }> = [
    { key: 'courses', label: t('community.tabCourses') },
    { key: 'events', label: t('community.tabEvents') },
    { key: 'ranks', label: t('community.tabLeaderboard') },
    { key: 'members', label: t('community.tabMembers') },
  ];

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <UneatsTopBar />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Reveal>
          <View style={styles.header}>
            <View style={[styles.headerGlyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name="book-open" size={20} color={theme.text} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="title" numberOfLines={1}>{name ?? t('community.classroom')}</AppText>
              <Meta>{t('community.classroomSubtitle')}</Meta>
            </View>
          </View>
        </Reveal>

        {/* Tab rail: Slack's underline tabs, not chips. The selected tab is
            ink with a rule under it; the state is never colour alone. */}
        <View style={[styles.tabRail, { borderBottomColor: theme.border }]}>
          {TABS.map((x) => {
            const on = tab === x.key;
            return (
              <Pressable
                key={x.key}
                onPress={() => { haptics.selection(); setTab(x.key); }}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={[styles.tab, on && { borderBottomColor: theme.ink }]}
              >
                <AppText style={[typeScale.captionStrong, { color: on ? theme.text : theme.textSecondary }]}>{x.label}</AppText>
              </Pressable>
            );
          })}
        </View>

        {tab === 'courses' ? (
          <View style={styles.section}>
            <Pressable
              onPress={() => setShowCourseForm((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showCourseForm }}
              style={[styles.addRow, { borderColor: theme.border }]}
            >
              <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('community.newCourse')}</AppText>
              <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{showCourseForm ? '−' : '+'}</AppText>
            </Pressable>
            {showCourseForm ? (
              <Card level={2} style={styles.plate}>
                <Input value={courseTitle} onChangeText={setCourseTitle} placeholder={t('community.courseTitle')} accessibilityLabel={t('community.courseTitle')} />
                <Input value={courseDescription} onChangeText={setCourseDescription} placeholder={t('community.courseDescription')} accessibilityLabel={t('community.courseDescription')} />
                <Button label={t('community.createCourse')} variant="action" onPress={() => void createCourseNow()} disabled={!courseTitle.trim()} loading={busy} style={styles.stretch} />
              </Card>
            ) : null}

            {courses.length === 0 ? (
              <EmptyState icon="book-open" title={t('community.noCoursesYet')} />
            ) : (
              courses.map((co, i) => (
                <Reveal key={co.id} index={i}>
                  <View style={[styles.row, { borderBottomColor: theme.border }]}>
                    <View style={styles.rowCopy}>
                      <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{co.title}</AppText>
                      {co.description ? <Meta>{co.description}</Meta> : null}
                      <Meta>{t('community.lessonCount', { count: co.lessonCount })}</Meta>
                      <View style={styles.inlineRail}>
                        <Button label={t('community.openChannel')} variant="outline" small inline onPress={() => router.push({ pathname: '/community/courses/[id]', params: { id: co.id, title: co.title, channelId: id ?? '' } } as never)} />
                        <Button label={t('community.newLesson')} variant="outline" small inline onPress={() => { setLessonFor(lessonFor === co.id ? null : co.id); setLessonTitle(''); setLessonBody(''); }} />
                      </View>
                      {lessonFor === co.id ? (
                        <View style={styles.lessonForm}>
                          <Input value={lessonTitle} onChangeText={setLessonTitle} placeholder={t('community.lessonTitle')} accessibilityLabel={t('community.lessonTitle')} />
                          <Input value={lessonBody} onChangeText={setLessonBody} placeholder={t('community.lessonBody')} accessibilityLabel={t('community.lessonBody')} multiline />
                          <Button label={t('community.createLesson')} variant="action" small inline onPress={() => void addLesson(co.id)} disabled={!lessonTitle.trim()} loading={busy} />
                        </View>
                      ) : null}
                    </View>
                    <StatusPill icon={co.published ? 'circle-check' : 'hourglass'} label={co.published ? t('community.planLive') : t('community.draft')} tone={co.published ? 'ok' : 'warn'} />
                  </View>
                </Reveal>
              ))
            )}
          </View>
        ) : null}

        {tab === 'events' ? (
          <View style={styles.section}>

            <Pressable
              onPress={() => setShowEventForm((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showEventForm }}
              style={[styles.addRow, { borderColor: theme.border }]}
            >
              <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('community.newEvent')}</AppText>
              <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{showEventForm ? '−' : '+'}</AppText>
            </Pressable>
            {showEventForm ? (
              <Card level={2} style={styles.plate}>
                <Input value={eventTitle} onChangeText={setEventTitle} placeholder={t('community.eventTitle')} accessibilityLabel={t('community.eventTitle')} />
                <Input value={eventHours} onChangeText={setEventHours} placeholder={t('community.eventStartsIn')} accessibilityLabel={t('community.eventStartsIn')} keyboardType="number-pad" />
                <Button label={t('community.createEvent')} variant="action" onPress={() => void scheduleEvent()} disabled={!eventTitle.trim()} loading={busy} style={styles.stretch} />
              </Card>
            ) : null}

            {events.length === 0 ? (
              <EmptyState icon="calendar-days" title={t('community.noEventsYet')} />
            ) : (
              events.map((ev, i) => (
                <Reveal key={ev.id} index={i}>
                  <View style={[styles.eventCard, { borderColor: theme.border }]}>
                    <View style={styles.row} >
                      <View style={styles.rowCopy}>
                        <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{ev.title}</AppText>
                        <Meta>{new Date(ev.startsAt).toLocaleString()}</Meta>
                        {ev.description ? <Meta>{ev.description}</Meta> : null}
                        <Meta tabular>{t('community.goingCount', { count: ev.goingCount })}</Meta>
                      </View>
                      <MotionPressable onPress={() => void joinEvent(ev)} accessibilityRole="button" accessibilityLabel={t('community.joinEvent')} style={[styles.joinButton, { borderColor: theme.border }]}>
                        <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('community.joinEvent')}</AppText>
                      </MotionPressable>
                    </View>
                    {/* RSVP: three states, each a chip; the reminder is a second rail. */}
                    <View style={styles.inlineRail}>
                      {(['going', 'maybe', 'not_going'] as const).map((st) => (
                        <Tag
                          key={st}
                          label={st === 'going' ? t('community.rsvpGoing') : st === 'maybe' ? t('community.rsvpMaybe') : t('community.rsvpNo')}
                          selected={ev.myStatus === st}
                          onPress={() => void rsvp(ev, st, null)}
                        />
                      ))}
                    </View>
                    {ev.myStatus && ev.myStatus !== 'not_going' ? (
                      <View style={styles.inlineRail}>
                        <Meta>{t('community.remindMe')}</Meta>
                        {REMIND_OPTIONS.map((r) => (
                          <Tag
                            key={String(r.minutes)}
                            label={t(r.key)}
                            selected={
                              r.minutes === null
                                ? ev.myRemindAt === null
                                : ev.myRemindAt !== null && Math.abs(new Date(ev.startsAt).getTime() - new Date(ev.myRemindAt).getTime() - r.minutes * 60_000) < 60_000
                            }
                            onPress={() => void rsvp(ev, ev.myStatus ?? 'going', r.minutes)}
                          />
                        ))}
                      </View>
                    ) : null}
                  </View>
                </Reveal>
              ))
            )}
          </View>
        ) : null}

        {tab === 'ranks' ? (
          <View style={styles.section}>
            {ranks.length === 0 ? (
              <EmptyState icon="star" title={t('community.noRankingYet')} />
            ) : (
              <View>
                {ranks.map((r, i) => (
                  <View key={r.userId} style={[styles.rankRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                    <AppText style={[typeScale.titleMedium, styles.rankNumber, { color: theme.ink }]}>{r.rank}</AppText>
                    <View style={styles.rowCopy}>
                      <AppText style={[typeScale.body, { color: theme.text }]}>{r.displayName}</AppText>
                      <Meta tabular>{t('community.rankDetail', { posts: r.posts, likes: r.likes, lessons: r.lessons })}</Meta>
                    </View>
                    <AppText style={[typeScale.titleMedium, styles.tabular, { color: theme.ink }]}>{r.score}</AppText>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {tab === 'members' ? (
          <View style={styles.section}>
            {directory.length === 0 ? (
              <EmptyState icon="users" title={t('community.noMembersYet')} />
            ) : (
              <View>
                {directory.map((m, i) => (
                  <View key={m.userId} style={[styles.rankRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                    <View style={[styles.avatar, { backgroundColor: theme.ink }]}>
                      <AppText style={[typeScale.captionStrong, { color: theme.onInverseSurface }]}>{m.displayName.slice(0, 1).toUpperCase()}</AppText>
                    </View>
                    <View style={styles.rowCopy}>
                      <AppText style={[typeScale.body, { color: theme.text }]}>{m.displayName}</AppText>
                      <Meta tabular>{`${m.role}, karma ${m.karma}`}{m.badges.length ? `, ${m.badges.join(', ')}` : ''}</Meta>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {error ? <Meta>{error}</Meta> : null}
        {!loaded ? <Meta>{t('common.loading')}</Meta> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { paddingHorizontal: spacing[4], paddingBottom: spacing[10], gap: spacing[4] },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  headerGlyph: { width: 36, height: 36, borderRadius: 0, alignItems: 'center', justifyContent: 'center' },
  // Underline tabs: a row of labels on a shared rule, the active one inked.
  tabRail: { flexDirection: 'row', flexWrap: 'wrap', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: {
    paddingHorizontal: spacing[3], paddingVertical: spacing[2], justifyContent: 'center', minHeight: 44,
    borderBottomWidth: 2, borderBottomColor: 'transparent',
  },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3], borderBottomWidth: StyleSheet.hairlineWidth },
  eventCard: { gap: spacing[3], paddingVertical: spacing[3], borderBottomWidth: StyleSheet.hairlineWidth },
  rowCopy: { flex: 1, gap: 2 },
  inlineRail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2], marginTop: spacing[1] },
  lessonForm: { gap: spacing[2], marginTop: spacing[2] },
  addRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, paddingHorizontal: spacing[3], minHeight: 44 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  rankNumber: { width: 28, fontVariant: ['tabular-nums'] },
  tabular: { fontVariant: ['tabular-nums'] },
  avatar: { width: 32, height: 32, borderRadius: 0, alignItems: 'center', justifyContent: 'center' },
  joinButton: { borderWidth: 1, paddingHorizontal: spacing[3], minHeight: 44, justifyContent: 'center' },
  stretch: { alignSelf: 'stretch' },
});
