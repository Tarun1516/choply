// Reader for the Discovery chat stream (POST /ai/chats/:id/messages).
//
// The route answers `text/event-stream` with frames {token|sources|proposal|
// error|done}; an off-topic ask comes back as plain JSON `{refused, reply}`.
// Three things this reader guarantees, because each of them was a live bug:
//
//  1. text already streamed is never lost — a dropped connection, a provider
//     error or a missing `done` returns the partial answer instead of throwing
//     it away.
//  2. a provider failure is surfaced as `error`, so the screen can show a real
//     message and offer a retry (the old code showed nothing at all).
//  3. the trailing frame is parsed. `buffer.split('\n\n').pop()` alone drops the
//     last event when the stream ends without a final blank line.

export interface ChatSourceCard {
  title: string;
  site: string;
  url: string;
}

export interface ChatProposalIngredient {
  name: string;
  quantity?: number | null;
  unit?: string | null;
}

export interface ChatProposalStep {
  position?: number;
  text: string;
}

export interface ChatProposal {
  id: string;
  recipe: {
    title?: string;
    summary?: string;
    servings?: number | null;
    /** The structured draft — present when the model produced one. */
    ingredients?: ChatProposalIngredient[];
    steps?: ChatProposalStep[];
  };
  citations?: ChatSourceCard[];
  aiCreated?: boolean;
  personalized?: boolean;
  reasons?: string[];
}

export interface ChatStreamHandlers {
  /** Called with the answer accumulated so far, for live rendering. */
  onToken?: (textSoFar: string) => void;
  onSources?: (cards: ChatSourceCard[]) => void;
  onProposal?: (proposal: ChatProposal) => void;
}

export interface ChatStreamResult {
  /** The assistant reply assembled from the stream ('' when none arrived). */
  text: string;
  /** Server id of the assistant message, when the stream reported `done`. */
  messageId?: string;
  /** Set when the turn was an off-topic refusal answered as JSON. */
  refusal?: string;
  /** Human message when the provider failed; `text` may still hold a partial. */
  error?: string;
}

interface Frame {
  type?: string;
  delta?: string;
  sourceCards?: ChatSourceCard[];
  proposal?: ChatProposal;
  messageId?: string;
  message?: string;
}

export async function readChatStream(
  res: Response,
  handlers: ChatStreamHandlers = {},
): Promise<ChatStreamResult> {
  if (!res.ok) {
    // An HTTP failure carries the API error envelope, not a stream. Surface its
    // message — "Request failed with status 500" tells a cook nothing.
    let message = `Choply could not be reached (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message);
  }

  const contentType = res.headers.get('content-type') ?? '';
  const state: ChatStreamResult = { text: '' };

  // FR-2.1: an off-topic ask is answered as plain JSON, not a stream.
  if (!contentType.includes('text/event-stream')) {
    try {
      const body = (await res.json()) as { refused?: boolean; reply?: string };
      if (body.refused && body.reply) {
        state.refusal = body.reply;
        state.text = body.reply;
      }
    } catch {
      state.error = 'Choply sent an unreadable response. Please try again.';
    }
    return state;
  }

  if (!res.body) {
    state.error = 'Choply sent an empty response. Please try again.';
    return state;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  const handleFrame = (frame: string) => {
    const line = frame.split('\n').find((l) => l.startsWith('data:'));
    if (!line) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    let event: Frame;
    try {
      event = JSON.parse(payload) as Frame;
    } catch {
      return; // a malformed frame is not worth failing the answer over
    }
    switch (event.type) {
      case 'token':
        if (event.delta) {
          state.text += event.delta;
          handlers.onToken?.(state.text);
        }
        break;
      case 'sources':
        if (event.sourceCards?.length) handlers.onSources?.(event.sourceCards);
        break;
      case 'proposal':
        if (event.proposal) handlers.onProposal?.(event.proposal);
        break;
      case 'error':
        state.error = event.message ?? 'Choply could not answer that. Please try again.';
        break;
      case 'done':
        if (event.messageId) state.messageId = event.messageId;
        finished = true;
        break;
      default:
        break;
    }
  };

  const drain = (flush: boolean) => {
    const frames = buffer.split('\n\n');
    // Keep the trailing fragment buffered until the stream actually ends.
    buffer = flush ? '' : (frames.pop() ?? '');
    for (const frame of frames) handleFrame(frame);
  };

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      drain(false);
    }
    // Flush whatever the server left without a trailing blank line.
    buffer += decoder.decode();
    drain(true);
  } catch (e) {
    // The connection dropped mid-answer: keep what arrived, and say so.
    state.error = state.text
      ? 'The answer was cut off — tap to ask again.'
      : `Choply could not be reached (${e instanceof Error ? e.message : 'network error'}).`;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }

  return state;
}
