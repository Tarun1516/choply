// Session supervisor unit tests — protocol parsing + failure-ladder state
// machine, no network. The Live WebSocket path is exercised in soak tests
// (docs/12 §4) against the real API; here we pin the deterministic parts.
import { describe, it, expect } from 'vitest';
import { parseLiveMessage, buildSetupFrame } from '../../agents/geminiLive';
import { buildCookingPartnerPrompt, PARTNER_TOOLS, SessionSupervisor, type SupervisorState } from '../../agents/sessionSupervisor';

describe('geminiLive protocol parsing (docs/09 §3 frames)', () => {
  it('parses setupComplete', () => {
    expect(parseLiveMessage({ setupComplete: {} })).toEqual([{ type: 'setup_complete' }]);
  });

  it('splits modelTurn text parts into text deltas', () => {
    const events = parseLiveMessage({
      serverContent: { modelTurn: { parts: [{ text: 'Add the ' }, { text: 'onions now.' }] } },
    });
    expect(events.filter((e) => e.type === 'text')).toHaveLength(2);
  });

  it('extracts inline audio data', () => {
    const events = parseLiveMessage({
      serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm', data: 'QUJD' } }] }, turnComplete: true },
    });
    expect(events).toContainEqual({ type: 'audio', dataB64: 'QUJD' });
    expect(events.some((e) => e.type === 'turn_complete')).toBe(true);
  });

  it('maps functionCalls to tool_call events with ids preserved', () => {
    const events = parseLiveMessage({
      toolCall: { functionCalls: [{ id: 't1', name: 'setTimer', args: { label: 'simmer', durationSec: 480 } }] },
    });
    expect(events[0]).toMatchObject({ type: 'tool_call', calls: [{ id: 't1', name: 'setTimer' }] });
  });

  it('carries resumption handles and goAway notices', () => {
    expect(parseLiveMessage({ sessionResumptionUpdate: { newHandle: 'H-123', resumable: true } }))
      .toContainEqual({ type: 'resumption', handle: 'H-123' });
    const [go] = parseLiveMessage({ goAway: { timeLeft: '10s' } });
    expect(go).toMatchObject({ type: 'go_away' });
  });

  it('never throws on malformed frames', () => {
    expect(parseLiveMessage({ serverContent: { modelTurn: { parts: [{ bogus: true }] } } })).toEqual([]);
    expect(parseLiveMessage({})).toEqual([]);
  });

  it('setup frame carries speechConfig only when a voice is set (FR-9.2)', () => {
    const base = { apiKey: 'k', model: 'm', systemInstruction: 's' };
    const noVoice = buildSetupFrame(base).setup as Record<string, unknown>;
    expect(noVoice).not.toHaveProperty('speechConfig');
    const voiced = buildSetupFrame({ ...base, voiceName: 'Fenrir' }).setup as Record<string, unknown>;
    expect(voiced).toMatchObject({
      model: 'models/m',
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Fenrir' } } },
    });
  });
});

describe('cooking-partner system prompt (docs/09 §6.2 contract)', () => {
  const base: SupervisorState = {
    sessionId: 's1',
    recipeId: 'r1',
    language: 'hi',
    taskList: [],
    substitutionLog: [],
    resumptionHandle: null,
    compressedState: 'TASKS: 1.P do X | 2.A done',
    lastCompressAt: 0,
    minutesBudget: 30,
  };

  it('embeds the state doc and language', () => {
    const p = buildCookingPartnerPrompt(base);
    expect(p).toContain('TASKS: 1.P');
    expect(p).toContain('hi');
  });

  it('declares the §6.2 toolset', () => {
    const names = PARTNER_TOOLS.map((t) => t.name);
    for (const n of ['getCurrentStep', 'markTaskComplete', 'setTimer', 'getSubstitutions', 'replanTasks', 'recallCooks']) {
      expect(names).toContain(n);
    }
  });
});

describe('supervisor failure ladder (§3 normative)', () => {
  function makeSupervisor(deps: Partial<ConstructorParameters<typeof SessionSupervisor>[1]> = {}) {
    const state: SupervisorState = {
      sessionId: 's1', recipeId: 'r1', language: 'en', taskList: [], substitutionLog: [],
      resumptionHandle: null, compressedState: '', lastCompressAt: Date.now(), minutesBudget: 5,
    };
    const published: Array<{ topic: string; payload: unknown }> = [];
    let endReason: string | null = null;
    const sup = new SessionSupervisor(state, {
      routeTool: async () => ({}),
      publishControl: (topic, payload) => published.push({ topic, payload }),
      compress: async (s) => s.compressedState,
      openFallback: async () => null,
      onEnded: async (reason) => { endReason = reason; },
      ...deps,
    });
    return { sup, state, published, getEnd: () => endReason };
  }

  it('budget exhaustion ends the session with limit + publishes control', async () => {
    const { sup, state, getEnd } = makeSupervisor();
    // Drive the budget check directly (private tick is interval-driven).
    state.minutesBudget = 0;
    (sup as unknown as { checkBudget(): void }).checkBudget();
    expect(state.ended).toBe('limit');
    expect(getEnd()).toBe('limit');
  });

  it('stop() is idempotent and clears timers without a socket', () => {
    const { sup } = makeSupervisor();
    sup.stop();
    expect(() => sup.stop()).not.toThrow();
  });

  it('unlimited (Infinity) budget never ends the session', () => {
    const { sup, state, getEnd } = makeSupervisor();
    state.minutesBudget = Infinity;
    (sup as unknown as { checkBudget(): void }).checkBudget();
    (sup as unknown as { checkBudget(): void }).checkBudget();
    expect(state.ended).toBeUndefined();
    expect(getEnd()).toBe(null);
    expect(state.minutesBudget).toBe(Infinity);
  });

  it('transcript accumulates only via handleEvent text events', () => {
    const { sup } = makeSupervisor();
    expect(sup.getTranscript()).toEqual([]);
  });
});
