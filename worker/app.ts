import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  rankRows, computePayout, normalizeName, nameKey, splitFullName, shortName, fullNameOf, toCsv,
  type BoardRow, type PayoutMode,
} from './logic';

// ---------------------------------------------------------------- types
export interface Db {
  q<T = any>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Env {
  DATABASE_URL?: string;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
  EVENT_SLUG?: string;
  ASSETS?: { fetch: (r: Request) => Promise<Response> };
  HYPERDRIVE?: { connectionString: string };
}

export interface EventRow {
  id: string;
  slug: string;
  couple_names: string;
  wedding_date: string | Date | null;
  timezone: string;
  buy_in_cents: number;
  payment_note: string;
  payout_mode: PayoutMode;
  payout_split: number[];
  prize_paid_only: boolean;
  couple_cut_pct: number;
  gifts_on: boolean;
  fund_note: string;
  fun_only: boolean;
  prize_note: string;
  theme: string;
  apple_pay_phone: string;
  pay_message: string;
  zelle_qr_at: string | Date | null;
  allow_fun_play: boolean;
  lock_at: string | Date | null;
  tiebreaker_question_id: string | null;
  reveal_at?: string | Date | null;
}

type Vars = { db: Db; event: EventRow; guest?: { id: string; name: string } };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const GUEST_COOKIE = 'pb_guest';
const ADMIN_COOKIE = 'pb_admin';
const QUESTION_TYPES = ['yes_no', 'over_under', 'multiple_choice', 'numeric'] as const;

// ---------------------------------------------------------------- crypto helpers
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256(s: string) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}
async function hmac(secret: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
function randomToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function sessionSecret(env: Env) {
  return env.SESSION_SECRET || (await sha256('pb-session:' + (env.ADMIN_PASSCODE ?? '')));
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---------------------------------------------------------------- small helpers
const isUuid = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const ip = (c: C) => c.req.header('cf-connecting-ip') ?? 'local';
const secureCookies = (c: C) => new URL(c.req.url).protocol === 'https:';

async function body(c: C): Promise<any> {
  try { return await c.req.json(); } catch { return {}; }
}

/** Returns true if this key is over its limit (and records the hit when not). */
async function rateLimited(db: Db, key: string, max: number, windowSec: number, record = true) {
  const [{ n }] = await db.q<{ n: number }>(
    `select count(*)::int as n from rate_hits where key = $1 and created_at > now() - make_interval(secs => $2)`,
    [key, windowSec],
  );
  if (n >= max) return true;
  if (record) await db.q(`insert into rate_hits (key) values ($1)`, [key]);
  return false;
}

async function audit(db: Db, eventId: string, action: string, detail: Record<string, unknown> = {}) {
  // ::text::jsonb: send JSON as plain text so the driver doesn't JSON-encode it a second time.
  await db.q(`insert into audit_log (event_id, action, detail) values ($1, $2, $3::text::jsonb)`, [
    eventId, action, JSON.stringify(detail),
  ]);
}

/** payout_split may arrive as a JSON array, or as text from older saves; always return three numbers. */
function splitOf(v: unknown): number[] {
  let x: unknown = v;
  for (let i = 0; i < 2 && typeof x === 'string'; i++) { try { x = JSON.parse(x); } catch { break; } }
  return Array.isArray(x) && x.length === 3 ? x.map(Number) : [60, 30, 10];
}

async function loadEvent(db: Db, slug: string): Promise<EventRow | null> {
  const [e] = await db.q<EventRow>(`select * from events where slug = $1`, [slug]);
  if (!e) return null;
  e.buy_in_cents = Number(e.buy_in_cents);
  // The couple never takes a percentage of the pot (winners may choose to donate instead).
  e.couple_cut_pct = 0;
  e.fun_only = e.fun_only === true;
  if (e.fun_only) {
    // For fun only: no money in the game at all.
    e.buy_in_cents = 0;
    e.couple_cut_pct = 0;
    e.prize_paid_only = false;
    e.apple_pay_phone = '';
    e.zelle_qr_at = null;
  }
  if (e.wedding_date instanceof Date) e.wedding_date = e.wedding_date.toISOString().slice(0, 10);
  e.payout_split = splitOf(e.payout_split);
  return e;
}

/** Bring an existing database up to date (columns added after the first setup). Runs once per isolate. */
let schemaChecked = false;
/** Tests only: behave like a freshly started server instance. */
export function resetSchemaCheck() { schemaChecked = false; }
async function ensureSchema(db: Db) {
  if (schemaChecked) return;
  const [{ n }] = await db.q<{ n: number }>(
    `select count(*)::int as n from information_schema.columns
      where table_schema = 'public'
        and ((table_name = 'guests' and column_name in ('pin_hash', 'hidden_on_tv', 'paid_claimed_at', 'paid_method', 'paid_claim_rejected_at', 'paid_note', 'first_name', 'last_name', 'for_fun', 'fun_locked'))
          or (table_name = 'events' and column_name in ('reveal_at', 'couple_cut_pct', 'gifts_on', 'fund_note', 'fun_only', 'prize_note', 'theme', 'apple_pay_phone', 'pay_message', 'zelle_qr_at', 'ready_at', 'allow_fun_play')))`,
  );
  const [{ g }] = await db.q<{ g: boolean }>(
    `select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'gifts' and column_name = 'kind') as g`,
  );
  const [{ hasIssues }] = await db.q<{ hasIssues: boolean }>(`select to_regclass('public.issues') is not null as "hasIssues"`);
    if (n < 22 || !g || !hasIssues) {
    await db.q(`alter table guests add column if not exists pin_hash text`);
    await db.q(`alter table guests add column if not exists hidden_on_tv boolean not null default false`);
    await db.q(`alter table guests add column if not exists paid_claimed_at timestamptz`);
    await db.q(`alter table guests add column if not exists paid_method text`);
    await db.q(`alter table guests add column if not exists paid_claim_rejected_at timestamptz`);
    await db.q(`alter table guests add column if not exists paid_note text`);
    await db.q(`alter table guests add column if not exists first_name text`);
    await db.q(`alter table guests add column if not exists last_name text`);
    await db.q(`alter table guests add column if not exists for_fun boolean not null default false`);
    await db.q(`alter table guests add column if not exists fun_locked boolean not null default false`);
    await db.q(`alter table events add column if not exists allow_fun_play boolean not null default true`);
    await db.q(`alter table events add column if not exists reveal_at timestamptz`);
    await db.q(`alter table events add column if not exists couple_cut_pct numeric not null default 0`);
    await db.q(`alter table events add column if not exists gifts_on boolean not null default false`);
    await db.q(`alter table events add column if not exists fund_note text not null default ''`);
    await db.q(`alter table events add column if not exists fun_only boolean not null default false`);
    await db.q(`alter table events add column if not exists prize_note text not null default ''`);
    await db.q(`alter table events add column if not exists theme text not null default 'speakeasy'`);
    await db.q(`alter table events add column if not exists apple_pay_phone text not null default ''`);
    await db.q(`alter table events add column if not exists pay_message text not null default ''`);
    await db.q(`alter table events add column if not exists zelle_qr_at timestamptz`);
    await db.q(`alter table events add column if not exists ready_at timestamptz`);
    await db.q(`create table if not exists issues (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid references guests(id) on delete cascade,
  name text not null default '',
  message text not null,
  page text not null default '',
  device text not null default '',
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
)`);
    await db.q(`create index if not exists issues_event_idx on issues (event_id, created_at desc)`);
    await db.q(`alter table issues enable row level security`);
    await db.q(`create table if not exists event_images (
  event_id uuid not null references events(id) on delete cascade,
  kind text not null,
  mime text not null,
  data text not null,
  updated_at timestamptz not null default now(),
  primary key (event_id, kind)
)`);
    await db.q(`alter table event_images enable row level security`);
    for (const stmt of `create table if not exists gifts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  guest_id uuid references guests(id) on delete cascade,
  name text not null,
  amount_cents int not null check (amount_cents > 0),
  status text not null default 'pledged' check (status in ('pledged','received')),
  received_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists gifts_event_idx on gifts(event_id);
alter table gifts enable row level security;`.split(';').map((x) => x.trim()).filter(Boolean)) await db.q(stmt);
    await db.q(`alter table gifts add column if not exists kind text not null default 'gift'`);
  }
  // Repair JSON values that an earlier version saved as text-inside-JSON.
  await db.q(`update events set payout_split = (payout_split #>> '{}')::jsonb where jsonb_typeof(payout_split) = 'string'`);
  await db.q(`update audit_log set detail = (detail #>> '{}')::jsonb where jsonb_typeof(detail) = 'string'`);
  schemaChecked = true;
}

async function materialize(db: Db, eventId: string) {
  await db.q(`select materialize_locks($1)`, [eventId]);
}

export const DEFAULT_PAY_MESSAGE = 'Hi! Here is my {amount} buy-in for the wedding picks game. My name in the game: {name}';

/** "(555) 123-4567" -> "+15551234567"; keeps an explicit +country code. */
export function normalizePhone(v: string) {
  const t = String(v ?? '').trim();
  if (!t) return '';
  const digits = t.replace(/\D/g, '');
  if (t.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? '+' + digits : null;
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  return null;
}

function publicEvent(e: EventRow) {
  return {
    couple_names: e.couple_names,
    wedding_date: e.wedding_date,
    timezone: e.timezone,
    buy_in_cents: e.buy_in_cents,
    payment_note: e.payment_note,
    payout_mode: e.payout_mode,
    payout_split: e.payout_split,
    prize_paid_only: e.prize_paid_only,
    couple_cut_pct: e.couple_cut_pct,
    gifts_on: e.gifts_on === true,
    fund_note: e.fund_note ?? '',
    fun_only: e.fun_only === true,
    prize_note: e.prize_note ?? '',
    theme: e.theme || 'speakeasy',
    apple_pay_phone: e.apple_pay_phone ?? '',
    allow_fun_play: e.fun_only ? false : e.allow_fun_play !== false,
    pay_message: e.pay_message || DEFAULT_PAY_MESSAGE,
    zelle_qr_at: e.zelle_qr_at ?? null,
    lock_at: e.lock_at,
    tiebreaker_question_id: e.tiebreaker_question_id,
  };
}

// ---------------------------------------------------------------- board (shared by /live and /tv)
async function buildBoard(db: Db, e: EventRow) {
  await materialize(db, e.id);
  const [rows, qs, opts, hiddenRows] = await Promise.all([
    db.q<BoardRow>(`select * from leaderboard($1)`, [e.id]),
    db.q(
      `select id, category, prompt, type, sort, weight, status, locks_at, locked_at, resolved_at,
              correct_option_id, numeric_actual
         from questions where event_id = $1 and status <> 'draft' order by min(sort) over (partition by category), sort, created_at`,
      [e.id],
    ),
    db.q(
      `select o.id, o.question_id, o.label, o.sort, o.locked_count, o.locked_points
         from options o join questions q on q.id = o.question_id
        where q.event_id = $1 and q.status <> 'draft' order by o.sort`,
      [e.id],
    ),
    db.q<{ id: string }>(`select id from guests where event_id = $1 and hidden_on_tv`, [e.id]),
  ]);
  // A for-fun guest the admin marks paid counts as a buy-in player; un-marking puts them back to "for fun".
  const funRows = await db.q<{ id: string }>(`select id from guests where event_id = $1 and for_fun and not paid`, [e.id]);
  const forFun = new Set(funRows.map((r) => r.id));
  if (!e.fun_only) for (const r of rows) r.for_fun = forFun.has(r.guest_id);
  const fundGifts = await giftTotals(db, e.id);

  const hidden = new Set(hiddenRows.map((h) => h.id));
  const publicName = (id: string, name: string) => (hidden.has(id) ? 'Hidden guest' : name);
  const tbq = qs.find((q: any) => q.id === e.tiebreaker_question_id);
  const actual = tbq && tbq.status === 'resolved' && tbq.numeric_actual != null ? Number(tbq.numeric_actual) : null;
  const ranked = rankRows(rows, actual, e.prize_paid_only, e.lock_at);
  const payout = e.fun_only ? funPayout(ranked, actual != null) : computePayout(ranked, {
    mode: e.payout_mode,
    buyInCents: e.buy_in_cents,
    split: e.payout_split,
    tiebreakerKnown: actual != null,
    couplePct: e.couple_cut_pct,
  });
  const byQ = new Map<string, any[]>();
  for (const o of opts) {
    if (!byQ.has(o.question_id)) byQ.set(o.question_id, []);
    byQ.get(o.question_id)!.push(o);
  }
  const feed = qs.map((q: any) => {
    const os = byQ.get(q.id) ?? [];
    const correct = os.find((o) => o.id === q.correct_option_id);
    const total = os.reduce((s, o) => s + Number(o.locked_count ?? 0), 0);
    return {
      id: q.id,
      category: q.category,
      prompt: q.prompt,
      type: q.type,
      status: q.status,
      weight: Number(q.weight),
      resolved_at: q.resolved_at,
      correct_option_id: q.status === 'resolved' ? q.correct_option_id : null,
      correct_label: q.status === 'resolved' ? correct?.label ?? null : null,
      correct_points: q.status === 'resolved' ? correct?.locked_points ?? null : null,
      correct_share: q.status === 'resolved' && correct && total ? Number(correct.locked_count) / total : null,
      correct_count: q.status === 'resolved' && correct ? Number(correct.locked_count ?? 0) : null,
      numeric_actual: q.status === 'resolved' && q.type === 'numeric' ? Number(q.numeric_actual) : null,
    };
  });
  const recent = feed
    .filter((f) => f.status === 'resolved' && f.type !== 'numeric')
    .sort((a, b) => new Date(b.resolved_at).getTime() - new Date(a.resolved_at).getTime())
    .slice(0, 6);
  return {
    event: publicEvent(e),
    now: new Date().toISOString(),
    tiebreaker_actual: actual,
    guests: ranked.length,
    paid_guests: ranked.filter((r) => r.paid).length,
    pot_cents: payout.pot_cents,
    payout: { ...payout, winners: payout.winners.map((w) => ({ ...w, name: publicName(w.guest_id, w.name) })) },
    reveal: e.reveal_at != null,
    fund: {
      pot_share_cents: payout.couple_cents,
      gifts_cents: fundGifts.received_cents,
      gift_count: fundGifts.received_count,
      total_cents: payout.couple_cents + fundGifts.received_cents,
    },
    leaderboard: ranked.map((r) => ({
      guest_id: r.guest_id, name: publicName(r.guest_id, r.name), points: r.points, correct: r.correct,
      rank: r.rank, rank_label: r.rank_label, tied: r.tied, eligible: r.eligible, hidden: hidden.has(r.guest_id),
      for_fun: Boolean(r.for_fun),
    })),
    feed,
    recent,
  };
}

async function giftTotals(db: Db, eventId: string) {
  const [r] = await db.q<{ received_cents: number; received_count: number; pledged_cents: number; pledged_count: number }>(
    `select coalesce(sum(amount_cents) filter (where status = 'received'), 0)::int as received_cents,
            (count(*) filter (where status = 'received'))::int as received_count,
            coalesce(sum(amount_cents) filter (where status = 'pledged'), 0)::int as pledged_cents,
            (count(*) filter (where status = 'pledged'))::int as pledged_count
       from gifts where event_id = $1`,
    [eventId],
  );
  return r;
}

/** For-fun-only: the champion(s) are everyone at rank 1; no money. */
function funPayout(ranked: ReturnType<typeof rankRows>, tiebreakerKnown: boolean) {
  const top = ranked.filter((r) => r.rank === 1);
  return {
    mode: 'winner_takes_all' as PayoutMode,
    pot_cents: 0, couple_cents: 0, prize_cents: 0,
    provisional: !tiebreakerKnown && top.length > 1,
    winners: top.map((r) => ({ guest_id: r.guest_id, name: r.name, place: 1, amount_cents: 0 })),
  };
}

// Short in-memory cache so 130 phones polling the board don't each hit the database.
let boardCache: { key: string; at: number; data: unknown } | null = null;
export function clearBoardCache() { boardCache = null; }

// ---------------------------------------------------------------- app
export function createApp(
  getDb: (env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) => Db,
  explain: (err: unknown) => string = () => 'Unexpected server error.',
) {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>();

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'server_error', hint: explain(err) }, 500);
  });

  app.use('/api/*', async (c, next) => {
    const exec = (() => { try { return c.executionCtx; } catch { return { waitUntil() {} }; } })();
    const db = getDb(c.env, exec as any);
    await ensureSchema(db);
    const event = await loadEvent(db, c.env.EVENT_SLUG || 'christie-jonathan');
    if (!event) return c.json({ error: 'event_not_found' }, 500);
    c.set('db', db);
    c.set('event', event);
    c.header('Cache-Control', 'no-store');
    await next();
  });

  // ---------------- guest auth
  /**
   * Public names: "First L" unless two guests would share it, then their full names.
   * Guests from before first/last names keep the name they joined with.
   */
  async function refreshPublicNames(db: Db, eventId: string) {
    await db.q(
      `with base as (
         select id, first_name, last_name,
                case when first_name is null or last_name is null then name
                     else first_name || ' ' || upper(left(last_name, 1)) end as short
           from guests where event_id = $1),
       dup as (select lower(short) as k, count(*) as n from base group by 1),
       want as (
         select b.id, case when b.first_name is null or b.last_name is null then null
                           when d.n > 1 then b.first_name || ' ' || b.last_name
                           else b.short end as name
           from base b join dup d on d.k = lower(b.short))
       update guests g set name = w.name
         from want w where g.id = w.id and w.name is not null and g.name is distinct from w.name`,
      [eventId],
    );
  }

  async function currentGuest(c: C) {
    const token = c.req.header('x-guest-token') || getCookie(c, GUEST_COOKIE);
    if (!token || token.length > 200) return null;
    const [g] = await c.var.db.q<{ id: string; name: string }>(
      `select g.id, g.name from guest_sessions s join guests g on g.id = s.guest_id
        where s.token_hash = $1 and g.event_id = $2`,
      [await sha256(token), c.var.event.id],
    );
    return g ?? null;
  }
  const requireGuest = async (c: C, next: () => Promise<void>) => {
    const g = await currentGuest(c);
    if (!g) return c.json({ error: 'not_joined' }, 401);
    c.set('guest', g);
    await next();
  };

  // ---------------- admin auth
  async function isAdmin(c: C) {
    const v = getCookie(c, ADMIN_COOKIE);
    if (!v) return false;
    const [exp, sig] = v.split('.');
    if (!exp || !sig || Number(exp) < Date.now()) return false;
    const want = await hmac(await sessionSecret(c.env), `admin.${exp}`);
    return safeEqual(sig, want);
  }
  const requireAdmin = async (c: C, next: () => Promise<void>) => {
    if (!(await isAdmin(c))) return c.json({ error: 'admin_required' }, 401);
    await next();
  };

  // ================================================================ public
  app.get('/api/event', async (c) => {
    const e = c.var.event;
    const [{ paid, guests }] = await c.var.db.q(
      `select count(*) filter (where paid)::int as paid, count(*)::int as guests from guests where event_id = $1`,
      [e.id],
    );
    const pot = paid * e.buy_in_cents;
    const gifts = await giftTotals(c.var.db, e.id);
    const share = Math.round((pot * Math.min(100, Math.max(0, e.couple_cut_pct))) / 100);
    return c.json({ event: publicEvent(e), pot_cents: pot, fund_cents: share + gifts.received_cents, guests, reveal: e.reveal_at != null, now: new Date().toISOString() });
  });

  // "Report a problem": signed-in guests are logged under their name; others type a name.
  app.post('/api/issues', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    const message = String(b.message ?? '').trim().slice(0, 500);
    if (message.length < 3) return c.json({ error: 'write_a_short_message' }, 400);
    const g = await currentGuest(c);
    const name = g ? g.name : String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (await rateLimited(db, `issue:${g?.id ?? ip(c)}`, 5, 15 * 60)) return c.json({ error: 'too_many_reports' }, 429);
    const page = String(b.page ?? '').slice(0, 60);
    const device = String(c.req.header('user-agent') ?? '').slice(0, 200);
    await db.q(
      `insert into issues (event_id, guest_id, name, message, page, device) values ($1, $2, $3, $4, $5, $6)`,
      [e.id, g?.id ?? null, name, message, page, device],
    );
    return c.json({ ok: true });
  });

  app.get('/api/pay/zelle-qr', async (c) => {
    if (c.var.event.fun_only) return c.json({ error: 'not_found' }, 404);
    const [img] = await c.var.db.q<{ mime: string; data: string }>(
      `select mime, data from event_images where event_id = $1 and kind = 'zelle_qr'`, [c.var.event.id]);
    if (!img) return c.json({ error: 'not_found' }, 404);
    const bin = Uint8Array.from(atob(img.data), (ch) => ch.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': img.mime, 'cache-control': 'public, max-age=300' } });
  });

  app.get('/api/board', async (c) => {
    const e = c.var.event;
    const now = Date.now();
    if (boardCache && boardCache.key === e.id && now - boardCache.at < 2500) return c.json(boardCache.data);
    const data = await buildBoard(c.var.db, e);
    boardCache = { key: e.id, at: now, data };
    return c.json(data);
  });

  // ================================================================ guests
  const pinHash = async (env: Env, guestId: string, pin: string) => hmac(await sessionSecret(env), `pin:${guestId}:${pin}`);
  const validPin = (p: unknown): p is string => typeof p === 'string' && /^\d{4}$/.test(p);

  app.post('/api/join', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    const full = splitFullName(b);
    if (!full) return c.json({ error: 'need_first_and_last_name' }, 400);
    const fullName = fullNameOf(full);
    // Generous: a whole venue may share one IP address.
    if (await rateLimited(db, `join:${ip(c)}`, 300, 600)) return c.json({ error: 'slow_down' }, 429);

    let [g] = await db.q<{ id: string; name: string; pin_hash: string | null }>(
      `select id, name, pin_hash from guests where event_id = $1 and name_key = $2`, [e.id, nameKey(fullName)],
    );
    if (g && !b.resume) return c.json({ exists: true, name: g.name, first_name: full.first, last_name: full.last, has_pin: Boolean(g.pin_hash) });

    if (g) {
      // Signing back in on another phone: the PIN proves it's really them.
      const failKey = `pin-fail:${g.id}`;
      if (g.pin_hash) {
        if (await rateLimited(db, failKey, 8, 900, false)) return c.json({ error: 'too_many_pin_tries' }, 429);
        if (!validPin(b.pin) || !safeEqual(await pinHash(c.env, g.id, b.pin), g.pin_hash)) {
          await db.q(`insert into rate_hits (key) values ($1)`, [failKey]);
          return c.json({ error: 'wrong_pin' }, 401);
        }
      } else {
        // Joined before PINs existed (or the admin reset it): set one now.
        if (!validPin(b.pin)) return c.json({ error: 'pin_required' }, 400);
        await db.q(`update guests set pin_hash = $2 where id = $1`, [g.id, await pinHash(c.env, g.id, b.pin)]);
        await audit(db, e.id, 'guest_pin_set', { id: g.id, name: g.name });
      }
    } else {
      if (!validPin(b.pin)) return c.json({ error: 'pin_required' }, 400);
      const ins = await db.q<{ id: string; name: string }>(
        `insert into guests (event_id, name, name_key, first_name, last_name, for_fun) values ($1, $2, $3, $4, $5, $6)
         on conflict (event_id, name_key) do nothing returning id, name`,
        [e.id, shortName(full.first, full.last), nameKey(fullName), full.last ? full.first : null, full.last || null,
         b.for_fun === true && !e.fun_only && e.allow_fun_play !== false],
      );
      if (!ins[0]) return c.json({ exists: true, name: fullName, first_name: full.first, last_name: full.last, has_pin: true });
      await db.q(`update guests set pin_hash = $2 where id = $1`, [ins[0].id, await pinHash(c.env, ins[0].id, b.pin)]);
      await refreshPublicNames(db, e.id);
      const [now] = await db.q<{ name: string }>(`select name from guests where id = $1`, [ins[0].id]);
      g = { ...ins[0], name: now.name, pin_hash: 'set' };
    }
    const token = randomToken();
    await db.q(`insert into guest_sessions (token_hash, guest_id) values ($1, $2)`, [await sha256(token), g.id]);
    clearBoardCache();
    setCookie(c, GUEST_COOKIE, token, {
      httpOnly: true, secure: secureCookies(c), sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 24 * 60,
    });
    return c.json({ guest: { id: g.id, name: g.name }, token });
  });

  app.get('/api/me', async (c) => {
    const g = await currentGuest(c);
    if (!g) return c.json({ error: 'not_joined' }, 401);
    const [n] = await c.var.db.q<{ full_name: string }>(
      `select coalesce(first_name || ' ' || last_name, name) as full_name from guests where id = $1`, [g.id]);
    return c.json({ guest: { ...g, full_name: n?.full_name ?? g.name, ...(await payStatus(c.var.db, g.id)) } });
  });

  async function payStatus(db: Db, guestId: string) {
    const [r] = await db.q<{ paid: boolean; paid_claimed_at: string | null; paid_method: string | null; paid_note: string | null; paid_claim_rejected_at: string | null; for_fun: boolean; fun_locked: boolean }>(
      `select paid, paid_claimed_at, paid_method, paid_note, paid_claim_rejected_at, for_fun, fun_locked from guests where id = $1`, [guestId]);
    return r;
  }

  // Guest says "I've sent my buy-in". The admin confirms it (or says not received) on the Guests tab.
  app.post('/api/me/paid-claim', requireGuest, async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const g = c.var.guest!;
    if (e.fun_only) return c.json({ error: 'no_buy_in' }, 400);
    const b = await body(c);
    const method = ['zelle', 'apple_cash', 'other'].includes(b.method) ? b.method : 'other';
    // "Other": the guest says how (e.g. "cash to Christie's mom") so the admin knows where to look.
    const note = method === 'other' ? String(b.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 100) : '';
    if (method === 'other' && !note) return c.json({ error: 'say_how_you_paid' }, 400);
    const [me] = await db.q<{ for_fun: boolean; fun_locked: boolean }>(`select for_fun, fun_locked from guests where id = $1`, [g.id]);
    if (me?.fun_locked) return c.json({ error: 'fun_only_guest' }, 403);
    if (me?.for_fun && (await picksClosed(db, e))) return c.json({ error: 'picks_locked' }, 409);
    await db.q(
      `update guests set paid_claimed_at = now(), paid_method = $2, paid_note = nullif($3, ''), paid_claim_rejected_at = null,
              for_fun = false
        where id = $1 and not paid`,
      [g.id, method, note],
    );
    await audit(db, e.id, 'guest_claimed_paid', { id: g.id, name: g.name, method, note: note || undefined });
    return c.json({ ok: true, ...(await payStatus(db, g.id)) });
  });
  /** True once picks are closed: the global lock time has passed or no question is still open. */
  async function picksClosed(db: Db, e: EventRow) {
    if (e.lock_at && Date.now() >= new Date(e.lock_at).getTime()) return true;
    const [{ n }] = await db.q<{ n: number }>(`select count(*)::int as n from questions where event_id = $1 and status = 'open'`, [e.id]);
    return n === 0;
  }

  // Guest chooses to play free, just for fun (can't win money), or switches back to buying in.
  // Switching from fun to buy-in is only allowed before picks lock (no buying in once results are coming in).
  app.post('/api/me/mode', requireGuest, async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const g = c.var.guest!;
    const b = await body(c);
    const forFun = b.for_fun === true;
    if (e.fun_only) return c.json({ error: 'no_buy_in' }, 400);
    if (forFun && e.allow_fun_play === false) return c.json({ error: 'fun_play_off' }, 400);
    const [cur] = await db.q<{ paid: boolean; fun_locked: boolean }>(`select paid, fun_locked from guests where id = $1`, [g.id]);
    if (!forFun && cur?.fun_locked) return c.json({ error: 'fun_only_guest' }, 403);
    if (forFun && cur?.paid) return c.json({ error: 'already_paid' }, 409);
    if (!forFun && (await picksClosed(db, e))) return c.json({ error: 'picks_locked' }, 409);
    await db.q(
      `update guests set for_fun = $2,
              paid_claimed_at = case when $2 then null else paid_claimed_at end,
              paid_method = case when $2 then null else paid_method end,
              paid_note = case when $2 then null else paid_note end
        where id = $1`,
      [g.id, forFun],
    );
    await audit(db, e.id, forFun ? 'guest_plays_for_fun' : 'guest_buys_in', { id: g.id, name: g.name });
    clearBoardCache();
    return c.json({ ok: true, ...(await payStatus(db, g.id)) });
  });

  app.delete('/api/me/paid-claim', requireGuest, async (c) => {
    const db = c.var.db;
    const g = c.var.guest!;
    await db.q(`update guests set paid_claimed_at = null, paid_method = null, paid_note = null where id = $1 and not paid`, [g.id]);
    await audit(db, c.var.event.id, 'guest_unclaimed_paid', { id: g.id, name: g.name });
    return c.json({ ok: true, ...(await payStatus(db, g.id)) });
  });

  app.get('/api/questions', requireGuest, async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const g = c.var.guest!;
    await materialize(db, e.id);
    const [qs, opts, picks, reports] = await Promise.all([
      db.q(
        `select id, category, prompt, type, sort, weight, status, locks_at, correct_option_id, numeric_actual
           from questions where event_id = $1 and status <> 'draft' order by min(sort) over (partition by category), sort, created_at`,
        [e.id],
      ),
      db.q(
        `select o.id, o.question_id, o.label, o.sort, o.locked_count, o.locked_points
           from options o join questions q on q.id = o.question_id
          where q.event_id = $1 and q.status <> 'draft' order by o.sort`,
        [e.id],
      ),
      db.q(`select question_id, option_id, numeric_value, updated_at from picks where guest_id = $1`, [g.id]),
      db.q(`select question_id, option_id from reports where guest_id = $1`, [g.id]),
    ]);
    const pickBy = new Map(picks.map((p: any) => [p.question_id, p]));
    const repBy = new Map(reports.map((r: any) => [r.question_id, r.option_id]));
    const optBy = new Map<string, any[]>();
    for (const o of opts) {
      if (!optBy.has(o.question_id)) optBy.set(o.question_id, []);
      optBy.get(o.question_id)!.push(o);
    }
    const lockAt = e.lock_at ? new Date(e.lock_at).getTime() : null;
    const questions = qs.map((q: any) => {
      const open = q.status === 'open';
      const os = optBy.get(q.id) ?? [];
      const total = os.reduce((s, o) => s + Number(o.locked_count ?? 0), 0);
      const p: any = pickBy.get(q.id);
      const eff = q.locks_at ? new Date(q.locks_at).getTime() : lockAt;
      return {
        id: q.id,
        category: q.category,
        prompt: q.prompt,
        type: q.type,
        weight: Number(q.weight),
        status: q.status,
        locks_at: eff ? new Date(eff).toISOString() : null,
        // Privacy rule: counts and payouts only once the question is locked.
        options: os.map((o) =>
          open
            ? { id: o.id, label: o.label }
            : {
                id: o.id, label: o.label,
                count: Number(o.locked_count ?? 0),
                share: total ? Number(o.locked_count ?? 0) / total : 0,
                points: o.locked_points == null ? null : Number(o.locked_points),
              },
        ),
        total_picks: open ? null : total,
        correct_option_id: q.status === 'resolved' ? q.correct_option_id : null,
        numeric_actual: q.status === 'resolved' && q.numeric_actual != null ? Number(q.numeric_actual) : null,
        my_pick: p ? { option_id: p.option_id, numeric_value: p.numeric_value == null ? null : Number(p.numeric_value) } : null,
        my_report: repBy.get(q.id) ?? null,
      };
    });
    return c.json({ guest: g, tiebreaker_question_id: e.tiebreaker_question_id, questions, now: new Date().toISOString() });
  });

  app.put('/api/picks/:qid', requireGuest, async (c) => {
    const qid = c.req.param('qid');
    if (!isUuid(qid)) return c.json({ error: 'not_found' }, 404);
    const b = await body(c);
    const optionId = isUuid(b.option_id) ? b.option_id : null;
    let num: number | null = null;
    if (b.numeric_value !== undefined && b.numeric_value !== null && b.numeric_value !== '') {
      num = Number(b.numeric_value);
      if (!Number.isFinite(num) || num < 0 || num > 100000) return c.json({ error: 'invalid' }, 400);
    }
    const [{ r }] = await c.var.db.q<{ r: string }>(`select save_pick($1, $2, $3, $4) as r`, [
      c.var.guest!.id, qid, optionId, num,
    ]);
    if (r === 'ok') return c.json({ ok: true });
    if (r === 'locked') return c.json({ error: 'locked' }, 409);
    if (r === 'invalid') return c.json({ error: 'invalid' }, 400);
    return c.json({ error: 'not_found' }, 404);
  });

  app.put('/api/reports/:qid', requireGuest, async (c) => {
    const db = c.var.db;
    const qid = c.req.param('qid');
    const b = await body(c);
    if (!isUuid(qid) || !isUuid(b.option_id)) return c.json({ error: 'invalid' }, 400);
    const g = c.var.guest!;
    if (await rateLimited(db, `report:${g.id}`, 60, 600)) return c.json({ error: 'slow_down' }, 429);
    const [ok] = await db.q(
      `select 1 from questions q join options o on o.question_id = q.id
        where q.id = $1 and q.event_id = $2 and q.status = 'locked' and o.id = $3`,
      [qid, c.var.event.id, b.option_id],
    );
    if (!ok) return c.json({ error: 'not_reportable' }, 409);
    await db.q(
      `insert into reports (guest_id, question_id, option_id) values ($1, $2, $3)
       on conflict (guest_id, question_id) do update set option_id = excluded.option_id, created_at = now()`,
      [g.id, qid, b.option_id],
    );
    return c.json({ ok: true });
  });

  app.delete('/api/reports/:qid', requireGuest, async (c) => {
    const qid = c.req.param('qid');
    if (!isUuid(qid)) return c.json({ error: 'invalid' }, 400);
    await c.var.db.q(`delete from reports where guest_id = $1 and question_id = $2`, [c.var.guest!.id, qid]);
    return c.json({ ok: true });
  });

  // ---------------- honeymoon fund gifts (guest side)
  app.get('/api/gifts', requireGuest, async (c) => {
    const rows = await c.var.db.q(
      `select id, amount_cents, status, created_at, received_at from gifts where guest_id = $1 and kind = 'gift' order by created_at`,
      [c.var.guest!.id],
    );
    return c.json({ gifts: rows });
  });

  /** Pledge a gift (or change the open pledge). Paid outside the app; an admin marks it received. */
  app.post('/api/gifts', requireGuest, async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    if (e.gifts_on !== true) return c.json({ error: 'gifts_off' }, 409);
    const b = await body(c);
    const cents = Math.round(Number(b.amount_cents));
    if (!(cents >= 100 && cents <= 100000)) return c.json({ error: 'amount_1_to_1000_dollars' }, 400);
    const g = c.var.guest!;
    if (await rateLimited(db, `gift:${g.id}`, 20, 3600)) return c.json({ error: 'slow_down' }, 429);
    const [open] = await db.q(`select id from gifts where guest_id = $1 and status = 'pledged' and kind = 'gift'`, [g.id]);
    if (open) await db.q(`update gifts set amount_cents = $2, created_at = now() where id = $1`, [open.id, cents]);
    else await db.q(`insert into gifts (event_id, guest_id, name, amount_cents) values ($1, $2, $3, $4)`, [e.id, g.id, g.name, cents]);
    return c.json({ ok: true });
  });

  app.delete('/api/gifts/pledge', requireGuest, async (c) => {
    await c.var.db.q(`delete from gifts where guest_id = $1 and status = 'pledged' and kind = 'gift'`, [c.var.guest!.id]);
    return c.json({ ok: true });
  });

  /** After the winner reveal, a winner may choose to give part of their winnings to the honeymoon fund. */
  app.get('/api/winnings', requireGuest, async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    if (!e.reveal_at || e.fun_only) return c.json({ winner: false });
    const data = await buildBoard(db, e);
    const w = data.payout.winners.find((x) => x.guest_id === c.var.guest!.id);
    if (!w || w.amount_cents <= 0) return c.json({ winner: false });
    const [gift] = await db.q(`select id, amount_cents, status from gifts where guest_id = $1 and kind = 'winnings'`, [c.var.guest!.id]);
    return c.json({ winner: true, amount_cents: w.amount_cents, place: w.place, gift: gift ?? null });
  });

  app.post('/api/winnings', requireGuest, async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    if (!e.reveal_at || e.fun_only) return c.json({ error: 'not_revealed' }, 409);
    const data = await buildBoard(db, e);
    const g = c.var.guest!;
    const w = data.payout.winners.find((x) => x.guest_id === g.id);
    if (!w || w.amount_cents <= 0) return c.json({ error: 'not_a_winner' }, 403);
    const b = await body(c);
    const cents = Math.round(Number(b.amount_cents));
    if (!(cents >= 100 && cents <= w.amount_cents)) return c.json({ error: 'amount_must_be_1_to_your_winnings' }, 400);
    const [open] = await db.q(`select id, status from gifts where guest_id = $1 and kind = 'winnings'`, [g.id]);
    if (open?.status === 'received') return c.json({ error: 'already_handed_over' }, 409);
    if (open) await db.q(`update gifts set amount_cents = $2, created_at = now() where id = $1`, [open.id, cents]);
    else await db.q(`insert into gifts (event_id, guest_id, name, amount_cents, kind) values ($1, $2, $3, $4, 'winnings')`, [e.id, g.id, g.name, cents]);
    return c.json({ ok: true });
  });

  app.delete('/api/winnings', requireGuest, async (c) => {
    await c.var.db.q(`delete from gifts where guest_id = $1 and kind = 'winnings' and status = 'pledged'`, [c.var.guest!.id]);
    return c.json({ ok: true });
  });

  // ================================================================ admin
  app.post('/api/admin/login', async (c) => {
    const db = c.var.db;
    const key = `admin-fail:${ip(c)}`;
    if (await rateLimited(db, key, 10, 900, false)) return c.json({ error: 'too_many_attempts' }, 429);
    const b = await body(c);
    const pass = c.env.ADMIN_PASSCODE;
    if (!pass) return c.json({ error: 'admin_not_configured' }, 500);
    const secret = await sessionSecret(c.env);
    const ok = typeof b.passcode === 'string' &&
      safeEqual(await hmac(secret, b.passcode), await hmac(secret, pass));
    if (!ok) {
      await db.q(`insert into rate_hits (key) values ($1)`, [key]);
      return c.json({ error: 'wrong_passcode' }, 401);
    }
    const exp = Date.now() + 1000 * 60 * 60 * 24 * 7;
    const sig = await hmac(secret, `admin.${exp}`);
    setCookie(c, ADMIN_COOKIE, `${exp}.${sig}`, {
      httpOnly: true, secure: secureCookies(c), sameSite: 'Lax', path: '/', maxAge: 60 * 60 * 24 * 7,
    });
    await audit(db, c.var.event.id, 'admin_login', { ip: ip(c) });
    return c.json({ ok: true });
  });

  app.post('/api/admin/logout', (c) => {
    deleteCookie(c, ADMIN_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/admin/me', async (c) => c.json({ admin: await isAdmin(c) }));

  const admin = new Hono<{ Bindings: Env; Variables: Vars }>();
  admin.use('*', requireAdmin);

  // ---------------- results queue
  admin.get('/queue', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    await materialize(db, e.id);
    const qs = await db.q(
      `select id, category, prompt, type, status, weight, locked_at, resolved_at, correct_option_id, numeric_actual
         from questions where event_id = $1 and status in ('locked','resolved') order by min(sort) over (partition by category), sort, created_at`,
      [e.id],
    );
    const opts = await db.q(
      `select o.id, o.question_id, o.label, o.locked_count, o.locked_points,
              (select count(*)::int from reports r where r.option_id = o.id) as reports
         from options o join questions q on q.id = o.question_id
        where q.event_id = $1 and q.status in ('locked','resolved') order by o.sort`,
      [e.id],
    );
    const byQ = new Map<string, any[]>();
    for (const o of opts) {
      if (!byQ.has(o.question_id)) byQ.set(o.question_id, []);
      byQ.get(o.question_id)!.push({ ...o, locked_count: Number(o.locked_count ?? 0), locked_points: o.locked_points == null ? null : Number(o.locked_points) });
    }
    const items = qs.map((q: any) => {
      const os = byQ.get(q.id) ?? [];
      const total = os.reduce((s, o) => s + o.reports, 0);
      const top = [...os].sort((a, b) => b.reports - a.reports)[0];
      return {
        ...q, weight: Number(q.weight),
        numeric_actual: q.numeric_actual == null ? null : Number(q.numeric_actual),
        options: os,
        report_total: total,
        suggested_option_id: total > 0 ? top.id : null,
      };
    });
    const [{ open }] = await db.q(`select count(*)::int as open from questions where event_id = $1 and status = 'open'`, [e.id]);
    return c.json({
      pending: items.filter((i: any) => i.status === 'locked')
        .sort((a: any, b: any) => b.report_total - a.report_total),
      resolved: items.filter((i: any) => i.status === 'resolved')
        .sort((a: any, b: any) => new Date(b.resolved_at).getTime() - new Date(a.resolved_at).getTime()),
      open_count: open,
      lock_at: e.lock_at,
      tiebreaker_question_id: e.tiebreaker_question_id,
    });
  });

  // ---------------- questions
  async function loadQuestion(c: C, id: string) {
    if (!isUuid(id)) return null;
    const [q] = await c.var.db.q(`select * from questions where id = $1 and event_id = $2`, [id, c.var.event.id]);
    return q ?? null;
  }

  admin.get('/questions', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    await materialize(db, e.id);
    const qs = await db.q(
      `select q.*, (select count(*)::int from picks p where p.question_id = q.id) as pick_count
         from questions q where q.event_id = $1 order by min(q.sort) over (partition by q.category), q.sort, q.created_at`,
      [e.id],
    );
    const opts = await db.q(
      `select o.* from options o join questions q on q.id = o.question_id where q.event_id = $1 order by o.sort`,
      [e.id],
    );
    const byQ = new Map<string, any[]>();
    for (const o of opts) {
      if (!byQ.has(o.question_id)) byQ.set(o.question_id, []);
      byQ.get(o.question_id)!.push(o);
    }
    return c.json({
      questions: qs.map((q: any) => ({
        ...q, weight: Number(q.weight),
        odds_override: q.odds_override == null ? null : Number(q.odds_override),
        numeric_actual: q.numeric_actual == null ? null : Number(q.numeric_actual),
        options: byQ.get(q.id) ?? [],
      })),
      tiebreaker_question_id: e.tiebreaker_question_id,
      lock_at: e.lock_at,
    });
  });

  function defaultOptions(type: string, given: unknown): string[] | null {
    if (type === 'yes_no') return ['Yes', 'No'];
    if (type === 'over_under') return ['Over', 'Under'];
    if (type === 'numeric') return [];
    if (!Array.isArray(given)) return null;
    const labels = given.map((x) => (typeof x === 'string' ? x : x?.label)).map((s) => String(s ?? '').trim()).filter(Boolean);
    return labels.length >= 2 && labels.length <= 12 ? labels : null;
  }

  function parseQuestionFields(b: any) {
    const out: Record<string, unknown> = {};
    if (b.category !== undefined) out.category = String(b.category).trim().slice(0, 60) || 'General';
    if (b.prompt !== undefined) {
      const p = String(b.prompt).trim();
      if (!p) throw new Error('prompt_required');
      out.prompt = p.slice(0, 300);
    }
    if (b.weight !== undefined) {
      const w = Number(b.weight);
      if (!(w > 0 && w <= 10)) throw new Error('invalid_weight');
      out.weight = w;
    }
    if (b.odds_override !== undefined) {
      if (b.odds_override === null || b.odds_override === '') out.odds_override = null;
      else {
        const o = Number(b.odds_override);
        if (!(o > 0 && o <= 100)) throw new Error('invalid_odds_override');
        out.odds_override = o;
      }
    }
    if (b.locks_at !== undefined) {
      if (b.locks_at === null || b.locks_at === '') out.locks_at = null;
      else {
        const d = new Date(b.locks_at);
        if (isNaN(d.getTime())) throw new Error('invalid_locks_at');
        out.locks_at = d.toISOString();
      }
    }
    return out;
  }

  /** Place a question at the end of its category (or at the very end for a new category). */
  async function sortForCategory(db: Db, eventId: string, category: string, excludeId?: string) {
    const [{ inCat, all }] = await db.q<{ inCat: number | null; all: number | null }>(
      `select max(sort) filter (where category = $2) as "inCat", max(sort) as "all"
         from questions where event_id = $1 and ($3::uuid is null or id <> $3::uuid)`,
      [eventId, category, excludeId ?? null],
    );
    return inCat != null ? Number(inCat) + 1 : Number(all ?? 0) + 10;
  }

  async function updateQuestion(db: Db, id: string, fields: Record<string, unknown>) {
    const keys = Object.keys(fields);
    if (!keys.length) return;
    const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
    await db.q(`update questions set ${sets} where id = $1`, [id, ...keys.map((k) => fields[k])]);
  }

  admin.post('/questions', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    if (!QUESTION_TYPES.includes(b.type)) return c.json({ error: 'invalid_type' }, 400);
    let fields;
    try { fields = parseQuestionFields({ category: 'General', ...b }); } catch (err: any) { return c.json({ error: err.message }, 400); }
    if (!fields.prompt) return c.json({ error: 'prompt_required' }, 400);
    const labels = defaultOptions(b.type, b.options);
    if (!labels) return c.json({ error: 'need_2_to_12_options' }, 400);
    const s = await sortForCategory(db, e.id, String(fields.category));
    const status = b.status === 'draft' ? 'draft' : 'open';
    const [q] = await db.q(
      `insert into questions (event_id, category, prompt, type, sort, weight, odds_override, locks_at, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [e.id, fields.category, fields.prompt, b.type, s, fields.weight ?? 1, fields.odds_override ?? null, fields.locks_at ?? null, status],
    );
    for (let i = 0; i < labels.length; i++) {
      await db.q(`insert into options (question_id, label, sort) values ($1, $2, $3)`, [q.id, labels[i].slice(0, 80), i + 1]);
    }
    if (b.type === 'numeric' && b.make_tiebreaker) {
      await db.q(`update events set tiebreaker_question_id = $1 where id = $2`, [q.id, e.id]);
    }
    await audit(db, e.id, 'question_create', { id: q.id, prompt: fields.prompt });
    clearBoardCache();
    return c.json({ id: q.id });
  });

  admin.put('/questions/:id', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    const b = await body(c);
    const editable = q.status === 'open' || q.status === 'draft';
    let fields: Record<string, unknown>;
    try { fields = parseQuestionFields(b); } catch (err: any) { return c.json({ error: err.message }, 400); }
    if (!editable) {
      // Once locked, odds are frozen: only wording can change.
      for (const k of ['weight', 'odds_override', 'locks_at']) delete fields[k];
    }
    if (b.status === 'draft' || b.status === 'open') {
      if (editable) fields.status = b.status;
    }
    if (fields.category !== undefined && fields.category !== q.category) {
      fields.sort = await sortForCategory(db, c.var.event.id, String(fields.category), q.id);
    }

    // Changing the type (e.g. Yes/No -> Multiple choice) replaces the answers, so it's only allowed before lock,
    // and any picks already made on it are cleared (the admin confirms that first).
    let typeChanged = false;
    if (b.type !== undefined && b.type !== q.type) {
      if (!QUESTION_TYPES.includes(b.type)) return c.json({ error: 'invalid_type' }, 400);
      if (!editable) return c.json({ error: 'type_locked' }, 400);
      if (c.var.event.tiebreaker_question_id === q.id) return c.json({ error: 'tiebreaker_must_stay_number' }, 400);
      const labels = defaultOptions(b.type, b.options);
      if (!labels) return c.json({ error: 'need_2_to_12_options' }, 400);
      const [{ n }] = await db.q<{ n: number }>(`select count(*)::int as n from picks where question_id = $1`, [q.id]);
      if (n > 0 && b.clear_picks !== true) return c.json({ error: 'type_change_clears_picks', picks: n }, 409);
      await db.q(`delete from picks where question_id = $1`, [q.id]);
      await db.q(`delete from reports where question_id = $1`, [q.id]);
      await db.q(`delete from options where question_id = $1`, [q.id]);
      for (let i = 0; i < labels.length; i++) {
        await db.q(`insert into options (question_id, label, sort) values ($1, $2, $3)`, [q.id, labels[i].slice(0, 80), i + 1]);
      }
      fields.type = b.type;
      typeChanged = true;
      await audit(db, c.var.event.id, 'question_type_change', { id: q.id, from: q.type, to: b.type, picks_cleared: n });
    }
    await updateQuestion(db, q.id, fields);

    if (typeChanged) {
      // answers were just rebuilt above
    } else if (Array.isArray(b.options) && q.type === 'multiple_choice') {
      const current = await db.q(`select id from options where question_id = $1`, [q.id]);
      const keep = new Set<string>();
      let sort = 1;
      for (const o of b.options) {
        const label = String(o?.label ?? '').trim().slice(0, 80);
        if (!label) continue;
        if (isUuid(o.id) && current.some((x: any) => x.id === o.id)) {
          await db.q(`update options set label = $2, sort = $3 where id = $1`, [o.id, label, sort]);
          keep.add(o.id);
        } else if (editable) {
          const [n] = await db.q(`insert into options (question_id, label, sort) values ($1, $2, $3) returning id`, [q.id, label, sort]);
          keep.add(n.id);
        }
        sort++;
      }
      if (editable) {
        if (keep.size < 2) return c.json({ error: 'need_2_to_12_options' }, 400);
        for (const x of current) if (!keep.has(x.id)) await db.q(`delete from options where id = $1`, [x.id]);
      }
    } else if (Array.isArray(b.options)) {
      // yes/no and over/under: allow relabeling only
      for (const o of b.options) {
        if (isUuid(o?.id) && String(o.label ?? '').trim()) {
          await db.q(`update options set label = $3 where id = $1 and question_id = $2`, [o.id, q.id, String(o.label).trim().slice(0, 80)]);
        }
      }
    }
    await audit(db, c.var.event.id, 'question_edit', { id: q.id, fields: Object.keys(fields) });
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.delete('/questions/:id', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    await db.q(`delete from questions where id = $1`, [q.id]);
    await audit(db, c.var.event.id, 'question_delete', { id: q.id, prompt: q.prompt });
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.post('/questions/reorder', async (c) => {
    const db = c.var.db;
    const b = await body(c);
    if (!Array.isArray(b.ids)) return c.json({ error: 'invalid' }, 400);
    let i = 1;
    for (const id of b.ids) {
      if (isUuid(id)) await db.q(`update questions set sort = $2 where id = $1 and event_id = $3`, [id, i++ * 10, c.var.event.id]);
    }
    await audit(db, c.var.event.id, 'question_reorder', { count: b.ids.length });
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.post('/questions/:id/lock', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    if (q.status !== 'open') return c.json({ error: 'not_open' }, 409);
    await db.q(`select lock_question($1)`, [q.id]);
    await audit(db, c.var.event.id, 'question_lock', { id: q.id, prompt: q.prompt });
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.post('/questions/:id/resolve', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    if (q.status === 'draft' || q.status === 'void') return c.json({ error: 'cannot_resolve' }, 409);
    const b = await body(c);
    if (q.status === 'open') await db.q(`select lock_question($1)`, [q.id]); // resolve directly
    if (q.type === 'numeric') {
      const n = Number(b.numeric_actual);
      if (b.numeric_actual === '' || b.numeric_actual == null || !Number.isFinite(n) || n < 0) return c.json({ error: 'invalid_number' }, 400);
      await db.q(`update questions set status = 'resolved', numeric_actual = $2, resolved_at = now() where id = $1`, [q.id, n]);
      await audit(db, c.var.event.id, 'question_resolve', { id: q.id, prompt: q.prompt, numeric_actual: n, previous: q.numeric_actual });
    } else {
      if (!isUuid(b.option_id)) return c.json({ error: 'invalid_option' }, 400);
      const [o] = await db.q(`select id, label from options where id = $1 and question_id = $2`, [b.option_id, q.id]);
      if (!o) return c.json({ error: 'invalid_option' }, 400);
      await db.q(
        `update questions set status = 'resolved', correct_option_id = $2, resolved_at = now() where id = $1`,
        [q.id, o.id],
      );
      await audit(db, c.var.event.id, q.status === 'resolved' ? 'question_reresolve' : 'question_resolve', {
        id: q.id, prompt: q.prompt, answer: o.label, previous_option_id: q.correct_option_id,
      });
    }
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.post('/questions/:id/void', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    if (q.status === 'open') await db.q(`select lock_question($1)`, [q.id]);
    await db.q(`update questions set status = 'void', correct_option_id = null, resolved_at = null where id = $1`, [q.id]);
    await audit(db, c.var.event.id, 'question_void', { id: q.id, prompt: q.prompt });
    clearBoardCache();
    return c.json({ ok: true });
  });

  /** Re-open an unresolved question; `minutes` (default 15) sets when it re-locks. */
  admin.post('/questions/:id/reopen', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    if (q.status === 'resolved') return c.json({ error: 'already_resolved' }, 409);
    const b = await body(c);
    let until: string | null = null;
    if (b.until) {
      const d = new Date(b.until);
      if (isNaN(d.getTime())) return c.json({ error: 'invalid_time' }, 400);
      until = d.toISOString();
    } else if (b.minutes !== null) {
      const m = Number(b.minutes ?? 15);
      until = new Date(Date.now() + Math.max(1, Math.min(m, 24 * 60)) * 60000).toISOString();
    }
    const ok = await db.q(`select reopen_question($1, $2) as ok`, [q.id, until]);
    await audit(db, c.var.event.id, 'question_reopen', { id: q.id, prompt: q.prompt, until, ok: ok[0]?.ok });
    clearBoardCache();
    return c.json({ ok: true, until });
  });

  admin.post('/questions/:id/reject-reports', async (c) => {
    const db = c.var.db;
    const q = await loadQuestion(c, c.req.param('id'));
    if (!q) return c.json({ error: 'not_found' }, 404);
    await db.q(`delete from reports where question_id = $1`, [q.id]);
    await audit(db, c.var.event.id, 'reports_reject', { id: q.id, prompt: q.prompt });
    return c.json({ ok: true });
  });

  admin.post('/lock-all', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const open = await db.q(`select id from questions where event_id = $1 and status = 'open' order by id`, [e.id]);
    for (const q of open) await db.q(`select lock_question($1)`, [q.id]);
    await audit(db, e.id, 'lock_all', { count: open.length });
    clearBoardCache();
    return c.json({ ok: true, locked: open.length });
  });

  // ---------------- guests
  admin.get('/guests/awaiting', async (c) => {
    const [r] = await c.var.db.q<{ total: number; paid: number; awaiting: number; for_fun: number }>(
      `select count(*)::int as total,
              count(*) filter (where paid)::int as paid,
              count(*) filter (where not paid and paid_claimed_at is not null)::int as awaiting,
              count(*) filter (where not paid and paid_claimed_at is null and for_fun)::int as for_fun
         from guests where event_id = $1`, [c.var.event.id]);
    const fun = c.var.event.fun_only;
    return c.json({ total: r.total, paid: fun ? 0 : r.paid, awaiting: fun ? 0 : r.awaiting, for_fun: fun ? 0 : r.for_fun });
  });

  admin.get('/guests', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const [{ total }] = await db.q(
      `select count(*)::int as total from questions where event_id = $1 and status not in ('draft','void')`, [e.id],
    );
    const rows = await db.q(
      `select g.id, g.name, g.paid, g.paid_at, g.joined_at, g.hidden_on_tv, (g.pin_hash is not null) as has_pin,
              g.paid_claimed_at, g.paid_method, g.paid_note, g.for_fun, g.fun_locked,
              coalesce(g.first_name || ' ' || g.last_name, g.name) as full_name,
              (select count(*)::int from picks p join questions q on q.id = p.question_id
                where p.guest_id = g.id and q.status not in ('draft','void')) as answered,
              exists (select 1 from picks p where p.guest_id = g.id and p.question_id = $2) as has_tiebreaker
         from guests g where g.event_id = $1
        order by (not g.paid and g.paid_claimed_at is not null) desc, lower(g.name)`,
      [e.id, e.tiebreaker_question_id],
    );
    const lockAt = e.lock_at ? new Date(e.lock_at).getTime() : null;
    return c.json({
      total_questions: total,
      buy_in_cents: e.buy_in_cents,
      guests: rows.map((g: any) => ({
        ...g,
        joined_before_lock: lockAt == null || new Date(g.joined_at).getTime() <= lockAt,
      })),
    });
  });

  admin.put('/guests/:id', async (c) => {
    const db = c.var.db;
    const id = c.req.param('id');
    if (!isUuid(id)) return c.json({ error: 'not_found' }, 404);
    const [g] = await db.q(`select * from guests where id = $1 and event_id = $2`, [id, c.var.event.id]);
    if (!g) return c.json({ error: 'not_found' }, 404);
    const b = await body(c);
    if (typeof b.fun_locked === 'boolean') {
      // "Fun only": e.g. the couple. Plays and shows on the board, can never buy in or win money.
      if (b.fun_locked && g.paid) return c.json({ error: 'unmark_paid_first' }, 409);
      await db.q(
        `update guests set fun_locked = $2, for_fun = case when $2 then true else for_fun end,
                paid_claimed_at = case when $2 then null else paid_claimed_at end,
                paid_method = case when $2 then null else paid_method end,
                paid_note = case when $2 then null else paid_note end
          where id = $1`,
        [id, b.fun_locked],
      );
      await audit(db, c.var.event.id, b.fun_locked ? 'guest_fun_only' : 'guest_fun_only_off', { id, name: g.name });
    }
    if (typeof b.paid === 'boolean') {
      if (b.paid) {
        const [l] = await db.q<{ fun_locked: boolean }>(`select fun_locked from guests where id = $1`, [id]);
        if (l?.fun_locked) return c.json({ error: 'fun_only_guest' }, 409);
      }
      // Confirming clears any "not received" flag; un-marking also clears the guest's claim so they can claim again.
      await db.q(
        `update guests set paid = $2, paid_at = case when $2 then now() else null end,
                paid_claim_rejected_at = null,
                paid_claimed_at = case when $2 then paid_claimed_at else null end
          where id = $1`,
        [id, b.paid],
      );
      await audit(db, c.var.event.id, b.paid ? 'guest_paid' : 'guest_unpaid', { id, name: g.name });
    }
    if (b.claim === 'reject') {
      await db.q(`update guests set paid_claimed_at = null, paid_claim_rejected_at = now() where id = $1 and not paid`, [id]);
      await audit(db, c.var.event.id, 'guest_claim_not_received', { id, name: g.name, method: g.paid_method });
    }
    if (typeof b.hidden_on_tv === 'boolean') {
      await db.q(`update guests set hidden_on_tv = $2 where id = $1`, [id, b.hidden_on_tv]);
      await audit(db, c.var.event.id, b.hidden_on_tv ? 'guest_hidden' : 'guest_unhidden', { id, name: g.name });
    }
    if (b.reset_pin === true) {
      await db.q(`update guests set pin_hash = null where id = $1`, [id]);
      await db.q(`delete from rate_hits where key = $1`, [`pin-fail:${id}`]);
      await audit(db, c.var.event.id, 'guest_pin_reset', { id, name: g.name });
    }
    if (b.name !== undefined || b.first_name !== undefined) {
      // Admin fixes a name: "First Last" (the last word is the last name).
      const full = splitFullName(b);
      if (!full) return c.json({ error: 'need_first_and_last_name' }, 400);
      const fullName = fullNameOf(full);
      const [clash] = await db.q(`select id from guests where event_id = $1 and name_key = $2 and id <> $3`, [c.var.event.id, nameKey(fullName), id]);
      if (clash) return c.json({ error: 'name_taken' }, 409);
      await db.q(`update guests set name = $2, name_key = $3, first_name = $4, last_name = $5 where id = $1`,
        [id, shortName(full.first, full.last), nameKey(fullName), full.last ? full.first : null, full.last || null]);
      await refreshPublicNames(db, c.var.event.id);
      await audit(db, c.var.event.id, 'guest_rename', { id, from: g.name, to: fullName });
    }
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.delete('/guests/:id', async (c) => {
    const db = c.var.db;
    const id = c.req.param('id');
    if (!isUuid(id)) return c.json({ error: 'not_found' }, 404);
    const [g] = await db.q(`delete from guests where id = $1 and event_id = $2 returning name`, [id, c.var.event.id]);
    if (!g) return c.json({ error: 'not_found' }, 404);
    await audit(db, c.var.event.id, 'guest_remove', { id, name: g.name });
    await refreshPublicNames(db, c.var.event.id); // someone may get their short name back
    clearBoardCache();
    return c.json({ ok: true });
  });

  // ---------------- settings
  admin.get('/settings', async (c) => {
    // Raw values (not neutralised by fun-only mode) so turning it off restores the old money settings.
    const [raw] = await c.var.db.q(`select * from events where id = $1`, [c.var.event.id]);
    raw.buy_in_cents = Number(raw.buy_in_cents);
    raw.payout_split = splitOf(raw.payout_split);
    raw.couple_cut_pct = Number(raw.couple_cut_pct ?? 0);
    if (raw.wedding_date instanceof Date) raw.wedding_date = raw.wedding_date.toISOString().slice(0, 10);
    return c.json({ event: raw });
  });

  admin.put('/settings', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    const f: Record<string, unknown> = {};
    try {
      if (b.couple_names !== undefined) {
        const s = String(b.couple_names).trim();
        if (!s) throw new Error('couple_names_required');
        f.couple_names = s.slice(0, 120);
      }
      if (b.wedding_date !== undefined) f.wedding_date = b.wedding_date || null;
      if (b.timezone !== undefined) {
        try { new Intl.DateTimeFormat('en-US', { timeZone: b.timezone }); } catch { throw new Error('invalid_timezone'); }
        f.timezone = b.timezone;
      }
      if (b.buy_in_cents !== undefined) {
        const n = Math.round(Number(b.buy_in_cents));
        if (!(n >= 0 && n <= 1000000)) throw new Error('invalid_buy_in');
        f.buy_in_cents = n;
      }
      if (b.payment_note !== undefined) f.payment_note = String(b.payment_note).slice(0, 300);
      if (b.payout_mode !== undefined) {
        if (!['winner_takes_all', 'split_ties', 'top3'].includes(b.payout_mode)) throw new Error('invalid_payout_mode');
        f.payout_mode = b.payout_mode;
      }
      if (b.payout_split !== undefined) {
        const s = Array.isArray(b.payout_split) ? b.payout_split.map(Number).slice(0, 3) : [];
        if (s.length !== 3 || s.some((x: number) => !(x >= 0)) || s.reduce((a: number, x: number) => a + x, 0) !== 100)
          throw new Error('split_must_total_100');
        f.payout_split = JSON.stringify(s);
      }
      if (b.prize_paid_only !== undefined) f.prize_paid_only = Boolean(b.prize_paid_only);
      if (b.gifts_on !== undefined) f.gifts_on = Boolean(b.gifts_on);
      if (b.fun_only !== undefined) f.fun_only = Boolean(b.fun_only);
      if (b.prize_note !== undefined) f.prize_note = String(b.prize_note).slice(0, 120);
      if (b.theme !== undefined) {
        if (!['speakeasy', 'midnight', 'emerald', 'rose'].includes(b.theme)) throw new Error('invalid_theme');
        f.theme = b.theme;
      }
      if (b.fund_note !== undefined) f.fund_note = String(b.fund_note).slice(0, 300);
      if (b.apple_pay_phone !== undefined) {
        const ph = normalizePhone(b.apple_pay_phone);
        if (ph === null) throw new Error('invalid_phone');
        f.apple_pay_phone = ph;
      }
      if (b.pay_message !== undefined) f.pay_message = String(b.pay_message).trim().slice(0, 300);
      if (b.allow_fun_play !== undefined) f.allow_fun_play = Boolean(b.allow_fun_play);
      if (b.lock_at !== undefined) {
        if (b.lock_at === null || b.lock_at === '') f.lock_at = null;
        else {
          const d = new Date(b.lock_at);
          if (isNaN(d.getTime())) throw new Error('invalid_lock_at');
          f.lock_at = d.toISOString();
        }
      }
      if (b.tiebreaker_question_id !== undefined) {
        if (b.tiebreaker_question_id === null) f.tiebreaker_question_id = null;
        else {
          const [q] = await db.q(`select id from questions where id = $1 and event_id = $2 and type = 'numeric'`, [b.tiebreaker_question_id, e.id]);
          if (!q) throw new Error('tiebreaker_must_be_numeric');
          f.tiebreaker_question_id = q.id;
        }
      }
    } catch (err: any) {
      return c.json({ error: err.message }, 400);
    }
    const keys = Object.keys(f);
    if (keys.length) {
      const sets = keys.map((k, i) => (k === 'payout_split' ? `${k} = $${i + 2}::text::jsonb` : `${k} = $${i + 2}`)).join(', ');
      await db.q(`update events set ${sets} where id = $1`, [e.id, ...keys.map((k) => f[k])]);
      await audit(db, e.id, 'settings_update', f);
    }
    clearBoardCache();
    const [raw] = await db.q(`select * from events where id = $1`, [e.id]);
    raw.buy_in_cents = Number(raw.buy_in_cents);
    raw.payout_split = splitOf(raw.payout_split);
    if (raw.wedding_date instanceof Date) raw.wedding_date = raw.wedding_date.toISOString().slice(0, 10);
    return c.json({ event: raw });
  });

  // ---------------- problem reports from guests
  admin.get('/issues', async (c) => {
    const rows = await c.var.db.q(
      `select i.id, i.name, i.message, i.page, i.device, i.status, i.created_at, i.resolved_at, i.guest_id,
              g.paid, (i.guest_id is not null) as signed_in
         from issues i left join guests g on g.id = i.guest_id
        where i.event_id = $1
        order by (i.status = 'open') desc, i.created_at desc
        limit 500`,
      [c.var.event.id],
    );
    const open = rows.filter((r: any) => r.status === 'open').length;
    return c.json({ issues: rows, open });
  });
  admin.get('/issues/count', async (c) => {
    const [{ n }] = await c.var.db.q<{ n: number }>(
      `select count(*)::int as n from issues where event_id = $1 and status = 'open'`, [c.var.event.id]);
    return c.json({ open: n });
  });
  admin.put('/issues/:id', async (c) => {
    const b = await body(c);
    const status = b.status === 'resolved' ? 'resolved' : 'open';
    await c.var.db.q(
      `update issues set status = $3, resolved_at = case when $3 = 'resolved' then now() else null end
        where id = $1 and event_id = $2`,
      [c.req.param('id'), c.var.event.id, status],
    );
    return c.json({ ok: true });
  });
  admin.delete('/issues/:id', async (c) => {
    await c.var.db.q(`delete from issues where id = $1 and event_id = $2`, [c.req.param('id'), c.var.event.id]);
    return c.json({ ok: true });
  });

  // ---------------- payment QR image (Zelle QR from the bank app)
  admin.put('/pay/zelle-qr', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data_url ?? ''));
    if (!m) return c.json({ error: 'image_must_be_png_or_jpeg' }, 400);
    if (m[2].length > 900_000) return c.json({ error: 'image_too_large' }, 400);
    await db.q(
      `insert into event_images (event_id, kind, mime, data, updated_at) values ($1, 'zelle_qr', $2, $3, now())
       on conflict (event_id, kind) do update set mime = excluded.mime, data = excluded.data, updated_at = now()`,
      [e.id, m[1], m[2]],
    );
    await db.q(`update events set zelle_qr_at = now() where id = $1`, [e.id]);
    await audit(db, e.id, 'zelle_qr_set', { bytes: Math.round((m[2].length * 3) / 4) });
    clearBoardCache();
    return c.json({ ok: true });
  });
  admin.delete('/pay/zelle-qr', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    await db.q(`delete from event_images where event_id = $1 and kind = 'zelle_qr'`, [e.id]);
    await db.q(`update events set zelle_qr_at = null where id = $1`, [e.id]);
    await audit(db, e.id, 'zelle_qr_removed', {});
    clearBoardCache();
    return c.json({ ok: true });
  });

  // ---------------- honeymoon fund gifts (admin side)
  admin.get('/gifts', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const rows = await db.q(
      `select gi.id, gi.name, gi.amount_cents, gi.status, gi.kind, gi.created_at, gi.received_at, gi.guest_id
         from gifts gi where gi.event_id = $1
        order by (gi.status = 'pledged') desc, gi.created_at desc`,
      [e.id],
    );
    const totals = await giftTotals(db, e.id);
    const [{ paid }] = await db.q(`select count(*) filter (where paid)::int as paid from guests where event_id = $1`, [e.id]);
    const pot = paid * e.buy_in_cents;
    const share = Math.round((pot * Math.min(100, Math.max(0, e.couple_cut_pct))) / 100);
    return c.json({ gifts: rows, totals: { ...totals, pot_share_cents: share, fund_total_cents: share + totals.received_cents } });
  });

  /** Record a gift from anyone (e.g. a relative who isn't playing). */
  admin.post('/gifts', async (c) => {
    const db = c.var.db;
    const b = await body(c);
    const name = normalizeName(b.name);
    const cents = Math.round(Number(b.amount_cents));
    if (!name) return c.json({ error: 'invalid_name' }, 400);
    if (!(cents >= 100 && cents <= 1000000)) return c.json({ error: 'invalid_amount' }, 400);
    const received = b.received !== false;
    await db.q(
      `insert into gifts (event_id, name, amount_cents, status, received_at) values ($1, $2, $3, $4, ${received ? 'now()' : 'null'})`,
      [c.var.event.id, name, cents, received ? 'received' : 'pledged'],
    );
    await audit(db, c.var.event.id, 'gift_add', { name, amount_cents: cents, received });
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.put('/gifts/:id', async (c) => {
    const db = c.var.db;
    const id = c.req.param('id');
    if (!isUuid(id)) return c.json({ error: 'not_found' }, 404);
    const [gift] = await db.q(`select * from gifts where id = $1 and event_id = $2`, [id, c.var.event.id]);
    if (!gift) return c.json({ error: 'not_found' }, 404);
    const b = await body(c);
    if (typeof b.received === 'boolean') {
      await db.q(
        `update gifts set status = $2, received_at = ${b.received ? 'now()' : 'null'} where id = $1`,
        [id, b.received ? 'received' : 'pledged'],
      );
      await audit(db, c.var.event.id, b.received ? 'gift_received' : 'gift_unreceived', { name: gift.name, amount_cents: gift.amount_cents });
    }
    if (b.amount_cents !== undefined) {
      const cents = Math.round(Number(b.amount_cents));
      if (!(cents >= 100 && cents <= 1000000)) return c.json({ error: 'invalid_amount' }, 400);
      await db.q(`update gifts set amount_cents = $2 where id = $1`, [id, cents]);
      await audit(db, c.var.event.id, 'gift_amount', { name: gift.name, from: gift.amount_cents, to: cents });
    }
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.delete('/gifts/:id', async (c) => {
    const db = c.var.db;
    const id = c.req.param('id');
    if (!isUuid(id)) return c.json({ error: 'not_found' }, 404);
    const [gift] = await db.q(`delete from gifts where id = $1 and event_id = $2 returning name, amount_cents`, [id, c.var.event.id]);
    if (!gift) return c.json({ error: 'not_found' }, 404);
    await audit(db, c.var.event.id, 'gift_remove', gift);
    clearBoardCache();
    return c.json({ ok: true });
  });

  admin.get('/export/gifts.csv', async (c) => {
    const rows = await c.var.db.q(
      `select name, amount_cents, status, created_at, received_at from gifts where event_id = $1 order by created_at`,
      [c.var.event.id],
    );
    const csv = toCsv([
      ['name', 'amount_dollars', 'status', 'pledged_at', 'received_at'],
      ...rows.map((r: any) => [r.name, (r.amount_cents / 100).toFixed(2), r.status, new Date(r.created_at).toISOString(), r.received_at ? new Date(r.received_at).toISOString() : '']),
    ]);
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="honeymoon-fund.csv"' });
  });

  // ---------------- winner reveal
  admin.post('/reveal', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    const show = b.show === true;
    await db.q(`update events set reveal_at = ${show ? 'now()' : 'null'} where id = $1`, [e.id]);
    await audit(db, e.id, show ? 'winner_reveal' : 'winner_reveal_hide');
    clearBoardCache();
    return c.json({ ok: true, reveal: show });
  });

  // ---------------- tools
  admin.get('/audit', async (c) => {
    const rows = await c.var.db.q(
      `select id, action, detail, created_at from audit_log where event_id = $1 order by id desc limit 300`,
      [c.var.event.id],
    );
    return c.json({ log: rows });
  });

  admin.get('/export/standings.csv', async (c) => {
    const data = await buildBoard(c.var.db, c.var.event);
    const winners = new Map(data.payout.winners.map((w) => [w.guest_id, w.amount_cents]));
    const csv = toCsv([
      ['rank', 'name', 'points', 'correct', 'eligible_for_prize', 'payout_dollars'],
      ...data.leaderboard.map((r) => [
        r.rank_label, r.name, r.points, r.correct, r.eligible ? 'yes' : 'no',
        winners.has(r.guest_id) ? (winners.get(r.guest_id)! / 100).toFixed(2) : '',
      ]),
    ]);
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="standings.csv"' });
  });

  admin.get('/export/picks.csv', async (c) => {
    const rows = await c.var.db.q(
      `select g.name as guest, g.paid, q.sort, q.category, q.prompt, q.status,
              o.label as pick, p.numeric_value, o.locked_points,
              case when q.status = 'resolved' and p.option_id = q.correct_option_id then 'yes'
                   when q.status = 'resolved' and q.type <> 'numeric' then 'no' else '' end as correct,
              p.updated_at
         from picks p join guests g on g.id = p.guest_id join questions q on q.id = p.question_id
         left join options o on o.id = p.option_id
        where g.event_id = $1 order by lower(g.name), q.sort`,
      [c.var.event.id],
    );
    const csv = toCsv([
      ['guest', 'paid', 'category', 'question', 'status', 'pick', 'points_if_correct', 'correct', 'saved_at'],
      ...rows.map((r: any) => [
        r.guest, r.paid ? 'yes' : 'no', r.category, r.prompt, r.status,
        r.pick ?? (r.numeric_value == null ? '' : String(Number(r.numeric_value))),
        r.locked_points ?? '', r.correct, new Date(r.updated_at).toISOString(),
      ]),
    ]);
    return c.body(csv, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="picks.csv"' });
  });

  /**
   * Reset tools. scope:
   *  all      - guests, picks, results, payments, gifts and the winner reveal (questions + settings kept)
   *  guests   - remove every guest (their picks, PINs, payments and gifts go with them)
   *  picks    - delete every pick and re-open all questions; guests and payments stay
   *  results  - re-open all questions, clear answers, frozen odds and the reveal; picks stay
   *  payments - mark everyone unpaid and clear "I've sent my buy-in" claims
   *  gifts    - delete honeymoon gifts and winner donations
   *  ready    - "Event ready": same as all, and records when, so the admin can see it's set for the real night
   */
  admin.post('/reset', async (c) => {
    const db = c.var.db;
    const e = c.var.event;
    const b = await body(c);
    if (b.confirm !== 'RESET') return c.json({ error: 'type_RESET_to_confirm' }, 400);
    const scope = String(b.scope ?? 'all');
    if (!['all', 'guests', 'picks', 'results', 'payments', 'gifts', 'ready'].includes(scope)) return c.json({ error: 'invalid_scope' }, 400);
    const all = scope === 'all' || scope === 'ready';
    const counts: Record<string, number> = {};
    const count = async (sql: string) => (await db.q<{ n: number }>(sql, [e.id]))[0].n;

    const reopenQuestions = async () => {
      await db.q(
        `update questions set status = case when status = 'draft' then 'draft' else 'open' end,
                locked_at = null, resolved_at = null, correct_option_id = null, numeric_actual = null
          where event_id = $1`,
        [e.id],
      );
      await db.q(`update options set locked_count = null, locked_points = null
                   where question_id in (select id from questions where event_id = $1)`, [e.id]);
      await db.q(`delete from reports where question_id in (select id from questions where event_id = $1)`, [e.id]);
      await db.q(`delete from gifts where event_id = $1 and kind = 'winnings'`, [e.id]); // winners may change
      await db.q(`update events set reveal_at = null where id = $1`, [e.id]);
    };

    if (all || scope === 'guests') {
      counts.guests = await count(`select count(*)::int as n from guests where event_id = $1`);
      await db.q(`delete from guests where event_id = $1`, [e.id]); // cascades sessions, picks, reports, their gifts, their issues
      await db.q(`delete from issues where event_id = $1`, [e.id]);
      await db.q(`delete from rate_hits`);
    }
    if (scope === 'picks') {
      counts.picks = await count(`select count(*)::int as n from picks p join questions q on q.id = p.question_id where q.event_id = $1`);
      await db.q(`delete from picks where question_id in (select id from questions where event_id = $1)`, [e.id]);
    }
    if (all || scope === 'picks' || scope === 'results') {
      counts.questions = await count(`select count(*)::int as n from questions where event_id = $1 and status in ('locked','resolved','void')`);
      await reopenQuestions();
    }
    if (scope === 'payments') {
      counts.payments = await count(`select count(*)::int as n from guests where event_id = $1 and (paid or paid_claimed_at is not null)`);
      await db.q(`update guests set paid = false, paid_at = null, paid_claimed_at = null, paid_method = null, paid_note = null,
                         paid_claim_rejected_at = null where event_id = $1`, [e.id]);
    }
    if (all || scope === 'gifts') {
      counts.gifts = await count(`select count(*)::int as n from gifts where event_id = $1`);
      await db.q(`delete from gifts where event_id = $1`, [e.id]);
    }
    if (all) await db.q(`update events set reveal_at = null where id = $1`, [e.id]);
    if (scope === 'ready') await db.q(`update events set ready_at = now() where id = $1`, [e.id]);

    await audit(db, e.id, `reset_${scope}`, counts);
    clearBoardCache();
    return c.json({ ok: true, scope, counts, guests_removed: counts.guests ?? 0 });
  });

  app.route('/api/admin', admin);

  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));

  return app;
}

/** Cron: materialize locks and tidy old rate-limit rows. */
export async function runScheduled(db: Db, slug: string) {
  const e = await loadEvent(db, slug);
  if (!e) return;
  await materialize(db, e.id);
  await db.q(`delete from rate_hits where created_at < now() - interval '1 day'`);
}
