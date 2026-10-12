// Realtime message types — docs/06-API-Specification.md §3.
// LiveKit data channel (choply.control) + Supabase Realtime payloads.

// ── LiveKit data channel: server → client ──
export type ServerToClientMsg =
  | { type: 'task.update'; task: { id: string; position: number; kind: string; label: string; status: string; timerMinutes?: number } }
  | { type: 'timer.set'; timer: { id: string; label: string; endsAt: string } }
  | { type: 'timer.done'; timerId: string }
  | { type: 'subtitle'; text: string; final: boolean; locale: string }
  | { type: 'replan'; substitution: { from: string; to: string }; affectedTaskIds: string[] }
  | { type: 'vision.flag'; kind: 'off_path'; message: string }
  | { type: 'session.ending'; reason: 'auto' | 'user' | 'error' | 'limit' }
  | { type: 'resumption'; token: string };

// ── LiveKit data channel: client → server ──
export type ClientToServerMsg =
  | { type: 'task.manual'; taskId: string; status: 'done' | 'skipped' | 'active' }
  | { type: 'user.text'; text: string }
  | { type: 'barge_in' }
  | { type: 'glance'; taskId: string; ts: number; jpegB64: string; w: number; h: number; trigger: 'AUTO' | 'REQUESTED' | 'USER' };

// ── Supabase Realtime channel payloads (camelCase) ──
export type RealtimeChannel =
  | `pantry:${string}`
  | `calendar:${string}`
  | `partner:${string}`
  | `inbox:${string}`
  | `cook:${string}`;