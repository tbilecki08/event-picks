import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { api, ApiError, cx, fmtTime, usePoll } from '../../lib';
import { Btn, Loading, Title } from '../../ui';
import Queue from './Queue';
import Questions from './Questions';
import Guests from './Guests';
import Settings from './Settings';
import Qr from './Qr';
import Fund from './Fund';
import Issues from './Issues';

export interface AdminEvent {
  id: string; slug: string; couple_names: string; wedding_date: string | null; timezone: string;
  buy_in_cents: number; payment_note: string; payout_mode: string; payout_split: number[];
  prize_paid_only: boolean; couple_cut_pct: number; gifts_on: boolean; fund_note: string; fun_only: boolean; prize_note: string; theme: string; lock_at: string | null; tiebreaker_question_id: string | null;
  apple_pay_phone?: string; pay_message?: string; zelle_qr_at?: string | null; ready_at?: string | null;
}

const Ctx = createContext<{ event: AdminEvent; reload: () => void } | null>(null);
export const useAdmin = () => useContext(Ctx)!;

/** Turn API error codes into plain words for the admin. */
export function errText(e: unknown) {
  if (e instanceof ApiError) {
    if (e.status === 401) return 'Signed out. Reload and enter the passcode.';
    if (e.code === 'unmark_paid_first') return 'They’re marked paid. Mark them unpaid (and refund them) first.';
    if (e.code === 'fun_only_guest') return 'This guest is set to fun only. Turn that off first (tap their name).';
    if (e.code === 'tiebreaker_must_stay_number') return 'The tiebreaker has to stay a number question.';
    if (e.code === 'type_locked') return 'This question is locked, so its type can’t change. Re-open it first.';
    if (e.code === 'need_2_to_12_options') return 'Multiple choice needs 2 to 12 answers.';
    return e.code.replace(/_/g, ' ');
  }
  return 'No connection. Try again.';
}

