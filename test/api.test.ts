// Acceptance tests from the handoff doc, run against real Postgres (PGlite)
// with the same SQL files deployed to Supabase.
import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { createApp, clearBoardCache, type Db } from '../worker/app';
import { rankRows, computePayout } from '../worker/logic';

let pg: PGlite;
let db: Db;
const app = createApp((env: any) => env.__db);
const env = () => ({ ADMIN_PASSCODE: 'letmein', SESSION_SECRET: 'test-secret', __db: db });
let adminCookie = '';

async function req(path: string, init: RequestInit & { token?: string; admin?: boolean; json?: unknown } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.token) headers['x-guest-token'] = init.token;
  if (init.admin) headers.cookie = adminCookie;
  const res = await app.request(path, {
    method: init.method ?? (init.json ? 'POST' : 'GET'),
    headers,
    body: init.json ? JSON.stringify(init.json) : undefined,
  }, env());
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, headers: res.headers };
}

async function join(name: string) {
  const r = await req('/api/join', { json: { name, pin: '1234' } });
  return r.data.token as string;
}

async function resetDb() {
  pg = new PGlite();
  await pg.exec(fs.readFileSync('supabase/001_schema.sql', 'utf8'));
  await pg.exec(fs.readFileSync('supabase/002_seed.sql', 'utf8'));
  db = { q: async (t, p = []) => (await pg.query(t, p as any[])).rows as any };
  clearBoardCache();
}

async function questions(token: string) {
  clearBoardCache();
  return (await req('/api/questions', { token })).data.questions as any[];
}
const board = async () => { clearBoardCache(); return (await req('/api/board')).data; };

beforeAll(async () => {
  await resetDb();
  const r = await req('/api/admin/login', { json: { passcode: 'letmein' } });
  expect(r.status).toBe(200);
  adminCookie = r.headers.get('set-cookie')!.split(';')[0];
});

describe('join', () => {
  it('saves a name and offers resume for duplicates (case-insensitive)', async () => {
    const t = await join('  Mike   Smith ');
    expect(t).toBeTruthy();
    const me = await req('/api/me', { token: t });
    expect(me.data.guest.name).toBe('Mike S'); // public: first name + last initial
    expect(me.data.guest.full_name).toBe('Mike Smith');
    const dup = await req('/api/join', { json: { name: 'mike smith', pin: '9999' } });
    expect(dup.data).toMatchObject({ exists: true, name: 'Mike S', has_pin: true });
    // signing back in needs the right PIN
    expect((await req('/api/join', { json: { name: 'MIKE SMITH', resume: true, pin: '0000' } })).status).toBe(401);
    expect((await req('/api/join', { json: { name: 'MIKE SMITH', resume: true } })).status).toBe(401);
    const resumed = await req('/api/join', { json: { name: 'MIKE SMITH', resume: true, pin: '1234' } });
    expect(resumed.data.guest.id).toBe(me.data.guest.id);
    // both phones stay signed in
    expect((await req('/api/me', { token: t })).status).toBe(200);
    expect((await req('/api/me', { token: resumed.data.token })).status).toBe(200);
  });
  it('first + last name: public "First L", full names only when two would match', async () => {
    expect((await req('/api/join', { json: { first_name: 'Tyler', last_name: ' ', pin: '1111' } })).data.error).toBe('need_first_and_last_name');
    const t1 = await req('/api/join', { json: { first_name: 'tyler', last_name: 'brown', pin: '1111' } });
    expect(t1.data.guest.name).toBe('Tyler B');
    const t2 = await req('/api/join', { json: { first_name: 'Tyler', last_name: 'Baker', pin: '2222' } });
    expect(t2.data.guest.name).toBe('Tyler Baker');
    const me1 = (await req('/api/me', { token: t1.data.token })).data.guest;
    expect(me1.name).toBe('Tyler Brown'); // the earlier Tyler B is spelled out too
    expect(me1.full_name).toBe('Tyler Brown');
    await req('/api/join', { json: { first_name: 'Tyler', last_name: 'Cole', pin: '3333' } });
    const board = JSON.stringify((await req('/api/board')).data);
    expect(board).toContain('Tyler Brown'); expect(board).toContain('Tyler Baker'); expect(board).toContain('Tyler C');
    // same full name = same person -> sign back in with PIN
    const again = await req('/api/join', { json: { first_name: 'TYLER', last_name: 'BROWN', pin: '9999' } });
    expect(again.data).toMatchObject({ exists: true, name: 'Tyler Brown' });
    expect((await req('/api/join', { json: { first_name: 'Tyler', last_name: 'Brown', pin: '1111', resume: true } })).data.guest.id).toBe(t1.data.guest.id);
    // removing Tyler Baker gives Tyler Brown his short name back
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    await req(`/api/admin/guests/${t2.data.guest.id}`, { method: 'DELETE', admin: true });
    expect((await req('/api/me', { token: t1.data.token })).data.guest.name).toBe('Tyler B');
    // admin fixes a name with "First Last"
    await req(`/api/admin/guests/${t1.data.guest.id}`, { method: 'PUT', admin: true, json: { name: 'Tyler Cobb' } });
    expect((await req('/api/me', { token: t1.data.token })).data.guest.name).toBe('Tyler Cobb'); // clashes with Tyler C
  });
  it('requires a 4-digit PIN, locks out PIN guessing, and admin can reset it', async () => {
    expect((await req('/api/join', { json: { name: 'Nina' } })).data.error).toBe('pin_required');
    expect((await req('/api/join', { json: { name: 'Nina', pin: '12a4' } })).data.error).toBe('pin_required');
    expect((await req('/api/join', { json: { name: 'Nina', pin: '4321' } })).status).toBe(200);
    for (let i = 0; i < 8; i++) await req('/api/join', { json: { name: 'Nina', resume: true, pin: String(1000 + i) } });
    const locked = await req('/api/join', { json: { name: 'Nina', resume: true, pin: '4321' } });
    expect(locked.data.error).toBe('too_many_pin_tries');
    const guests = (await req('/api/admin/guests', { admin: true })).data.guests;
    const nina = guests.find((g: any) => g.name === 'Nina');
    expect(nina.has_pin).toBe(true);
    await req(`/api/admin/guests/${nina.id}`, { method: 'PUT', admin: true, json: { reset_pin: true } });
    // after a reset, the next sign-in sets a new PIN
    const back = await req('/api/join', { json: { name: 'Nina', resume: true, pin: '5555' } });
    expect(back.status).toBe(200);
    expect((await req('/api/join', { json: { name: 'Nina', resume: true, pin: '4321' } })).status).toBe(401);
    expect((await req('/api/join', { json: { name: 'Nina', resume: true, pin: '5555' } })).status).toBe(200);
  });
  it('rejects bad names and bad tokens', async () => {
    expect((await req('/api/join', { json: { name: '   ' } })).status).toBe(400);
    expect((await req('/api/me', { token: 'nope' })).status).toBe(401);
  });
});

