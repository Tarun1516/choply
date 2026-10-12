// MCP memory tools — proxies + descriptions.
import { memoryRecallSchema, memoryWriteSchema } from '@choply/ai';

export { memoryRecallSchema, memoryWriteSchema };
export const MEMORY_TOOL_DOCS = {
  'memory.recall': 'Recall a memory by partial clue (semantic + lexical + recency blend). Returns candidates with name + timestamp.',
  'memory.write': 'Write a memory entry (cook_history, preference, session_summary, dietary).',
} as const;
