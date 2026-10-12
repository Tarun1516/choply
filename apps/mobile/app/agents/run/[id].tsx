// Agent run detail (FR-4.9): live status, tool-call log, confirm-before-act sheet.
//
// B11.2 — Recipe Improvement diff review: when the run's agentType is
// `recipe_improvement` and the output contains `{ summary, changes[] }`,
// render a structured diff with before/after + per-change Accept/Reject
// toggles. Confirming applies the diff (POST /confirm), rejecting discards.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, FlatList, ActivityIndicator, Alert, ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';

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

  if (!run) return <View style={{ flex:1, alignItems:'center', justifyContent:'center' }}><ActivityIndicator color={theme.ai} /></View>;

  return (
    <View style={{ flex:1, backgroundColor:theme.bg, padding:16, gap:12 }}>
      <Text style={{ fontSize:20, fontWeight:'700' }}>{run.type} · {run.status}</Text>
      <Text style={{ color:theme.textSecondary }}>{new Date(run.createdAt).toLocaleString()} · ${run.costUsd.toFixed(3)}</Text>
      {run.requiresConfirmation ? (
        <View style={{ padding:12, borderRadius:12, backgroundColor:theme.primarySoft, borderWidth:1, borderColor:theme.primary, gap:8 }}>
          <Text style={{ fontWeight:'600' }}>{t('agents.confirmationRequired')}</Text>
          <Text style={{ color:theme.textSecondary }}>{typeof run.requiresConfirmation==='object' ? (run.requiresConfirmation as { summary: string }).summary : t('agents.confirmationDefault')}</Text>
          <View style={{ flexDirection:'row', gap:8 }}>
            <Pressable onPress={() => void confirm(true)} disabled={busy} style={{ flex:1, padding:12, borderRadius:999, alignItems:'center', backgroundColor:theme.ai }}>
              <Text style={{ color: theme.onAi, fontWeight:'700' }}>{t('agents.confirm')}</Text>
            </Pressable>
            <Pressable onPress={() => void confirm(false)} disabled={busy} style={{ flex:1, padding:12, borderRadius:999, alignItems:'center', backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
              <Text style={{ color:'#1C1917', fontWeight:'600' }}>{t('common.cancel')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      <Text style={{ fontWeight:'600' }}>{t('agents.toolCalls')}</Text>
      <FlatList
        data={run.toolCalls ?? []}
        keyExtractor={(t, i) => `${t.name}-${i}`}
        contentContainerStyle={{ gap:8 }}
        renderItem={({ item }) => (
          <View style={{ padding:10, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor:theme.border }}>
            <Text style={{ fontWeight:'600' }}>{item.name}</Text>
            <Text style={{ color:theme.textSecondary, fontSize:12 }}>{JSON.stringify(item.args).slice(0,200)}</Text>
            {item.resultSummary ? <Text style={{ color:theme.ai, fontSize:12, marginTop:4 }}>{item.resultSummary}</Text> : null}
          </View>
        )}
        ListEmptyComponent={<Text style={{ color:theme.textSecondary }}>{t('agents.noToolCalls', { status: run.status })}</Text>}
      />

      {/* B11.2 — Recipe Improvement structured diff review (FR-4.6).
          Renders the model's proposed changes with per-change accept toggles.
          When the user taps Confirm, the diff is materialised server-side
          (apps/workers/src/lib/recipeImprovement.ts:applyRecipeImprovement). */}
      {diff ? (
        <View style={{ padding:14, borderRadius:16, backgroundColor:theme.aiSoft, borderWidth:1, borderColor:theme.ai, gap:10 }}>
          <Text style={{ fontWeight:'700' }}>{t('agents.diffTitle')}</Text>
          {diff.summary ? <Text style={{ color:'#1C1917' }}>{diff.summary}</Text> : null}
          <Text style={{ color:theme.textSecondary, fontSize:12 }}>{t('agents.diffCount', { accepted: diff.changes?.length ?? 0 })}</Text>
          <ScrollView style={{ maxHeight: 360 }}>
            {(diff.changes ?? []).map((c, i) => (
              <View key={i} style={{ padding:10, borderRadius:12, backgroundColor: theme.surface, borderWidth:1, borderColor: accepted[i] ? theme.success : theme.border, marginBottom: 8, gap:4 }}>
                <View style={{ flexDirection:'row', alignItems:'center', justifyContent:'space-between' }}>
                  <Text style={{ fontWeight:'600', textTransform:'uppercase', fontSize:11, color:theme.ai }}>{c.section}</Text>
                  <Pressable
                    onPress={() => setAccepted((p) => ({ ...p, [i]: !p[i] }))}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: Boolean(accepted[i]) }}
                    accessibilityLabel={accepted[i] ? t('agents.diffAccept') : t('agents.diffReject')}
                    style={{ paddingHorizontal:10, paddingVertical:4, borderRadius:999, backgroundColor: accepted[i] ? theme.success : theme.surfaceMuted }}
                  >
                    <Text style={{ color: accepted[i] ? '#fff' : theme.textSecondary, fontWeight:'600', fontSize: 12 }}>{accepted[i] ? t('agents.diffAccept') : t('agents.diffReject')}</Text>
                  </Pressable>
                </View>
                <Text style={{ color:theme.error, textDecorationLine:'line-through' }}>{c.before}</Text>
                <Text style={{ color:theme.success }}>{c.after}</Text>
                {c.reason ? <Text style={{ color:theme.textSecondary, fontSize:12 }}>{c.reason}</Text> : null}
              </View>
            ))}
          </ScrollView>
          <Pressable
            onPress={() => void confirm(true)}
            disabled={busy || acceptCount === 0}
            accessibilityRole="button"
            accessibilityLabel={t('agents.confirm')}
            style={{
              padding:12, borderRadius:12, alignItems:'center',
              // Disabled reads as muted rather than "grey button with white
              // text": theme.textSecondary is a LIGHT grey in dark mode, so
              // white on it measured 2.2:1 — unreadable.
              backgroundColor: acceptCount === 0 ? theme.surfaceMuted : theme.ai,
              opacity: busy ? 0.6 : 1,
            }}
          >
            {busy
              ? <ActivityIndicator color={acceptCount === 0 ? theme.textSecondary : theme.onAi} />
              : <Text style={{ color: acceptCount === 0 ? theme.textSecondary : theme.onAi, fontWeight:'700' }}>{t('agents.applyDiff', { count: acceptCount })}</Text>}
          </Pressable>
        </View>
      ) : run.output ? (
        <View style={{ padding:12, borderRadius:12, backgroundColor:theme.aiSoft }}>
          <Text style={{ fontWeight:'600' }}>{t('agents.output')}</Text>
          <Text style={{ color:'#1C1917' }}>{JSON.stringify(run.output, null, 2).slice(0,2000)}</Text>
        </View>
      ) : null}
    </View>
  );
}
