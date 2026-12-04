// Chat stream reader (lib/chatStream.ts).
//
// The bugs this pins are all "the reply vanished" bugs, and none of them are
// visible in a component test: text streamed but never committed, a provider
// error that arrived as model prose, an HTTP failure that read as an empty
// answer, and the final frame being dropped because the stream did not end with
// a blank line.
import { describe, it, expect } from 'vitest';
import { readChatStream } from '../lib/chatStream';

/** Build an SSE Response from a list of frames. */
function sse(frames: string[], contentType = 'text/event-stream'): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': contentType } });
}

const token = (text: string) => `data: ${JSON.stringify({ type: 'token', delta: text })}\n\n`;

describe('readChatStream', () => {
  it('accumulates tokens and reports the message id from `done`', async () => {
    const seen: string[] = [];
    const result = await readChatStream(
      sse([token('Sauté the '), token('paneer.'), `data: ${JSON.stringify({ type: 'done', messageId: 'm-1' })}\n\n`]),
      { onToken: (text) => seen.push(text) },
    );
    expect(result.text).toBe('Sauté the paneer.');
    expect(result.messageId).toBe('m-1');
    expect(result.error).toBeUndefined();
    // The screen renders the live text, so the callback must see it grow.
    expect(seen[0]).toBe('Sauté the ');
    expect(seen.at(-1)).toBe('Sauté the paneer.');
  });

  it('keeps the trailing frame when the stream ends without a blank line', async () => {
    const result = await readChatStream(
      sse([token('Half an '), `data: ${JSON.stringify({ type: 'token', delta: 'answer' })}`]),
    );
    expect(result.text).toBe('Half an answer');
  });

  it('surfaces a provider failure as a human error and keeps partial text', async () => {
    const failure = "Choply has hit the AI service's usage limit. Please try again in a minute.";
    const result = await readChatStream(
      sse([
        token('Here is a start'),
        `data: ${JSON.stringify({ type: 'error', message: failure })}\n\n`,
      ]),
    );
    expect(result.error).toContain('usage limit');
    // The partial answer is still an answer — losing it was the old bug.
    expect(result.text).toBe('Here is a start');
  });

  it('reports sources and proposals as they arrive', async () => {
    const cards: Array<{ title: string }> = [];
    let proposalId = '';
    await readChatStream(
      sse([
        token('Grounded answer'),
        `data: ${JSON.stringify({ type: 'sources', sourceCards: [{ title: 'Serious Eats', site: 'seriouseats.com', url: 'https://seriouseats.com/x' }] })}\n\n`,
        `data: ${JSON.stringify({ type: 'proposal', proposal: { id: 'p-9', recipe: { title: 'Paneer Bhurji' } } })}\n\n`,
      ]),
      {
        onSources: (c) => cards.push(...c),
        onProposal: (p) => {
          proposalId = p.id;
        },
      },
    );
    expect(cards).toHaveLength(1);
    expect(proposalId).toBe('p-9');
  });

  it('reads the off-topic refusal answered as plain JSON', async () => {
    const res = new Response(JSON.stringify({ refused: true, reply: 'Ask me about food!' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    const result = await readChatStream(res);
    expect(result.refusal).toBe('Ask me about food!');
    expect(result.text).toBe('Ask me about food!');
  });

  it('throws the API error message on an HTTP failure instead of an empty answer', async () => {
    const res = new Response(
      JSON.stringify({ error: { code: 'INTERNAL', message: 'Database unavailable' } }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
    await expect(readChatStream(res)).rejects.toThrow('Database unavailable');
  });

  it('never resolves silently when the stream carried nothing at all', async () => {
    const result = await readChatStream(sse([]));
    expect(result.text).toBe('');
    // The screen turns this into t('ai.replyEmpty'); the reader's job is only to
    // avoid inventing text.
    expect(result.error).toBeUndefined();
  });
});
