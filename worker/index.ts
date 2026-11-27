import postgres from 'postgres';
import { createApp, runScheduled, type Db, type Env } from './app';

/** Explain what's wrong with DATABASE_URL in plain words, or null if it looks fine. */
export function checkDatabaseUrl(url: string | undefined): string | null {
  if (!url || !url.trim()) return 'DATABASE_URL is not set in Cloudflare (Settings → Variables and Secrets).';
  if (url !== url.trim() || /\s/.test(url)) return 'DATABASE_URL has a space or line break in it. Re-paste it as one line.';
  if (/[[\]]/.test(url)) return 'DATABASE_URL still has [ ] brackets. Replace [YOUR-PASSWORD], brackets included, with just your password.';
  if (/YOUR-PASSWORD/i.test(url)) return 'DATABASE_URL still says YOUR-PASSWORD. Put your real database password there.';
  if (!/^postgres(ql)?:\/\//.test(url)) return 'DATABASE_URL should start with postgresql:// (copy it from Supabase → Connect).';
  if ((url.match(/@/g) ?? []).length > 1) return 'Your database password contains @. Reset it in Supabase to letters and numbers only.';
  let u: URL;
  try { u = new URL(url); } catch {
    return 'DATABASE_URL can’t be read, usually because the password has symbols like # / ? %. Reset it to letters and numbers only.';
  }
  if (/supabase\.co$/.test(u.hostname) && u.port === '5432') return 'This is the Direct connection string. Use the Transaction pooler one (port 6543) from Supabase → Connect.';
  return null;
}

/** Turn a database error into a safe, plain-English hint (never echoes secrets). */
export function explainDbError(err: unknown): string {
  const m = String((err as any)?.message ?? err);
  if (/password authentication failed/i.test(m)) return 'Supabase rejected the password in DATABASE_URL. Check it, or reset it in Supabase → Project Settings → Database.';
  if (/tenant or user not found/i.test(m)) return 'Supabase doesn’t recognize the user in DATABASE_URL. Re-copy the Transaction pooler string; the user looks like postgres.abcd1234.';
  if (/timeout|ECONNREFUSED|ENOTFOUND|connect|network/i.test(m)) return 'Couldn’t reach the database host. Make sure DATABASE_URL is the Transaction pooler string (…pooler.supabase.com:6543).';
  if (/relation .* does not exist|function .* does not exist/i.test(m)) return 'Connected, but the tables are missing. Run supabase/setup_all.sql in the Supabase SQL Editor.';
  return 'Database error: ' + m.replace(/postgres(ql)?:\/\/\S+/g, '[hidden]').slice(0, 160);
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function connect(url: string) {
  // Supabase transaction pooler (port 6543) needs prepare: false.
  return postgres(url, { prepare: false, max: 5, fetch_types: false, connect_timeout: 10 });
}

function asDb(sql: ReturnType<typeof postgres>): Db {
  return { q: (text, params = []) => sql.unsafe(text, params as any[]) as any };
}

type RequestEnv = Env & { __db: Db };
const app = createApp((env) => (env as RequestEnv).__db, explainDbError);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS!.fetch(req);
    const dbUrl = env.HYPERDRIVE?.connectionString || env.DATABASE_URL;
    const problem = env.HYPERDRIVE ? null : checkDatabaseUrl(dbUrl);
    if (problem) return json({ error: 'db_config', hint: problem }, 500);
    let sql: ReturnType<typeof postgres>;
    try { sql = connect(dbUrl!); } catch (e) { return json({ error: 'db_config', hint: explainDbError(e) }, 500); }
    // One connection per request (Workers can't share sockets across requests); closed once the response is ready.
    try {
      return await app.fetch(req, { ...env, __db: asDb(sql) } as RequestEnv, ctx);
    } catch (e) {
      return json({ error: 'db_error', hint: explainDbError(e) }, 500);
    } finally {
      ctx.waitUntil(sql.end({ timeout: 5 }).catch(() => {}));
    }
  },
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    const dbUrl = env.HYPERDRIVE?.connectionString || env.DATABASE_URL;
    if (!env.HYPERDRIVE && checkDatabaseUrl(dbUrl)) return;
    const sql = connect(dbUrl!);
    ctx.waitUntil(
      runScheduled(asDb(sql), env.EVENT_SLUG || 'christie-jonathan')
        .catch((e) => console.error('cron', explainDbError(e)))
        .finally(() => sql.end({ timeout: 5 }).catch(() => {})),
    );
  },
};
