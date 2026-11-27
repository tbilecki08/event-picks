import postgres from 'postgres';
import { createApp, runScheduled, type Db, type Env } from './app';

function connect(env: Env) {
  const url = env.HYPERDRIVE?.connectionString || env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  // Supabase transaction pooler (port 6543) needs prepare: false.
  return postgres(url, { prepare: false, max: 5, fetch_types: false, connect_timeout: 10 });
}

function asDb(sql: ReturnType<typeof postgres>): Db {
  return { q: (text, params = []) => sql.unsafe(text, params as any[]) as any };
}

type RequestEnv = Env & { __db: Db };
const app = createApp((env) => (env as RequestEnv).__db);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS!.fetch(req);
    // One connection per request (Workers can't share sockets across requests);
    // closed once the response is ready.
    const sql = connect(env);
    try {
      return await app.fetch(req, { ...env, __db: asDb(sql) } as RequestEnv, ctx);
    } finally {
      ctx.waitUntil(sql.end({ timeout: 5 }));
    }
  },
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    const sql = connect(env);
    ctx.waitUntil(
      runScheduled(asDb(sql), env.EVENT_SLUG || 'christie-jonathan').finally(() => sql.end({ timeout: 5 })),
    );
  },
};