export default function Admin() {
  const [state, setState] = useState<'loading' | 'out' | 'in'>('loading');
  const [event, setEvent] = useState<AdminEvent | null>(null);

  const reload = useCallback(() => {
    api('/api/admin/settings').then((d) => { setEvent(d.event); setState('in'); })
      .catch((e) => setState(e instanceof ApiError && e.status === 401 ? 'out' : 'out'));
  }, []);
  useEffect(() => { reload(); }, [reload]);

  if (state === 'loading') return <Loading />;
  if (state === 'out' || !event) return <Login onIn={reload} />;

  const tab = ({ isActive }: { isActive: boolean }) =>
    cx('px-3 min-h-12 grid place-items-center text-sm font-semibold whitespace-nowrap rounded-md',
      isActive ? 'bg-gold text-ink' : 'text-ivory/80');

  return (
    <Ctx.Provider value={{ event, reload }}>
      <div className="max-w-2xl mx-auto pb-16">
        <nav className="no-print sticky top-0 z-20 bg-ink/95 backdrop-blur border-b border-gold/40 px-2 py-2 flex gap-1 overflow-x-auto">
          <NavLink end to="/admin" className={tab}>Results</NavLink>
          <NavLink to="/admin/questions" className={tab}>Questions</NavLink>
          <NavLink to="/admin/guests" className={tab}><GuestsTabLabel /></NavLink>
          <NavLink to="/admin/issues" className={tab}><IssuesTabLabel /></NavLink>
          <NavLink to="/admin/fund" className={tab}>Fund</NavLink>
          <NavLink to="/admin/settings" className={tab}>Settings</NavLink>
          <NavLink to="/admin/qr" className={tab}>QR signs</NavLink>
        </nav>
        <SignupCount funOnly={event.fun_only} />
        {!event.lock_at && (
          <div className="no-print m-3 rounded-md bg-oxblood border border-gold p-3 text-sm">
            <b className="text-gold">No global lock time set.</b> Picks stay open until you tap "Lock all now" or set a time in Settings.
          </div>
        )}
        {event.lock_at && new Date(event.lock_at) > new Date() && (
          <div className="no-print mx-3 mt-3 text-xs text-muted">Picks lock {fmtTime(event.lock_at, event.timezone, true)} ({event.timezone})</div>
        )}
        <div className="px-3 pt-3">
          <Routes>
            <Route index element={<Queue />} />
            <Route path="questions" element={<Questions />} />
            <Route path="guests" element={<Guests />} />
            <Route path="issues" element={<Issues />} />
            <Route path="fund" element={<Fund />} />
            <Route path="settings" element={<Settings />} />
            <Route path="qr" element={<Qr />} />
          </Routes>
        </div>
      </div>
    </Ctx.Provider>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true); setErr('');
    try { await api('/api/admin/login', { json: { passcode: pass } }); onIn(); }
    catch (e) {
      setErr(e instanceof ApiError && e.status === 429 ? 'Too many wrong tries. Wait 15 minutes.'
        : e instanceof ApiError && e.code === 'admin_not_configured' ? 'ADMIN_PASSCODE is not set on the server.'
        : e instanceof ApiError && e.code === 'wrong_passcode' ? 'Wrong passcode.'
        : e instanceof ApiError && e.code === 'event_not_found' ? 'Database connected, but the event is missing. Run supabase/setup_all.sql in Supabase.'
        : e instanceof ApiError && e.hint ? e.hint
        : e instanceof ApiError && e.status >= 500 ? 'The server can’t reach the database. Check DATABASE_URL in Cloudflare.'
        : 'Couldn’t sign in. Check your connection.');
    } finally { setBusy(false); }
  }
  return (
    <main className="max-w-sm mx-auto px-5 pt-16 space-y-6">
      <Title sub="Couple & bridal party only">The House</Title>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Admin passcode" autoComplete="current-password"
          className="w-full min-h-14 rounded-md bg-ivory text-ink px-4 text-lg" />
        <Btn type="submit" className="w-full" disabled={busy || !pass}>Enter</Btn>
        {err && <p className="text-red-300 text-sm text-center">{err}</p>}
      </form>
    </main>
  );
}

/** "Guests" tab with a badge when guests say they paid and are waiting for a check. */
function GuestsTabLabel() {
  const { data } = usePoll(() => api<{ awaiting: number }>('/api/admin/guests/awaiting'), 30000);
  const n = data?.awaiting ?? 0;
  return (
    <span className="flex items-center gap-1.5">
      Guests
      {n > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-oxblood text-gold text-[11px] font-bold grid place-items-center border border-gold/60" title={`${n} to check`}>{n}</span>}
    </span>
  );
}

/** "Issues" tab with a count of open problem reports. */
function IssuesTabLabel() {
  const { data } = usePoll(() => api<{ open: number }>('/api/admin/issues/count'), 30000);
  const n = data?.open ?? 0;
  return (
    <span className="flex items-center gap-1.5">
      Issues
      {n > 0 && <span className="min-w-5 h-5 px-1 rounded-full bg-oxblood text-gold text-[11px] font-bold grid place-items-center border border-gold/60" title={`${n} open`}>{n}</span>}
    </span>
  );
}

/** Shown on every admin tab: how many people have signed up (and paid). Updates every 30 seconds. */
function SignupCount({ funOnly }: { funOnly: boolean }) {
  const { data } = usePoll(() => api<{ total: number; paid: number; awaiting: number; for_fun: number }>('/api/admin/guests/awaiting'), 30000);
  if (!data) return null;
  return (
    <div className="no-print mx-3 mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      <span><b className="font-display text-xl text-gold">{data.total}</b> signed up</span>
      {!funOnly && <>
        <span className="text-muted">· {data.paid} paid</span>
        {data.awaiting > 0 && <span className="text-gold">· {data.awaiting} to check</span>}
        {data.for_fun > 0 && <span className="text-muted">· 🎈 {data.for_fun} for fun</span>}
      </>}
    </div>
  );
}
