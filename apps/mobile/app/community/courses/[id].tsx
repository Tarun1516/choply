// Course reader (Phase 6). Lists a course's lessons in order and opens one at
// a time; a lesson body is an E2E envelope (kind 'lesson', AAD bound to the
// lesson id) decrypted HERE with the channel's conversation key. A device
// without the key shows "unreadable on this device", never garbage.
//
// Presentation: Slack's canvas. The title with a progress line, then a plain
// numbered outline of lessons; opening one expands it in place under a
// hairline, with the done state on the row itself.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { getCourse, completeLesson, type LessonView } from '@/lib/endpoints';
import { decryptMessage, getCachedConversationKey } from '@/lib/e2e';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import EmptyState from '@/components/EmptyState';
import { Meta, StatusPill } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

interface Row extends LessonView {
  /** Decrypted locally; undefined until opened, null when unreadable here. */
  plain?: string | null;
}

export default function CourseScreen() {
  const { id, title, channelId } = useLocalSearchParams<{ id: string; title?: string; channelId?: string }>();
  const theme = useTheme();
  const [courseTitle, setCourseTitle] = useState(title ?? '');
  const [lessons, setLessons] = useState<Row[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await getCourse(id);
      setCourseTitle(res.title);
      setLessons(res.lessons);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const open = useCallback(async (lesson: Row) => {
    haptics.selection();
    setOpenId((cur) => (cur === lesson.id ? null : lesson.id));
    if (lesson.plain !== undefined || !lesson.bodyCiphertext || !channelId) return;
    // AAD: kind 'lesson', bound to the channel, the AUTHOR and the lesson id.
    // Reading never mints a key: a device without the channel's key shows
    // "unreadable here" instead of starting a second key nobody else has.
    const key = await getCachedConversationKey(channelId);
    const plain = key
      ? await decryptMessage(lesson.bodyCiphertext, key, {
        channelId, senderId: lesson.createdBy ?? '', messageId: lesson.id, kind: 'lesson',
      }).catch(() => null)
      : null;
    setLessons((rows) => rows.map((r) => (r.id === lesson.id ? { ...r, plain } : r)));
  }, [channelId]);

  const markDone = useCallback(async (lesson: Row) => {
    try {
      await completeLesson(lesson.id);
      setLessons((rows) => rows.map((r) => (r.id === lesson.id ? { ...r, completedAt: new Date().toISOString() } : r)));
    } catch {
      setError(t('common.error'));
    }
  }, []);

  const done = lessons.filter((l) => l.completedAt).length;

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Reveal>
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <View style={[styles.titleGlyph, { backgroundColor: theme.surfaceMuted }]}>
                <Icon name="book-open" size={20} color={theme.text} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="title" numberOfLines={2}>{courseTitle}</AppText>
                {lessons.length > 0 ? <Meta tabular>{t('community.progressOf', { done, total: lessons.length })}</Meta> : null}
              </View>
            </View>
            {/* Progress as a rule under the title: the bar is the whole
                statement, so it needs no label of its own. */}
            {lessons.length > 0 ? (
              <View style={[styles.progressTrack, { backgroundColor: theme.surfaceMuted }]}>
                <View style={[styles.progressFill, { backgroundColor: theme.primary, width: `${Math.round((done / lessons.length) * 100)}%` }]} />
              </View>
            ) : null}
          </View>
        </Reveal>

        {lessons.length === 0 ? (
          loaded && !error ? <EmptyState icon="book-open" title={t('community.noLessonsYet')} /> : null
        ) : (
          lessons.map((lesson, i) => {
            const expanded = openId === lesson.id;
            return (
              <Reveal key={lesson.id} index={i}>
                <View style={[styles.lesson, { borderBottomColor: theme.border }]}>
                  <Pressable
                    onPress={() => void open(lesson)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    accessibilityLabel={lesson.title}
                    style={styles.lessonHead}
                  >
                    <View style={[styles.lessonNumber, { backgroundColor: lesson.completedAt ? theme.primarySoft : theme.surfaceMuted }]}>
                      {lesson.completedAt ? (
                        <Icon name="check" size={14} color={theme.primaryText} />
                      ) : (
                        <AppText tabular style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{i + 1}</AppText>
                      )}
                    </View>
                    <AppText style={[typeScale.body, styles.lessonTitle, { color: theme.text }]} numberOfLines={2}>{lesson.title}</AppText>
                    <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} color={theme.textSecondary} />
                  </Pressable>
                  {expanded ? (
                    <View style={[styles.lessonBody, { borderLeftColor: theme.border }]}>
                      {lesson.plain ? (
                        <AppText style={[typeScale.body, { color: theme.text }]}>{lesson.plain}</AppText>
                      ) : lesson.plain === null ? (
                        <Meta>{t('community.lessonUnreadable')}</Meta>
                      ) : (
                        <Meta>{t('common.loading')}</Meta>
                      )}
                      {!lesson.completedAt ? (
                        <Button label={t('community.markLessonDone')} variant="outline" small inline onPress={() => void markDone(lesson)} />
                      ) : (
                        <StatusPill icon="circle-check" label={t('community.lessonDone')} tone="ok" />
                      )}
                    </View>
                  ) : null}
                </View>
              </Reveal>
            );
          })
        )}
        {error ? <Meta>{error}</Meta> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { paddingHorizontal: spacing[4], paddingBottom: spacing[10], gap: spacing[3] },
  header: { gap: spacing[3], paddingBottom: spacing[2] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  titleGlyph: { width: 36, height: 36, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 2 },
  // A lesson is an outline row: number/done mark, title, chevron; the opened
  // body hangs under it against a left rule, like a nested Slack message.
  lesson: { borderBottomWidth: StyleSheet.hairlineWidth },
  lessonHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 48 },
  lessonNumber: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  lessonTitle: { flex: 1 },
  lessonBody: { gap: spacing[3], paddingBottom: spacing[3], paddingLeft: spacing[6] + spacing[2] },
});