describe('admin auth', () => {
  it('rejects wrong passcodes and unauthenticated admin calls', async () => {
    expect((await req('/api/admin/login', { json: { passcode: 'wrong' } })).status).toBe(401);
    expect((await req('/api/admin/queue')).status).toBe(401);
    expect((await req('/api/admin/queue', { admin: true })).status).toBe(200);
  });
});

describe('picks, locking, privacy, odds, scoring', () => {
  let tokens: string[] = [];
  let q1: any; // yes/no
  let q3: any; // 3-option

  it('autosaves and allows changes until lock', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    tokens = [];
    for (let i = 0; i < 130; i++) tokens.push(await join(`Guest ${i}`));
    const qs = await questions(tokens[0]);
    expect(qs).toHaveLength(46);
    q1 = qs[0];
    q3 = qs[2];
    expect((await req(`/api/picks/${q1.id}`, { method: 'PUT', token: tokens[0], json: { option_id: q1.options[1].id } })).status).toBe(200);
    expect((await req(`/api/picks/${q1.id}`, { method: 'PUT', token: tokens[0], json: { option_id: q1.options[0].id } })).status).toBe(200);
    const after = await questions(tokens[0]);
    expect(after[0].my_pick.option_id).toBe(q1.options[0].id);
    // an option from another question is rejected
    expect((await req(`/api/picks/${q1.id}`, { method: 'PUT', token: tokens[0], json: { option_id: q3.options[0].id } })).status).toBe(400);
  });

  it('hides everyone else\'s picks, counts and payouts before lock', async () => {
    // Example A split: 104 Yes / 26 No
    for (let i = 0; i < 130; i++) {
      await req(`/api/picks/${q1.id}`, { method: 'PUT', token: tokens[i], json: { option_id: q1.options[i < 104 ? 0 : 1].id } });
    }
    const qs = await questions(tokens[5]);
    const open = qs[0];
    expect(open.status).toBe('open');
    expect(open.total_picks).toBeNull();
    for (const o of open.options) expect(Object.keys(o).sort()).toEqual(['id', 'label']);
    const b = await board();
    expect(JSON.stringify(b)).not.toContain(q1.options[0].id); // no option-level data for open questions
    const fq = b.feed.find((f: any) => f.id === q1.id);
    expect(fq.correct_points).toBeNull();
  });

  it('locks via global lock time, rejects late picks, freezes odds (example A)', async () => {
    await db.q(`update events set lock_at = now() - interval '1 minute'`);
    const late = await req(`/api/picks/${q1.id}`, { method: 'PUT', token: tokens[0], json: { option_id: q1.options[1].id } });
    expect(late.status).toBe(409);
    const qs = await questions(tokens[0]);
    const locked = qs[0];
    expect(locked.status).toBe('locked');
    expect(locked.options.map((o: any) => [o.count, o.points])).toEqual([[104, 13], [26, 49]]);
    expect(locked.options[0].share).toBeCloseTo(0.8, 5);
    // every question locked by the global time
    expect(qs.every((q) => q.status === 'locked')).toBe(true);
  });

  it('example B: 4 options split 60/40/20/10 pays 22/33/64/100', async () => {
    const fourWay = (qs: any[]) => qs.find((q) => q.prompt === 'Who hits the floor first after the first dance?');
    const q19 = fourWay(await questions(tokens[0]));
    await req(`/api/admin/questions/${q19.id}/reopen`, { admin: true, json: { minutes: 10 } });
    const split = [60, 40, 20, 10];
    let g = 0;
    for (let opt = 0; opt < 4; opt++) for (let n = 0; n < split[opt]; n++) {
      const r = await req(`/api/picks/${q19.id}`, { method: 'PUT', token: tokens[g++], json: { option_id: q19.options[opt].id } });
      expect(r.status).toBe(200);
    }
    await req(`/api/admin/questions/${q19.id}/lock`, { admin: true, json: {} });
    const after = fourWay(await questions(tokens[0]));
    expect(after.options.map((o: any) => o.points)).toEqual([22, 33, 64, 100]);
  });

  it('resolves, re-resolves and voids with scores recomputed from snapshots', async () => {
    const q1yes = q1.options[0].id, q1no = q1.options[1].id;
    expect((await req(`/api/admin/questions/${q1.id}/resolve`, { admin: true, json: { option_id: q1yes } })).status).toBe(200);
    let b = await board();
    const row = (name: string) => b.leaderboard.find((r: any) => r.name === name);
    expect(row('Guest 0').points).toBe(13);
    expect(row('Guest 120').points).toBe(0); // picked No
    expect(b.feed.find((f: any) => f.id === q1.id).correct_points).toBe(13);
    // re-resolve to No: No pickers now get 49, Yes pickers 0
    await req(`/api/admin/questions/${q1.id}/resolve`, { admin: true, json: { option_id: q1no } });
    b = await board();
    expect(row('Guest 0').points).toBe(0);
    expect(row('Guest 120').points).toBe(49);
    expect(row('Guest 120').correct).toBe(1);
    void q1yes;
  });
});

