// FR-11.1: embed a memory (text-embedding-3-large, 3072-d) → pgvector column.
import { task } from '@trigger.dev/sdk/v3';
import { eq, sql } from 'drizzle-orm';
import { memories } from '@choply/db';
import { db } from './_db';
import { embedText } from '../src/lib/gemini';

export const memoryEmbed = task({
  id: 'memory-embed',
  machine: 'small-1x',
  run: async (payload: { memoryId: string }) => {
    const d = db();
    const [memory] = await d
      .select({ id: memories.id, content: memories.content })
      .from(memories)
      .where(eq(memories.id, payload.memoryId));
    if (!memory) throw new Error(`memory ${payload.memoryId} not found`);

    const vector = await embedText(memory.content);
    const literal = `[${vector.join(',')}]`;
    await d.execute(sql`update memories set embedding = ${literal}::vector where id = ${payload.memoryId}::uuid`);
    return { dimensions: vector.length };
  },
});
