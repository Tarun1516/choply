// Shared types for the memory layer. Kept separate so the test suite can
// import them without pulling zod schemas.

export interface MemoryEntry {
  id: string;
  category: 'cook_history' | 'preference' | 'session_summary' | 'dietary';
  text: string | null;
  recipeId: string | null;
  title: string | null;
  cookedAt: string; // ISO 8601
  source: 'session' | 'chat' | 'manual' | null;
  expiresAt: string | null;
}