describe('scoring details', () => {
  it('re-resolve recomputes, void removes, wrong picks score 0', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const a = await join('Ann'), b = await join('Bob'), c = await join('Cat');
    const qs = await questions(a);
    const q = qs[0];
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: a, json: { option_id: q.options[0].id } });
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: b, json: { option_id: q.options[0].id } });
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: c, json: { option_id: q.options[1].id } });
    // resolving an open question locks it first
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    // p(yes) = 3/5 -> 10/0.6=16.7 -> 17 ; p(no) = 2/5 -> 25
    let bd = await board();
    const pts = (n: string) => bd.leaderboard.find((r: any) => r.name === n).points;
    expect([pts('Ann'), pts('Bob'), pts('Cat')]).toEqual([17, 17, 0]);
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[1].id } });
    bd = await board();
    expect([pts('Ann'), pts('Bob'), pts('Cat')]).toEqual([0, 0, 25]);
    await req(`/api/admin/questions/${q.id}/void`, { admin: true, json: {} });
    bd = await board();
    expect([pts('Ann'), pts('Bob'), pts('Cat')]).toEqual([0, 0, 0]);
    // reopen after void then lock again recomputes a fresh snapshot
    await req(`/api/admin/questions/${q.id}/reopen`, { admin: true, json: { minutes: 5 } });
    const re = (await questions(a))[0];
    expect(re.status).toBe('open');
    expect(re.options[0].points).toBeUndefined();
  });

  it('weight and fixed-odds override', async () => {
    const a = await join('Dee');
    const qs = await questions(a);
    const q = qs[1];
    await req(`/api/admin/questions/${q.id}`, { method: 'PUT', admin: true, json: { weight: 2, odds_override: 3 } });
    await req(`/api/admin/questions/${q.id}/lock`, { admin: true, json: {} });
    const after = (await questions(a))[1];
    expect(after.options.map((o: any) => o.points)).toEqual([60, 60]);
    // weight frozen after lock
    await req(`/api/admin/questions/${q.id}`, { method: 'PUT', admin: true, json: { weight: 5 } });
    const [row] = await db.q(`select weight from questions where id = $1`, [q.id]);
    expect(Number(row.weight)).toBe(2);
  });

  it('reports feed the results queue but never score', async () => {
    const t1 = await join('Eve'), t2 = await join('Fin'), t3 = await join('Gus');
    const qs = await questions(t1);
    const q = qs[2]; // 3 options, still open
    expect((await req(`/api/reports/${q.id}`, { method: 'PUT', token: t1, json: { option_id: q.options[1].id } })).status).toBe(409);
    await req(`/api/admin/questions/${q.id}/lock`, { admin: true, json: {} });
    await req(`/api/reports/${q.id}`, { method: 'PUT', token: t1, json: { option_id: q.options[1].id } });
    await req(`/api/reports/${q.id}`, { method: 'PUT', token: t2, json: { option_id: q.options[1].id } });
    await req(`/api/reports/${q.id}`, { method: 'PUT', token: t3, json: { option_id: q.options[0].id } });
    await req(`/api/reports/${q.id}`, { method: 'PUT', token: t3, json: { option_id: q.options[1].id } }); // edit
    const queue = (await req('/api/admin/queue', { admin: true })).data;
    const item = queue.pending.find((p: any) => p.id === q.id);
    expect(item.report_total).toBe(3);
    expect(item.suggested_option_id).toBe(q.options[1].id);
    const bd = await board();
    expect(bd.feed.find((f: any) => f.id === q.id).status).toBe('locked');
    await req(`/api/admin/questions/${q.id}/reject-reports`, { admin: true, json: {} });
    const q2 = (await req('/api/admin/queue', { admin: true })).data.pending.find((p: any) => p.id === q.id);
    expect(q2.report_total).toBe(0);
  });
});

describe('tiebreaker ranking', () => {
  const mk = (name: string, points: number, tb: number | null, at = 0) => ({
    guest_id: name, name, paid: true, joined_at: new Date(0), points, correct: 0,
    tb_value: tb, tb_at: tb == null ? null : new Date(1000 + at),
  });
  it('shows T-n until the actual number is entered', () => {
    const r = rankRows([mk('A', 50, 20), mk('B', 50, 25), mk('C', 10, 1)], null, true, null);
    expect(r.map((x) => x.rank_label)).toEqual(['T-1', 'T-1', '3']);
  });
  it('under beats over, closest wins, earlier submission, skipped last', () => {
    const rows = [
      mk('Over1', 50, 23), mk('Under3', 50, 19), mk('Exact', 50, 22), mk('Skip', 50, null),
      mk('Under1', 50, 21, 5), mk('Under1early', 50, 21, 1), mk('Over5', 50, 27), mk('Low', 5, 22),
    ];
    const r = rankRows(rows, 22, true, null);
    expect(r.map((x) => x.name)).toEqual(['Exact', 'Under1early', 'Under1', 'Under3', 'Over1', 'Over5', 'Skip', 'Low']);
    expect(r.map((x) => x.rank_label)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });
  it('end to end through the API', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const a = await join('Al'), b = await join('Bo'), c = await join('Cy');
    const qs = await questions(a);
    const tb = qs.find((q) => q.type === 'numeric');
    expect(qs[qs.length - 1].id).toBe(tb.id);
    await req(`/api/picks/${tb.id}`, { method: 'PUT', token: a, json: { numeric_value: 25 } }); // over by 3
    await req(`/api/picks/${tb.id}`, { method: 'PUT', token: b, json: { numeric_value: 18 } }); // under by 4
    let bd = await board();
    expect(bd.leaderboard.map((r: any) => r.rank_label)).toEqual(['T-1', 'T-1', 'T-1']);
    await req(`/api/admin/questions/${tb.id}/resolve`, { admin: true, json: { numeric_actual: 22 } });
    bd = await board();
    expect(bd.leaderboard.map((r: any) => r.name)).toEqual(['Bo', 'Al', 'Cy']);
    expect(bd.tiebreaker_actual).toBe(22);
  });
});

