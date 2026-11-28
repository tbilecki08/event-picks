// Local preview without Cloudflare or Supabase: in-memory Postgres (PGlite) + built frontend.
// Usage: npm run build && npx tsx scripts/local-server.ts [--demo]
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { createApp, type Db } from '../worker/app';

const pg = new PGlite();
await pg.exec(fs.readFileSync('supabase/001_schema.sql', 'utf8'));
await pg.exec(fs.readFileSync('supabase/002_seed.sql', 'utf8'));
const db: Db = { q: async (t, p = []) => (await pg.query(t, p as any[])).rows as any };

if (process.argv.includes('--demo')) {
  // 130 fake guests with random picks, half paid, some questions resolved
  const [e] = await db.q(`select id from events`);
  await db.q(`update events set payment_note = 'Zelle 555-555-0100 (Christie)' where id = $1`, [e.id]);
  const names = ['Mike R.', 'Aunt Linda', 'Grandpa Joe', 'Sofia', 'Marcus T.', 'Jenna', 'Tyler', 'Priya', 'Big Dave', 'Kat', 'Uncle Ray', 'Bea'];
  await db.q(`insert into guests (event_id, name, name_key, paid, joined_at)
              select $1, n, lower(n), i % 3 <> 0, now() - interval '2 days'
                from unnest($2::text[]) with ordinality as t(n, i)`, [e.id, names]);
  await db.q(`insert into guests (event_id, name, name_key, paid, joined_at)
              select $1, 'Guest ' || i, 'guest ' || i, i % 2 = 0, now() - interval '2 days' from generate_series(1, 118) i`, [e.id]);
  await db.q(`insert into picks (guest_id, question_id, option_id, numeric_value)
              select g.id, q.id,
                     (select o.id from options o where o.question_id = q.id order by random() * (o.sort + 1) limit 1),
                     case when q.type = 'numeric' then 14 + floor(random() * 20) end
                from guests g cross join questions q where random() < .93 or q.type = 'numeric'`);
  await db.q(`update events set lock_at = now() - interval '1 hour' where id = $1`, [e.id]);
  await db.q(`select materialize_locks($1)`, [e.id]);
  const qs = await db.q(`select id from questions where type <> 'numeric' order by sort limit 9`);
  for (const [i, q] of qs.entries()) {
    const [o] = await db.q(`select id from options where question_id = $1 order by locked_count ${i % 3 ? 'desc' : 'asc'} limit 1`, [q.id]);
    await db.q(`update questions set status='resolved', correct_option_id=$2, resolved_at = now() - make_interval(mins => $3) where id=$1`, [q.id, o.id, 60 - i * 5]);
  }
  // re-open two later questions to show "held open" items, and add some reports
  const later = await db.q(`select id from questions where type <> 'numeric' order by sort desc limit 2`);
  for (const q of later) await db.q(`select reopen_question($1, now() + interval '3 hours')`, [q.id]);
  await db.q(`insert into reports (guest_id, question_id, option_id)
              select g.id, q.id, (select id from options where question_id = q.id order by sort limit 1)
                from guests g, (select id from questions where status = 'locked' and type <> 'numeric' order by sort limit 2) q
               where random() < .1 on conflict do nothing`);
  console.log('demo data loaded');
}

const api = createApp(() => db);
const app = new Hono();
app.route('/', api as any);
app.use('/*', serveStatic({ root: './dist' }));
app.get('*', serveStatic({ path: './dist/index.html' }));
const port = Number(process.env.PORT ?? 8788);
serve({ fetch: (req) => app.fetch(req, { ADMIN_PASSCODE: process.env.ADMIN_PASSCODE ?? 'letmein', SESSION_SECRET: 'local' }), port });
console.log(`http://localhost:${port}  (admin passcode: letmein)`);
