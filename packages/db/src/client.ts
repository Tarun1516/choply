import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type DbClient = PostgresJsDatabase<typeof schema>;

/**
 * Create a Drizzle client bound to Neon Postgres (via the Neon pooler).
 * Pass a full `postgres://` connection string (env DATABASE_URL).
 * The API binds the end-user identity per request via `SET app.user_id`
 * (see apps/api/src/db.ts bindRlsUser) so Postgres RLS always evaluates
 * with real identity; the service role key is reserved for workers.
 */
export function createDbClient(connectionString: string): DbClient {
  const sql = postgres(connectionString, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false, // required for pooled connections incl. Neon
  });
  return drizzle(sql, { schema });
}