describe('payout modes', () => {
  const mk = (name: string, points: number, paid = true, joined = 0) => ({
    guest_id: name, name, paid, joined_at: new Date(joined), points, correct: 0, tb_value: null, tb_at: null,
  });
  const rows = [mk('A', 90), mk('B', 90), mk('C', 70), mk('D', 60), mk('E', 99, false), mk('F', 95, true, 5000)];
  const ranked = rankRows(rows, null, true, new Date(1000)); // F joined after lock
  it('only paid guests who joined before lock are eligible; pot counts all paid', () => {
    expect(ranked.filter((r) => r.eligible).map((r) => r.name)).toEqual(['A', 'B', 'C', 'D']);
    const p = computePayout(ranked, { mode: 'winner_takes_all', buyInCents: 2000, split: [60, 30, 10], tiebreakerKnown: true });
    expect(p.pot_cents).toBe(5 * 2000);
  });
  it('winner_takes_all', () => {
    const p = computePayout(ranked, { mode: 'winner_takes_all', buyInCents: 2000, split: [60, 30, 10], tiebreakerKnown: false });
    expect(p.winners).toEqual([{ guest_id: 'A', name: 'A', place: 1, amount_cents: 10000 }]);
    expect(p.provisional).toBe(true); // A and B tied, tiebreaker not in
  });
  it('split_ties', () => {
    const p = computePayout(ranked, { mode: 'split_ties', buyInCents: 2000, split: [60, 30, 10], tiebreakerKnown: false });
    expect(p.winners.map((w) => [w.name, w.amount_cents])).toEqual([['A', 5000], ['B', 5000]]);
  });
  it('newlyweds share comes off the top; winners split the rest', () => {
    const p = computePayout(ranked, { mode: 'split_ties', buyInCents: 2000, split: [60, 30, 10], tiebreakerKnown: true, couplePct: 25 });
    expect([p.pot_cents, p.couple_cents, p.prize_cents]).toEqual([10000, 2500, 7500]);
    expect(p.winners.map((w) => w.amount_cents)).toEqual([3750, 3750]);
    expect(p.couple_cents + p.winners.reduce((s, w) => s + w.amount_cents, 0)).toBe(p.pot_cents);
  });
  it('top3 with odd cents', () => {
    const p = computePayout(ranked, { mode: 'top3', buyInCents: 1999, split: [60, 30, 10], tiebreakerKnown: true });
    expect(p.winners.map((w) => [w.name, w.amount_cents])).toEqual([['A', 5998], ['B', 2998], ['C', 999]]);
    expect(p.winners.reduce((s, w) => s + w.amount_cents, 0)).toBe(5 * 1999);
  });
});

describe('hide from TV and winner reveal', () => {
  it('hides a name on public boards but keeps scoring; reveal toggles', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const t = await join('Rude Name'); await join('Nice Name');
    const q = (await questions(t))[0];
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: t, json: { option_id: q.options[0].id } });
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    const g = (await req('/api/admin/guests', { admin: true })).data.guests.find((x: any) => x.full_name === 'Rude Name');
    await req(`/api/admin/guests/${g.id}`, { method: 'PUT', admin: true, json: { hidden_on_tv: true } });
    const b = await board();
    expect(JSON.stringify(b)).not.toContain('Rude N');
    const row = b.leaderboard.find((r: any) => r.guest_id === g.id);
    expect(row).toMatchObject({ name: 'Hidden guest', hidden: true, rank: 1 });
    expect(row.points).toBeGreaterThan(0);
    expect(b.feed.find((f: any) => f.id === q.id).correct_count).toBe(1);
    expect(b.reveal).toBe(false);
    // the couple can never take a percentage, even if one is sent
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { couple_cut_pct: 50 } });
    await req('/api/admin/guests/' + g.id, { method: 'PUT', admin: true, json: { paid: true } });
    const bb = await board();
    expect([bb.payout.pot_cents, bb.payout.couple_cents, bb.payout.winners[0].amount_cents]).toEqual([2000, 0, 2000]);
    await req('/api/admin/reveal', { admin: true, json: { show: true } });
    expect((await board()).reveal).toBe(true);
    await req('/api/admin/reveal', { admin: true, json: { show: false } });
    expect((await board()).reveal).toBe(false);
  });
});

describe('honeymoon fund gifts', () => {
  it('pledges become fund money only when received, and never touch the prize pot', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const t = await join('Aunt Linda');
    // off until an admin turns them on
    expect((await req('/api/event')).data.event.gifts_on).toBe(false);
    expect((await req('/api/gifts', { token: t, json: { amount_cents: 2500 } })).status).toBe(409);
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { gifts_on: true } });
    const g = (await req('/api/admin/guests', { admin: true })).data.guests[0];
    await req(`/api/admin/guests/${g.id}`, { method: 'PUT', admin: true, json: { paid: true } });
    expect((await req('/api/gifts', { token: t, json: { amount_cents: 50 } })).status).toBe(400);
    await req('/api/gifts', { token: t, json: { amount_cents: 2500 } });
    await req('/api/gifts', { token: t, json: { amount_cents: 5000 } }); // changes the open pledge
    let mine = (await req('/api/gifts', { token: t })).data.gifts;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ amount_cents: 5000, status: 'pledged' });
    let b = await board();
    expect(b.fund).toEqual({ pot_share_cents: 0, gifts_cents: 0, gift_count: 0, total_cents: 0 });
    const list = (await req('/api/admin/gifts', { admin: true })).data;
    expect(list.totals.pledged_cents).toBe(5000);
    await req(`/api/admin/gifts/${list.gifts[0].id}`, { method: 'PUT', admin: true, json: { received: true } });
    await req('/api/admin/gifts', { admin: true, json: { name: 'Grandma Rose', amount_cents: 10000 } }); // not playing
    b = await board();
    expect(b.fund).toEqual({ pot_share_cents: 0, gifts_cents: 15000, gift_count: 2, total_cents: 15000 });
    expect(b.pot_cents).toBe(2000);                         // pot unchanged by gifts
    expect(b.payout.winners[0].amount_cents).toBe(2000);    // winner gets the whole pot
    const ev = (await req('/api/event')).data;
    expect(ev.fund_cents).toBe(15000);
    // a received gift can't be cancelled by the guest
    await req('/api/gifts/pledge', { method: 'DELETE', token: t });
    expect((await req('/api/gifts', { token: t })).data.gifts).toHaveLength(1);
    // gifts can be turned off
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { gifts_on: false } });
    expect((await req('/api/gifts', { token: t, json: { amount_cents: 1000 } })).status).toBe(409);
    const csv = await req('/api/admin/export/gifts.csv', { admin: true });
    expect(csv.data).toContain('Grandma Rose,100.00,received');
  });
});

describe('for fun only', () => {
  it('removes all money but keeps points, ranks, champions and gifts', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { gifts_on: true } });
    const a = await join('Ana'), b = await join('Ben');
    const q = (await questions(a))[0];
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: a, json: { option_id: q.options[0].id } });
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    const g = (await req('/api/admin/guests', { admin: true })).data.guests.find((x: any) => x.name === 'Ben');
    await req(`/api/admin/guests/${g.id}`, { method: 'PUT', admin: true, json: { paid: true } });
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { fun_only: true, prize_note: 'A bottle of champagne' } });
    const bd = await board();
    expect(bd.event).toMatchObject({ fun_only: true, buy_in_cents: 0, couple_cut_pct: 0, prize_note: 'A bottle of champagne' });
    expect([bd.pot_cents, bd.payout.couple_cents, bd.fund.pot_share_cents]).toEqual([0, 0, 0]);
    expect(bd.payout.winners).toEqual([expect.objectContaining({ name: 'Ana', amount_cents: 0 })]); // unpaid Ana can be champion
    expect(bd.leaderboard.every((r: any) => r.eligible)).toBe(true);
    await req('/api/gifts', { token: b, json: { amount_cents: 2000 } });
    expect((await req('/api/gifts', { token: b })).data.gifts).toHaveLength(1);       // gifts still work
    // admin still sees the real money settings, and turning fun-only off restores them
    const raw = (await req('/api/admin/settings', { admin: true })).data.event;
    expect([raw.buy_in_cents, raw.fun_only]).toEqual([2000, true]);
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { fun_only: false } });
    const back = await board();
    expect([back.event.buy_in_cents, back.pot_cents]).toEqual([2000, 2000]);
  });
});

