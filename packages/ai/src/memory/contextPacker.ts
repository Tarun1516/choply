// Sliding-window context packer (D3, FR-3.10).
// Gemini Live sessions die at ~10 min per WebSocket (D3 caps). To survive
// 2+ hour cooks we compress old turns into a summary, keep recent turns
// verbatim, and let the model continue seamlessly.
//
// Algorithm:
//   1. The full transcript is an ordered list of turns (user/assistant/tool).
//   2. Reserve the last `keepRecent` turns verbatim.
//   3. Older turns are summarized by a small LLM call (host supplies the
//      summary function). The summary is pinned in front.
//   4. Token budget: if the packed context still exceeds `maxTokens`, drop
//      oldest tool results first, then oldest user turns, then truncate
//      assistant turns from the middle.
//
// Pure logic — host wires the summary function and the tokenizer.

export interface ContextTurn {
  role: 'system' | 'user' | 'assistant' | 'tool';
  text: string;
  /** Approximate token count (host computes via its tokenizer). */
  tokens: number;
  ts: number;
}

export interface ContextPackOptions {
  /** Hard token budget (default 8000 for Gemini Live context window). */
  maxTokens?: number;
  /** Number of most-recent turns to keep verbatim (default 8). */
  keepRecent?: number;
  /** Approx characters per token (default 4 — works for English + Indic). */
  charsPerToken?: number;
}

export interface ContextPack {
  turns: ContextTurn[];
  droppedTurns: number;
  estimatedTokens: number;
}

export function estimateTokens(turn: ContextTurn, charsPerToken: number): number {
  if (turn.tokens > 0) return turn.tokens;
  return Math.ceil(turn.text.length / charsPerToken);
}

export function packContextWindow(turns: ContextTurn[], opts: ContextPackOptions = {}): ContextPack {
  const maxTokens = opts.maxTokens ?? 8000;
  const keepRecent = opts.keepRecent ?? 8;
  const charsPerToken = opts.charsPerToken ?? 4;
  if (turns.length === 0) return { turns: [], droppedTurns: 0, estimatedTokens: 0 };

  // 1) Always keep system prompt + recent turns verbatim.
  const system = turns.find((t) => t.role === 'system');
  const recent = turns.slice(-keepRecent);
  const older = turns.filter((t) => t !== system && !recent.includes(t));

  // 2) Compress older turns into a single summary turn. The host normally
  //    supplies a pre-computed summary; here we mark the slot for the
  //    caller to fill (text="[context_packed_summary]"). The caller replaces
  //    this turn's text after the LLM call.
  const summary: ContextTurn = {
    role: 'system',
    text: older.length > 0 ? '[context_packed_summary]' : '',
    tokens: 0,
    ts: older[0]?.ts ?? 0,
  };

  // 3) Compose the final order: system → summary → recent.
  const composed: ContextTurn[] = [];
  if (system) composed.push(system);
  if (summary.text) composed.push(summary);
  composed.push(...recent);

  // 4) Token-budget enforcement: drop oldest tool/user turns first, then
  //    truncate assistant turns from the middle if still over.
  let total = composed.reduce((s, t) => s + estimateTokens(t, charsPerToken), 0);
  const dropped: number[] = [];
  while (total > maxTokens) {
    // Find a turn to drop: lowest-priority role in the OLDEST non-system slot.
    const idx = composed.findIndex((t) => t.role !== 'system' && t !== summary);
    if (idx === -1) break;
    const removed = composed.splice(idx, 1)[0];
    if (removed) {
      total -= estimateTokens(removed, charsPerToken);
      dropped.push(removed.ts);
    } else {
      break;
    }
  }
  if (total > maxTokens) {
    // Final fallback: truncate the most recent assistant turn from the middle.
    const last = composed[composed.length - 1];
    if (last && last.role === 'assistant') {
      const allowed = Math.max(64, maxTokens - (total - estimateTokens(last, charsPerToken)));
      const allowedChars = allowed * charsPerToken;
      if (allowedChars < last.text.length) {
        const head = last.text.slice(0, Math.floor(allowedChars * 0.5));
        const tail = last.text.slice(-Math.floor(allowedChars * 0.3));
        last.text = `${head}\n…[truncated]…\n${tail}`;
        last.tokens = Math.ceil(last.text.length / charsPerToken);
        total = composed.reduce((s, t) => s + estimateTokens(t, charsPerToken), 0);
      }
    }
  }

  return { turns: composed, droppedTurns: dropped.length, estimatedTokens: total };
}
