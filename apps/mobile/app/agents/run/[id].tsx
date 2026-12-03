// Agent run detail (FR-4.9): live status, tool-call log, confirm-before-act sheet.
//
// B11.2 — Recipe Improvement diff review: when the run's agentType is
// `recipe_improvement` and the output contains `{ summary, changes[] }`,
// render a structured diff with before/after + per-change Accept/Reject
// toggles. Confirming applies the diff (POST /confirm), rejecting discards.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import LoadingScreen from '@/components/LoadingScreen';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

interface RunDetail { id: string; type: string; status: string; input: unknown; toolCalls: Array<{ name: string; args: unknown; resultSummary?: string; durationMs?: number }>; output?: unknown; costUsd: number; requiresConfirmation?: boolean | { action: string; summary: string }; createdAt: string }

interface ImprovementChange {
  section: 'ingredients' | 'steps' | 'title' | 'description';
  before: string;
  after: string;
  reason?: string;
}

interface ImprovementOutput {
  summary?: string;
  changes?: ImprovementChange[];
}

function isImprovementOutput(o: unknown): o is ImprovementOutput {
  return typeof o === 'object' && o !== null && Array.isArray((o as { changes?: unknown[] }).changes);
}

export default function AgentRunScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [busy, setBusy] = useState(false);
  // B11.2 — per-change accept state. Default = all accepted (the model said
  // they're improvements, the user can untick any they disagree with).
  const [accepted, setAccepted] = useState<Record<number, boolean>>({});

  const load = useCallback(async () => {
    if (!id) return;
    try { const r = await api.get<RunDetail>(`/agents/runs/${id}`); setRun(r); } catch { /* ignore */ }
  }, [id]);

  // F4 funnel: emit `agent_run` once, the first time the run reaches a terminal
  // state. The screen polls every 3s, so without this guard the event would
  // fire once per poll for the rest of the run's life.
  const trackedRun = useRef(false);
  useEffect(() => {
    if (trackedRun.current || !run) return;
    if (run.status !== 'succeeded' && run.status !== 'failed' && run.status !== 'cancelled') return;
    trackedRun.current = true;
    track(ANALYTICS_EVENTS.agentRun, {
      agent: run.type,
      tools: run.toolCalls.length,
      status: run.status,
    });
  }, [run]);

  useEffect(() => { void load(); const t = setInterval(() => void load(), 3000); return () => clearInterval(t); }, [load]);

  // When the run output becomes a diff, initialize all changes as on. Reset
  // when the output reference changes (so polling doesn't clobber user edits).
  const diff = useMemo(() => (run && isImprovementOutput(run.output) ? run.output : null), [run]);
  useEffect(() => {
    if (!diff?.changes) return;
    setAccepted((prev) => {
      const next: Record<number, boolean> = {};
      diff.changes!.forEach((_, i) => {
        next[i] = prev[i] ?? true;
      });
      return next;
    });
  }, [diff]);

  const confirm = useCallback(async (approve: boolean) => {
    if (!id) return;
    setBusy(true);
    try { await api.post(`/agents/runs/${id}/confirm`, { approve }); void load(); }
    catch (e) { Alert.alert(t('agents.couldNotConfirm'), e instanceof Error ? e.message : t('common.unknown')); }
    finally { setBusy(false); }
  }, [id, load]);

  const acceptCount = Object.values(accepted).filter(Boolean).length;

  if (!run) return <LoadingScreen label={t('agents.loadingRun')} />;

  const statusMark = run.status === 'succeeded'
    ? { icon: 'circle-check', tone: 'ok' } as const
    : run.status === 'failed'
      ? { icon: 'octagon-alert', tone: 'bad' } as const
      : run.status === 'cancelled'
        ? { icon: 'x', tone: 'neutral' } as const
        : { icon: 'loader-2', tone: 'ai' } as const;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      {/* Run identity: what ran, how it ended, what it cost. */}
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">{run.type}</AppText>
          <View style={styles.statusRow}>
            <StatusPill icon={statusMark.icon} label={run.status} tone={statusMark.tone} />
            <Meta>{new Date(run.createdAt).toLocaleString()} · ${run.costUsd.toFixed(3)}</Meta>
          </View>
        </View>
      </Reveal>

      {/* Confirm-before-act: the agent cannot proceed without an answer, so this
          plate sits above the log and holds the screen's two verbs. */}
      {run.requiresConfirmation ? (
        <Reveal index={1}>
          <Card level={2} style={styles.plate}>
            <View style={styles.plateHead}>
              <Icon name="alert-triangle" size={20} color={theme.ink} />
              <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>
                {t('agents.confirmationRequired')}
              </AppText>
            </View>
            <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
              {typeof run.requiresConfirmation === 'object' ? (run.requiresConfirmation as { summary: string }).summary : t('agents.confirmationDefault')}
            </AppText>
            <View style={styles.actions}>
              <Button
                label={t('agents.confirm')}
                variant={diff ? 'outline' : 'action'}
                onPress={() => void confirm(true)}
                disabled={busy}
                style={styles.flex}
              />
              <Button
                label={t('common.cancel')}
                variant="outline"
                onPress={() => void confirm(false)}
                disabled={busy}
                style={styles.flex}
              />
            </View>
          </Card>
        </Reveal>
      ) : null}

      {/* Tool-call log — a transcript, so it is one ruled plate in order. */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('agents.toolCalls')} />
          {(run.toolCalls ?? []).length === 0 ? (
            <Meta>{t('agents.noToolCalls', { status: run.status })}</Meta>
          ) : (
            <Card padded={false}>
              {(run.toolCalls ?? []).map((call, i) => (
                <View
                  key={`${call.name}-${i}`}
                  style={[styles.toolRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.toolHead}>
                    <View style={[styles.mark, { backgroundColor: theme.surfaceMuted }]}>
                      <Icon name="sliders-horizontal" size={18} color={theme.text} />
                    </View>
                    <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600', flex: 1 }]}>{call.name}</AppText>
                    {call.durationMs != null ? <Meta tabular>{`${call.durationMs}ms`}</Meta> : null}
                  </View>
                  <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
                    {JSON.stringify(call.args).slice(0, 200)}
                  </AppText>
                  {call.resultSummary ? (
                    <AppText style={[typeScale.caption, { color: theme.text }]}>{call.resultSummary}</AppText>
                  ) : null}
                </View>
              ))}
            </Card>
          )}
        </View>
      </Reveal>

      {/* B11.2 — Recipe Improvement structured diff review (FR-4.6).
          Renders the model's proposed changes with per-change accept toggles.
          When the user taps Confirm, the diff is materialised server-side
          (apps/workers/src/lib/recipeImprovement.ts:applyRecipeImprovement).
          Before/after is carried by strike-through + an explicit icon, never by
          a red/green pair — the plate stays ink on paper. */}
      {diff ? (
        <Reveal index={3}>
          <View style={styles.section}>
            <SectionHeader title={t('agents.diffTitle')} />
            <Card level={1} style={styles.plate}>
              {diff.summary ? <AppText style={[typeScale.body, { color: theme.text }]}>{diff.summary}</AppText> : null}
              <Meta>{t('agents.diffCount', { accepted: diff.changes?.length ?? 0 })}</Meta>

              <View style={styles.diffList}>
                {(diff.changes ?? []).map((c, i) => (
                  <View
                    key={i}
                    style={[
                      styles.diffCard,
                      {
                        backgroundColor: theme.surfaceMuted,
                        borderColor: accepted[i] ? theme.ink : theme.border,
                        borderWidth: accepted[i] ? 1.5 : 1,
                      },
                    ]}
                  >
                    <View style={styles.diffHead}>
                      <AppText style={[typeScale.captionStrong, { color: theme.text, flex: 1 }]}>{c.section}</AppText>
                      <MotionPressable
                        onPress={() => setAccepted((prev) => ({ ...prev, [i]: !prev[i] }))}
                        accessibilityRole="switch"
                        accessibilityState={{ checked: Boolean(accepted[i]) }}
                        accessibilityLabel={accepted[i] ? t('agents.diffAccept') : t('agents.diffReject')}
                        style={styles.diffToggle}
                      >
                        <Icon
                          name={accepted[i] ? 'check-square' : 'square'}
                          size={18}
                          color={accepted[i] ? theme.ink : theme.textSecondary}
                        />
                        <AppText style={[typeScale.captionStrong, { color: accepted[i] ? theme.text : theme.textSecondary }]}>
                          {accepted[i] ? t('agents.diffAccept') : t('agents.diffReject')}
                        </AppText>
                      </MotionPressable>
                    </View>
                    <View style={styles.diffLine}>
                      <Icon name="minus" size={14} color={theme.textSecondary} />
                      <AppText style={[typeScale.body, styles.strike, { color: theme.textSecondary, flex: 1 }]}>{c.before}</AppText>
                    </View>
                    <View style={styles.diffLine}>
                      <Icon name="plus" size={14} color={theme.ink} />
                      <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{c.after}</AppText>
                    </View>
                    {c.reason ? <Meta>{c.reason}</Meta> : null}
                  </View>
                ))}
              </View>

              <Button
                label={t('agents.applyDiff', { count: acceptCount })}
                onPress={() => void confirm(true)}
                loading={busy}
                disabled={busy || acceptCount === 0}
                style={styles.stretch}
              />
            </Card>
          </View>
        </Reveal>
      ) : run.output ? (
        <Reveal index={3}>
          <View style={styles.section}>
            <SectionHeader title={t('agents.output')} />
            <Card level={1} style={styles.plate}>
              <AppText style={[typeScale.caption, { color: theme.text }]}>
                {JSON.stringify(run.output, null, 2).slice(0, 2000)}
              </AppText>
            </Card>
          </View>
        </Reveal>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[2] },
  statusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[2] },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  plateHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  actions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  mark: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  toolRow: { padding: spacing[4], gap: spacing[1] },
  toolHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  diffList: { gap: spacing[2] },
  diffCard: { padding: spacing[3], borderRadius: radius.control, gap: spacing[1] },
  diffHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  diffToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44, paddingLeft: spacing[2] },
  diffLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  strike: { textDecorationLine: 'line-through' },
  stretch: { alignSelf: 'stretch' },
});