describe("winner's optional donation", () => {
  it('only the winner, only after the reveal, up to their winnings; private from the public board', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const w = await join('Winnie'), l = await join('Lou');
    const q = (await questions(w))[0];
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: w, json: { option_id: q.options[0].id } });
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    for (const g of (await req('/api/admin/guests', { admin: true })).data.guests)
      await req(`/api/admin/guests/${g.id}`, { method: 'PUT', admin: true, json: { paid: true } });
    // pot $40, Winnie wins it all
    expect((await req('/api/winnings', { token: w })).data.winner).toBe(false);                  // not revealed yet
    expect((await req('/api/winnings', { token: w, json: { amount_cents: 1000 } })).status).toBe(409);
    await req('/api/admin/reveal', { admin: true, json: { show: true } });
    clearBoardCache();
    expect((await req('/api/winnings', { token: w })).data).toMatchObject({ winner: true, amount_cents: 4000, gift: null });
    expect((await req('/api/winnings', { token: l })).data.winner).toBe(false);
    expect((await req('/api/winnings', { token: l, json: { amount_cents: 500 } })).status).toBe(403);
    expect((await req('/api/winnings', { token: w, json: { amount_cents: 5000 } })).status).toBe(400); // more than won
    await req('/api/winnings', { token: w, json: { amount_cents: 1000 } });
    await req('/api/winnings', { token: w, json: { amount_cents: 1500 } });                     // change of heart
    expect((await req('/api/winnings', { token: w })).data.gift).toMatchObject({ amount_cents: 1500, status: 'pledged' });
    const bd = await board();
    expect(JSON.stringify(bd)).not.toContain('1500');                                              // not public
    expect(bd.payout.winners[0].amount_cents).toBe(4000);                                          // payout unchanged
    const admin = (await req('/api/admin/gifts', { admin: true })).data.gifts;
    expect(admin).toEqual([expect.objectContaining({ name: 'Winnie', amount_cents: 1500, kind: 'winnings' })]);
    // not mixed up with regular gifts
    expect((await req('/api/gifts', { token: w })).data.gifts).toHaveLength(0);
    await req('/api/winnings', { method: 'DELETE', token: w });                                    // "no thanks" after all
    expect((await req('/api/admin/gifts', { admin: true })).data.gifts).toHaveLength(0);
  });
});

describe('settings saved as text-inside-JSON by older versions', () => {
  it('are repaired and never break the settings screen', async () => {
    await resetDb();
    await db.q(`update events set payout_split = to_jsonb('[50,30,20]'::text)`);   // what the live driver used to store
    await db.q(`insert into audit_log (event_id, action, detail) select id, 'settings_update', to_jsonb('{"a":1}'::text) from events`);
    // a freshly started server instance runs the repair
    const mod = await import('../worker/app');
    mod.resetSchemaCheck();
    const fresh = mod.createApp((env: any) => env.__db);
    const login = await fresh.request('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode: 'letmein' }) }, env());
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const r = await fresh.request('/api/admin/settings', { headers: { cookie } }, env());
    expect(((await r.json()) as any).event.payout_split).toEqual([50, 30, 20]);
    const [row] = await db.q(`select jsonb_typeof(payout_split) as t from events`);
    expect(row.t).toBe('array');
  });
});

describe('color themes', () => {
  it('defaults to speakeasy, accepts known themes, rejects others', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    expect((await req('/api/event')).data.event.theme).toBe('speakeasy');
    expect((await req('/api/admin/settings', { method: 'PUT', admin: true, json: { theme: 'neon' } })).status).toBe(400);
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { theme: 'emerald' } });
    expect((await board()).event.theme).toBe('emerald');
  });
});

describe('payment options', () => {
  it('saves Apple Cash phone + message, serves the Zelle QR image, and hides both in fun-only mode', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    expect((await req('/api/admin/settings', { method: 'PUT', admin: true, json: { apple_pay_phone: '12' } })).status).toBe(400);
    const r = await req('/api/admin/settings', { method: 'PUT', admin: true, json: { apple_pay_phone: '(555) 123-4567', pay_message: 'Buy-in {amount} from {name}' } });
    expect(r.status).toBe(200);
    expect(r.data.event.apple_pay_phone).toBe('+15551234567');
    expect((await req('/api/pay/zelle-qr')).status).toBe(404);
    expect((await req('/api/admin/pay/zelle-qr', { method: 'PUT', admin: true, json: { data_url: 'data:text/html;base64,PGI+' } })).status).toBe(400);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    expect((await req('/api/admin/pay/zelle-qr', { method: 'PUT', json: { data_url: 'data:image/png;base64,' + png } })).status).toBe(401);
    expect((await req('/api/admin/pay/zelle-qr', { method: 'PUT', admin: true, json: { data_url: 'data:image/png;base64,' + png } })).status).toBe(200);
    let ev = (await req('/api/event')).data.event;
    expect(ev.apple_pay_phone).toBe('+15551234567');
    expect(ev.pay_message).toBe('Buy-in {amount} from {name}');
    expect(ev.zelle_qr_at).toBeTruthy();
    const img = await app.request('/api/pay/zelle-qr', {}, env());
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await img.arrayBuffer()).slice(1, 4)).toEqual(new Uint8Array([80, 78, 71])); // "PNG"
    // the polled board stays small: no image data in it
    expect(JSON.stringify((await req('/api/board')).data)).not.toContain(png.slice(0, 20));
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { fun_only: true } });
    ev = (await req('/api/event')).data.event;
    expect(ev.apple_pay_phone).toBe('');
    expect(ev.zelle_qr_at).toBeNull();
    expect((await req('/api/pay/zelle-qr')).status).toBe(404);
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { fun_only: false } });
    expect((await req('/api/admin/pay/zelle-qr', { method: 'DELETE', admin: true })).status).toBe(200);
    expect((await req('/api/pay/zelle-qr')).status).toBe(404);
  });

  it('adds the payment columns to an older database automatically', async () => {
    await resetDb();
    await pg.exec(`drop table issues; drop table event_images; alter table events drop column apple_pay_phone, drop column pay_message, drop column zelle_qr_at; alter table guests drop column paid_claimed_at, drop column paid_method, drop column paid_claim_rejected_at, drop column paid_note, drop column for_fun, drop column fun_locked; alter table events drop column allow_fun_play;`);
    (await import('../worker/app')).resetSchemaCheck();
    const ev = (await req('/api/event')).data.event;
    expect(ev.apple_pay_phone).toBe('');
    expect(ev.pay_message).toContain('{name}');
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    expect((await req('/api/admin/pay/zelle-qr', { method: 'DELETE', admin: true })).status).toBe(200);
  });
});

