import { createDbClient } from '@choply/db';

/** Shared DB handle for jobs — service role, DATABASE_URL only (workers are RLS-exempt). */
export function db() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL not set');
  return createDbClient(url);
}