describe('paid claims', () => {
  it('guest says paid -> admin sees it to check -> confirm or not received', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const t = await join('Claimy C');
    expect((await req('/api/me', { token: t })).data.guest.paid_claimed_at).toBeNull();
    expect((await req('/api/me/paid-claim', { json: { method: 'zelle' } })).status).toBe(401);
    const r = await req('/api/me/paid-claim', { token: t, json: { method: 'apple_cash' } });
    expect(r.status).toBe(200);
    expect(r.data.paid_method).toBe('apple_cash');
    expect((await req('/api/admin/guests/awaiting', { admin: true })).data.awaiting).toBe(1);
    let list = (await req('/api/admin/guests', { admin: true })).data.guests;
    expect(list[0].name).toBe('Claimy C'); // to-check guests sort first
    expect(list[0].paid_claimed_at).toBeTruthy();
    // a claim is not a payment: the pot doesn't change
    expect((await req('/api/event')).data.pot_cents).toBe(0);
    const id = list[0].id;
    await req(`/api/admin/guests/${id}`, { method: 'PUT', admin: true, json: { claim: 'reject' } });
    let me = (await req('/api/me', { token: t })).data.guest;
    expect(me.paid_claimed_at).toBeNull();
    expect(me.paid_claim_rejected_at).toBeTruthy();
    expect((await req('/api/admin/guests/awaiting', { admin: true })).data.awaiting).toBe(0);
    await req('/api/me/paid-claim', { token: t, json: { method: 'zelle' } });
    me = (await req('/api/me', { token: t })).data.guest;
    expect(me.paid_claim_rejected_at).toBeNull();
    // "other" needs a note saying how
    expect((await req('/api/me/paid-claim', { token: t, json: { method: 'other' } })).status).toBe(400);
    expect((await req('/api/me/paid-claim', { token: t, json: { method: 'other', note: '  cash to   Christie ' } })).data.paid_note).toBe('cash to Christie');
    expect((await req('/api/admin/guests', { admin: true })).data.guests[0].paid_note).toBe('cash to Christie');
    // undo, re-claim, then confirm
    await req('/api/me/paid-claim', { method: 'DELETE', token: t });
    expect((await req('/api/admin/guests/awaiting', { admin: true })).data.awaiting).toBe(0);
    await req('/api/me/paid-claim', { token: t, json: { method: 'zelle' } });
    await req(`/api/admin/guests/${id}`, { method: 'PUT', admin: true, json: { paid: true } });
    me = (await req('/api/me', { token: t })).data.guest;
    expect(me.paid).toBe(true);
    expect((await req('/api/admin/guests/awaiting', { admin: true })).data.awaiting).toBe(0);
    expect((await req('/api/event')).data.pot_cents).toBe(2000);
    // fun-only: no buy-in to claim
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { fun_only: true } });
    expect((await req('/api/me/paid-claim', { token: await join('Other O'), json: { method: 'zelle' } })).status).toBe(400);
  });
});

describe('reset scopes', () => {
  it('each reset clears only its part', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const t = await join('Resetty R');
    const [q] = await questions(t);
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: t, json: { option_id: q.options[0].id } });
    const gid = (await req('/api/admin/guests', { admin: true })).data.guests[0].id;
    await req(`/api/admin/guests/${gid}`, { method: 'PUT', admin: true, json: { paid: true } });
    await req(`/api/admin/questions/${q.id}/lock`, { admin: true, json: {} });
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    const reset = (scope: string) => req('/api/admin/reset', { admin: true, json: { confirm: 'RESET', scope } });
    expect((await req('/api/admin/reset', { admin: true, json: { confirm: 'RESET', scope: 'nope' } })).status).toBe(400);

    expect((await reset('payments')).data.counts.payments).toBe(1);
    expect((await req('/api/me', { token: t })).data.guest.paid).toBe(false);
    expect((await questions(t))[0].my_pick).toBeTruthy();

    const r = await reset('results');
    expect(r.data.counts.questions).toBe(1);
    let q1 = (await questions(t))[0];
    expect(q1.status).toBe('open');
    expect(q1.my_pick).toBeTruthy(); // picks stay

    expect((await reset('picks')).data.counts.picks).toBe(1);
    q1 = (await questions(t))[0];
    expect(q1.my_pick).toBeFalsy();
    expect((await req('/api/me', { token: t })).status).toBe(200); // guest stays

    expect((await reset('guests')).data.counts.guests).toBe(1);
    expect((await req('/api/me', { token: t })).status).toBe(401);

    // Event ready: clears guests, keeps questions (incl. which are off) and records the time
    const before = (await req('/api/admin/questions', { admin: true })).data.questions.map((x: any) => [x.id, x.prompt, x.status]);
    await req(`/api/admin/questions/${before[2][0]}`, { method: 'PUT', admin: true, json: { status: 'draft' } });
    await join('Tester One');
    const rd = await reset('ready');
    expect(rd.data.counts.guests).toBe(1);
    const after = (await req('/api/admin/questions', { admin: true })).data.questions;
    expect(after.length).toBe(before.length);
    expect(after[2].status).toBe('draft');
    expect(after[3].prompt).toBe(before[3][1]);
    expect((await req('/api/admin/settings', { admin: true })).data.event.ready_at).toBeTruthy();
  });
});

describe('problem reports', () => {
  it('guests (signed in or not) can report; admin sees, resolves and deletes; reset clears them', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const t = await join('Reporter R');
    expect((await req('/api/issues', { token: t, json: { message: 'x' } })).status).toBe(400);
    expect((await req('/api/issues', { token: t, json: { message: 'My pick will not save', page: '/play', name: 'Ignored' } })).status).toBe(200);
    expect((await req('/api/issues', { json: { message: "Can't sign in", page: '/', name: 'Uncle Bob' } })).status).toBe(200);
    let r = (await req('/api/admin/issues', { admin: true })).data;
    expect(r.open).toBe(2);
    const mine = r.issues.find((i: any) => i.message === 'My pick will not save');
    expect(mine.name).toBe('Reporter R'); // logged under the signed-in guest, not the typed name
    expect(mine.signed_in).toBe(true);
    expect(r.issues.find((i: any) => i.name === 'Uncle Bob').signed_in).toBe(false);
    expect((await req('/api/admin/issues', {})).status).toBe(401);
    await req(`/api/admin/issues/${mine.id}`, { method: 'PUT', admin: true, json: { status: 'resolved' } });
    expect((await req('/api/admin/issues/count', { admin: true })).data.open).toBe(1);
    // rate limit: 5 per 15 minutes per guest
    for (let i = 0; i < 4; i++) await req('/api/issues', { token: t, json: { message: 'again ' + i } });
    expect((await req('/api/issues', { token: t, json: { message: 'one too many' } })).status).toBe(429);
    await req(`/api/admin/issues/${mine.id}`, { method: 'DELETE', admin: true });
    expect((await req('/api/admin/issues', { admin: true })).data.issues.some((i: any) => i.id === mine.id)).toBe(false);
    await req('/api/admin/reset', { admin: true, json: { confirm: 'RESET', scope: 'ready' } });
    expect((await req('/api/admin/issues', { admin: true })).data.issues).toHaveLength(0);
  });
});

describe('changing a question type', () => {
  it('rebuilds answers, asks before clearing picks, and refuses once locked or for the tiebreaker', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const t = await join('Typey T');
    const q = (await questions(t)).find((x: any) => x.type === 'yes_no');
    const put = (json: any) => req(`/api/admin/questions/${q.id}`, { method: 'PUT', admin: true, json });
    expect((await put({ type: 'multiple_choice', options: [{ label: 'Only one' }] })).data.error).toBe('need_2_to_12_options');
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: t, json: { option_id: q.options[0].id } });
    const ask = await put({ type: 'multiple_choice', options: [{ label: 'Red' }, { label: 'Blue' }, { label: 'Green' }] });
    expect(ask.status).toBe(409);
    expect(ask.data).toMatchObject({ error: 'type_change_clears_picks', picks: 1 });
    expect((await put({ type: 'multiple_choice', options: [{ label: 'Red' }, { label: 'Blue' }, { label: 'Green' }], clear_picks: true })).status).toBe(200);
    let after = (await questions(t)).find((x: any) => x.id === q.id);
    expect(after.type).toBe('multiple_choice');
    expect(after.options.map((o: any) => o.label)).toEqual(['Red', 'Blue', 'Green']);
    expect(after.my_pick).toBeFalsy();
    expect((await put({ type: 'over_under' })).status).toBe(200);
    after = (await questions(t)).find((x: any) => x.id === q.id);
    expect(after.options.map((o: any) => o.label)).toEqual(['Over', 'Under']);
    const tb = (await req('/api/admin/settings', { admin: true })).data.event.tiebreaker_question_id;
    expect((await req(`/api/admin/questions/${tb}`, { method: 'PUT', admin: true, json: { type: 'yes_no' } })).data.error).toBe('tiebreaker_must_stay_number');
    await req(`/api/admin/questions/${q.id}/lock`, { admin: true, json: {} });
    expect((await put({ type: 'yes_no' })).data.error).toBe('type_locked');
  });
});

describe('playing for fun next to buy-in players', () => {
  it('for-fun players rank on the board but never win money', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { prize_paid_only: false } }); // even then, for-fun never wins
    const fun = (await req('/api/join', { json: { first_name: 'Fun', last_name: 'Fran', pin: '1111', for_fun: true } })).data;
    const paid = (await req('/api/join', { json: { first_name: 'Paid', last_name: 'Pat', pin: '2222' } })).data;
    expect((await req('/api/me', { token: fun.token })).data.guest.for_fun).toBe(true);
    const gid = (await req('/api/admin/guests', { admin: true })).data.guests.find((g: any) => g.full_name === 'Paid Pat').id;
    await req(`/api/admin/guests/${gid}`, { method: 'PUT', admin: true, json: { paid: true } });
    // Fun Fran gets the answer right, Paid Pat doesn't
    const [q] = await questions(fun.token);
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: fun.token, json: { option_id: q.options[0].id } });
    await req(`/api/picks/${q.id}`, { method: 'PUT', token: paid.token, json: { option_id: q.options[1].id } });
    await req(`/api/admin/questions/${q.id}/lock`, { admin: true, json: {} });
    await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    const board = (await req('/api/board')).data;
    const fran = board.leaderboard.find((r: any) => r.name === 'Fun F');
    expect(fran.rank).toBe(1);
    expect(fran.for_fun).toBe(true);
    expect(fran.eligible).toBe(false);
    expect(board.payout.winners.map((w: any) => w.guest_id)).toEqual([gid]); // money goes to the best buy-in player
    // switching: paid guests can't switch to fun; claiming payment switches back to buy-in
    expect((await req('/api/me/mode', { token: paid.token, json: { for_fun: true } })).status).toBe(409);
    await req('/api/me/paid-claim', { token: fun.token, json: { method: 'zelle' } });
    expect((await req('/api/me', { token: fun.token })).data.guest.for_fun).toBe(false);
    expect((await req('/api/me/mode', { token: fun.token, json: { for_fun: true } })).data.for_fun).toBe(true);
    expect((await req('/api/me', { token: fun.token })).data.guest.paid_claimed_at).toBeNull();
    // admin marks the for-fun player paid by accident, then undoes it: they go back to "for fun"
    const franId = (await req('/api/admin/guests', { admin: true })).data.guests.find((g: any) => g.full_name === 'Fun Fran').id;
    await req(`/api/admin/guests/${franId}`, { method: 'PUT', admin: true, json: { paid: true } });
    expect((await req('/api/board')).data.leaderboard.find((r: any) => r.name === 'Fun F')).toMatchObject({ for_fun: false, eligible: true });
    await req(`/api/admin/guests/${franId}`, { method: 'PUT', admin: true, json: { paid: false } });
    expect((await req('/api/board')).data.leaderboard.find((r: any) => r.name === 'Fun F')).toMatchObject({ for_fun: true, eligible: false });
    expect((await req('/api/admin/guests', { admin: true })).data.guests.find((g: any) => g.id === franId).for_fun).toBe(true);
    // once picks are closed, a for-fun player can't buy in (results are already coming in)
    const late = (await req('/api/join', { json: { first_name: 'Late', last_name: 'Lou', pin: '3333', for_fun: true } })).data;
    await req('/api/admin/lock-all', { admin: true, json: {} });
    expect((await req('/api/me/mode', { token: late.token, json: { for_fun: false } })).data.error).toBe('picks_locked');
    expect((await req('/api/me/paid-claim', { token: late.token, json: { method: 'zelle' } })).data.error).toBe('picks_locked');
    // admin "fun only" (e.g. the couple): can't buy in, claim, or be marked paid
    const bride = (await req('/api/join', { json: { first_name: 'Christie', last_name: 'Bride', pin: '4444' } })).data;
    const brideId = bride.guest.id;
    await req(`/api/admin/guests/${brideId}`, { method: 'PUT', admin: true, json: { fun_locked: true } });
    expect((await req('/api/me', { token: bride.token })).data.guest).toMatchObject({ for_fun: true, fun_locked: true });
    expect((await req('/api/me/mode', { token: bride.token, json: { for_fun: false } })).data.error).toBe('fun_only_guest');
    expect((await req(`/api/admin/guests/${brideId}`, { method: 'PUT', admin: true, json: { paid: true } })).data.error).toBe('fun_only_guest');
    expect((await req('/api/board')).data.leaderboard.find((r: any) => r.guest_id === brideId)).toMatchObject({ for_fun: true, eligible: false });
    await req(`/api/admin/guests/${brideId}`, { method: 'PUT', admin: true, json: { fun_locked: false } });
    expect((await req(`/api/admin/guests/${brideId}`, { method: 'PUT', admin: true, json: { paid: true } })).status).toBe(200);
    expect((await req(`/api/admin/guests/${brideId}`, { method: 'PUT', admin: true, json: { fun_locked: true } })).data.error).toBe('unmark_paid_first');
    await req('/api/admin/settings', { method: 'PUT', admin: true, json: { allow_fun_play: false } });
    expect((await req('/api/me/mode', { token: paid.token, json: { for_fun: true } })).data.error).toBe('fun_play_off');
  });
});

describe('category ordering', () => {
  it('new and moved questions join the end of their category, for guests and admins', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    await req('/api/admin/questions', { admin: true, json: { type: 'yes_no', category: 'Ceremony', prompt: 'NEW ceremony question?' } });
    await req('/api/admin/questions', { admin: true, json: { type: 'yes_no', category: 'Grand Exit', prompt: 'Sparklers?' } });
    const t = await join('Order Tester');
    const qs = await questions(t);
    const cats = qs.map((q: any) => q.category);
    // categories are contiguous (no category appears in two places)
    const runs = cats.filter((c: string, i: number) => i === 0 || cats[i - 1] !== c);
    expect(new Set(runs).size).toBe(runs.length);
    const lastCeremony = qs.filter((q: any) => q.category === 'Ceremony').pop();
    expect(lastCeremony.prompt).toBe('NEW ceremony question?');
    // move a Toasts question into Guests -> it lands at the end of Guests
    const toast = qs.find((q: any) => q.category === 'Toasts');
    await req(`/api/admin/questions/${toast.id}`, { method: 'PUT', admin: true, json: { category: 'Guests' } });
    const admin = (await req('/api/admin/questions', { admin: true })).data.questions;
    const guests = admin.filter((q: any) => q.category === 'Guests');
    expect(guests[guests.length - 1].id).toBe(toast.id);
    const acats = admin.map((q: any) => q.category);
    const aruns = acats.filter((c: string, i: number) => i === 0 || acats[i - 1] !== c);
    expect(new Set(aruns).size).toBe(aruns.length);
  });
});

describe('scale and reset', () => {
  it('130 guests x 46 questions: board builds quickly', async () => {
    await resetDb();
    adminCookie = (await req('/api/admin/login', { json: { passcode: 'letmein' } })).headers.get('set-cookie')!.split(';')[0];
    const [e] = await db.q(`select id from events`);
    await db.q(`insert into guests (event_id, name, name_key, paid)
                select $1, 'Fake ' || i, 'fake ' || i, i % 2 = 0 from generate_series(1, 130) i`, [e.id]);
    await db.q(`insert into picks (guest_id, question_id, option_id, numeric_value)
                select g.id, q.id,
                       (select o.id from options o where o.question_id = q.id order by random() limit 1),
                       case when q.type = 'numeric' then 10 + floor(random() * 30) end
                  from guests g cross join questions q`);
    await req('/api/admin/lock-all', { admin: true, json: {} });
    const qs = (await req('/api/admin/questions', { admin: true })).data.questions;
    for (const q of qs.slice(0, 30)) {
      if (q.type !== 'numeric') await req(`/api/admin/questions/${q.id}/resolve`, { admin: true, json: { option_id: q.options[0].id } });
    }
    const t0 = performance.now();
    const bd = await board();
    const ms = performance.now() - t0;
    expect(bd.leaderboard).toHaveLength(130);
    expect(bd.pot_cents).toBe(65 * 2000);
    expect(ms).toBeLessThan(1000);
    console.log(`board with 130 guests built in ${ms.toFixed(0)}ms (in-process Postgres)`);
    const csv = await req('/api/admin/export/standings.csv', { admin: true });
    expect(csv.data.split('\n')).toHaveLength(131);
  });
  it('reset clears guests but keeps questions', async () => {
    const r = await req('/api/admin/reset', { admin: true, json: { confirm: 'RESET' } });
    expect(r.data.guests_removed).toBe(130);
    const qs = (await req('/api/admin/questions', { admin: true })).data.questions;
    expect(qs).toHaveLength(46);
    expect(qs.every((q: any) => q.status === 'open')).toBe(true);
    const log = (await req('/api/admin/audit', { admin: true })).data.log;
    expect(log[0].action).toBe('reset_all');
  });
});
