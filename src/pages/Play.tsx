import { ReportProblem } from '../ReportProblem';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, usePoll, fmtTime, pct, cx, clearToken } from '../lib';
import { Btn, Chip, GuestNav, InfoBanner, Loading, ReportNudge, Title, type PublicEvent } from '../ui';
import { Navigate } from 'react-router-dom';
import { GiftCard } from '../GiftCard';
import { WinnerCard } from '../WinnerCard';

export interface QOption { id: string; label: string; count?: number; share?: number; points?: number | null }
export interface Question {
  id: string; category: string; prompt: string; type: string; weight: number; status: string;
  locks_at: string | null; options: QOption[]; total_picks: number | null;
  correct_option_id: string | null; numeric_actual: number | null;
  my_pick: { option_id: string | null; numeric_value: number | null } | null;
  my_report: string | null;
}
type Pick = { option_id?: string; numeric_value?: number };
type SaveState = 'saving' | 'saved' | 'retrying' | 'locked';

const PENDING_KEY = 'pb_pending';
const loadPending = (): Record<string, Pick> => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '{}'); } catch { return {}; } };
const storePending = (p: Record<string, Pick>) => { try { localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch {} };

export default function Play() {
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [pot, setPot] = useState(0);
  const [fund, setFund] = useState(0);
  const [reveal, setReveal] = useState(false);
  const [unauth, setUnauth] = useState(false);
  const [save, setSave] = useState<Record<string, SaveState>>({});
  const pending = useRef<Record<string, Pick>>(loadPending());
  const attempts = useRef<Record<string, number>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const { data, refresh, setData } = usePoll(async () => {
    try {
      const d = await api<{ questions: Question[]; tiebreaker_question_id: string | null; guest: { name: string } }>('/api/questions');
      // keep optimistic picks that haven't reached the server yet
      for (const q of d.questions) {
        const p = pending.current[q.id];
        if (p && q.status === 'open') q.my_pick = { option_id: p.option_id ?? null, numeric_value: p.numeric_value ?? null };
      }
      return d;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUnauth(true);
      throw e;
    }
  }, 20000);

  useEffect(() => {
    const load = () => api('/api/event').then((d) => { setEvent(d.event); setPot(d.pot_cents); setFund(d.fund_cents ?? 0); setReveal(Boolean(d.reveal)); }).catch(() => {});
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => clearInterval(t);
  }, []);

  const flush = useCallback(async (qid: string) => {
    const p = pending.current[qid];
    if (!p) return;
    clearTimeout(timers.current[qid]);
    setSave((s) => ({ ...s, [qid]: 'saving' }));
    try {
      await api(`/api/picks/${qid}`, { method: 'PUT', json: p });
      if (pending.current[qid] === p) { delete pending.current[qid]; storePending(pending.current); }
      attempts.current[qid] = 0;
      setSave((s) => ({ ...s, [qid]: pending.current[qid] ? 'saving' : 'saved' }));
      if (pending.current[qid]) flush(qid);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 400 || e.status === 404)) {
        delete pending.current[qid]; storePending(pending.current);
        setSave((s) => ({ ...s, [qid]: 'locked' }));
        refresh();
        return;
      }
      if (e instanceof ApiError && e.status === 401) { setUnauth(true); return; }
      const n = (attempts.current[qid] = (attempts.current[qid] ?? 0) + 1);
      setSave((s) => ({ ...s, [qid]: 'retrying' }));
      timers.current[qid] = setTimeout(() => flush(qid), Math.min(15000, 1000 * 2 ** Math.min(n, 4)));
    }
  }, [refresh]);

  // retry anything left over from a previous visit / dropped signal
  useEffect(() => {
    Object.keys(pending.current).forEach(flush);
    const on = () => Object.keys(pending.current).forEach(flush);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [flush]);

  function choose(q: Question, p: Pick) {
    pending.current[q.id] = p;
    storePending(pending.current);
    setData((d) => d && {
      ...d,
      questions: d.questions.map((x) => x.id === q.id
        ? { ...x, my_pick: { option_id: p.option_id ?? null, numeric_value: p.numeric_value ?? null } } : x),
    });
    flush(q.id);
  }

  const groups = useMemo(() => {
    if (!data) return [];
    const tbId = data.tiebreaker_question_id;
    const qs = data.questions.filter((q) => q.status !== 'void');
    const ordered = [...qs.filter((q) => q.id !== tbId), ...qs.filter((q) => q.id === tbId)];
    const out: { category: string; items: Question[] }[] = [];
    for (const q of ordered) {
      const cat = q.id === tbId ? 'Tiebreaker' : q.category;
      const last = out[out.length - 1];
      if (last && last.category === cat) last.items.push(q);
      else out.push({ category: cat, items: [q] });
    }
    return out;
  }, [data]);

  // Not signed in (or the event was reset): go straight to the sign-in page.
  if (unauth) { clearToken(); return <Navigate to="/" replace />; }
  if (!data || !event) return <Loading />;

  const live = data.questions.filter((q) => q.status !== 'void');
  const answered = live.filter((q) => q.my_pick && (q.my_pick.option_id || q.my_pick.numeric_value != null)).length;
  const anyOpen = live.some((q) => q.status === 'open');
  const waiting = live.filter((q) => q.status === 'locked' && q.id !== data.tiebreaker_question_id).length;
  const tz = event.timezone;
  const unsaved = Object.values(save).filter((s) => s === 'retrying').length;

  return (
    <main className="max-w-md mx-auto pb-28">
      <div className="sticky top-0 z-10 bg-ink/95 backdrop-blur border-b border-gold/30 px-4 pt-3 pb-2 no-print">
        <div className="flex justify-between items-baseline text-sm">
          <span className="font-display text-gold font-bold">{data.guest.name}'s card</span>
          <span><b className="text-ivory">{answered}</b><span className="text-muted"> of {live.length} answered</span></span>
        </div>
        <div className="h-2 mt-2 rounded-full bg-ink-3 overflow-hidden">
          <div className="h-full bg-gradient-to-r from-oxblood-2 to-gold transition-all" style={{ width: `${(answered / Math.max(1, live.length)) * 100}%` }} />
        </div>
        <div className="mt-1 text-xs text-muted flex justify-between">
          <span>{anyOpen ? (event.lock_at ? `Picks lock ${fmtTime(event.lock_at, tz, true)}` : 'Picks open') : 'All picks are locked'}</span>
          {unsaved > 0 ? <span className="text-gold">Reconnecting… {unsaved} unsaved</span> : <span>Saves automatically</span>}
        </div>
      </div>

      <div className="px-4 pt-6 space-y-6">
        <WinnerCard reveal={reveal} />
        <ReportNudge count={waiting} someOpen={anyOpen} />
        <Title sub={anyOpen ? 'Tap to pick. Change your mind any time before lock.' : 'All picks are in. Good luck!'}>Make Your Picks</Title>
        <InfoBanner event={event} pot={pot} fund={fund} guestName={data.guest.name} />
        <GiftCard event={event} />
        <p className="text-xs text-muted text-center leading-relaxed">
          Fewer people on your side means more points if you're right (10–100 per question, more on 2× moments).
          Wrong picks score 0, never negative. Odds stay hidden until a question locks.
        </p>

        {groups.map((g) => (
          <section key={g.category} className="space-y-3">
            <h2 className="rule font-display text-lg font-bold tracking-widest uppercase">{g.category}</h2>
            {g.items.map((q) => (
              <QuestionCard key={q.id} q={q} tz={tz} save={save[q.id]} isTiebreaker={q.id === data.tiebreaker_question_id}
                onPick={(p) => choose(q, p)} />
            ))}
          </section>
        ))}
      </div>
      <ReportProblem />
      <GuestNav />
    </main>
  );
}

function SaveTag({ s }: { s?: SaveState }) {
  if (!s) return null;
  const map = { saving: ['Saving…', 'text-muted'], saved: ['✓ Saved', 'text-gold'], retrying: ['Retrying…', 'text-orange-300'], locked: ['Locked: not saved', 'text-red-300'] } as const;
  const [t, c] = map[s];
  return <span className={cx('text-xs font-semibold', c)}>{t}</span>;
}

function QuestionCard({ q, tz, save, isTiebreaker, onPick }: {
  q: Question; tz: string; save?: SaveState; isTiebreaker: boolean; onPick: (p: Pick) => void;
}) {
  const open = q.status === 'open';
  const resolved = q.status === 'resolved';
  const mine = q.my_pick?.option_id;
  return (
    <article className={cx('rounded-lg bg-ink-2 border p-4', isTiebreaker ? 'deco border-gold' : 'border-ivory/10')}>
      <header className="flex gap-3 items-start">
        <p className="flex-1 font-semibold leading-snug">{q.prompt}</p>
        {q.weight > 1 && <span className="shrink-0 text-[11px] font-bold px-2 py-1 rounded bg-oxblood text-gold border border-gold/50">{q.weight}× BIG MOMENT</span>}
        {!open && <span className="shrink-0 text-lg" aria-label="locked">🔒</span>}
      </header>
      <div className="mt-1 flex justify-between min-h-5">
        <span className="text-xs text-muted">
          {isTiebreaker && <b className="text-gold">Required · </b>}
          {open && q.locks_at ? `Locks ${fmtTime(q.locks_at, tz)}` : !open ? (resolved ? 'Result is in' : 'Locked: waiting on the result') : ''}
        </span>
        <SaveTag s={save} />
      </div>

      {q.type === 'numeric' ? (
        <NumericPick q={q} onPick={onPick} />
      ) : (
        <div className={cx('mt-3 grid gap-2', q.options.length === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
          {q.options.map((o) => {
            const picked = mine === o.id;
            const correct = resolved && q.correct_option_id === o.id;
            return (
              <button
                key={o.id}
                disabled={!open}
                onClick={() => onPick({ option_id: o.id })}
                className={cx(
                  'relative min-h-14 rounded-md px-3 py-2 text-left font-semibold border-2 transition overflow-hidden',
                  picked ? 'border-gold bg-oxblood text-ivory' : 'border-ivory/15 bg-ink-3 text-ivory/90',
                  open && !picked && 'active:border-gold/60',
                  correct && 'ring-2 ring-emerald-400',
                )}
              >
                {!open && o.share !== undefined && (
                  <span className="absolute inset-y-0 left-0 bg-gold/15" style={{ width: pct(o.share) }} />
                )}
                <span className="relative flex items-center justify-between gap-2">
                  <span>{picked && '● '}{o.label}{correct && ' ✓'}</span>
                  {!open && o.points != null && <span className="pennant">pays {o.points}</span>}
                </span>
                {!open && o.share !== undefined && (
                  <span className="relative block text-xs font-normal text-muted mt-0.5">{pct(o.share)} picked this</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {resolved && q.type !== 'numeric' && (
        <p className="mt-3 text-sm">
          {mine === q.correct_option_id
            ? <span className="text-emerald-300 font-semibold">Called it! +{q.options.find((o) => o.id === mine)?.points} pts</span>
            : <span className="text-muted">{mine ? 'Not this time. 0 pts.' : 'No pick. 0 pts.'}</span>}
        </p>
      )}
      {!open && !mine && q.type !== 'numeric' && !resolved && <p className="mt-2 text-xs text-muted">You didn't pick this one.</p>}
    </article>
  );
}

function NumericPick({ q, onPick }: { q: Question; onPick: (p: Pick) => void }) {
  const open = q.status === 'open';
  const [v, setV] = useState(q.my_pick?.numeric_value != null ? String(q.my_pick.numeric_value) : '');
  const lastSent = useRef(v);
  useEffect(() => {
    const server = q.my_pick?.numeric_value != null ? String(q.my_pick.numeric_value) : '';
    if (!open) setV(server);
  }, [q.my_pick?.numeric_value, open]);
  function commit() {
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n) || n < 0 || v === lastSent.current) return;
    lastSent.current = v;
    onPick({ numeric_value: n });
  }
  return (
    <div className="mt-3 space-y-2">
      <div className="flex gap-2 items-center">
        <input
          inputMode="decimal"
          disabled={!open}
          value={v}
          onChange={(e) => setV(e.target.value.replace(/[^0-9.]/g, ''))}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          placeholder="Minutes"
          className="w-32 min-h-14 rounded-md bg-ivory text-ink px-4 text-2xl font-bold text-center disabled:opacity-70"
        />
        <span className="text-muted">minutes</span>
        {open && <Btn variant="ghost" onClick={commit}>Save</Btn>}
      </div>
      <p className="text-xs text-muted">Only used to break ties: closest without going over wins.</p>
      {q.numeric_actual != null && (
        <p className="text-sm flex items-center gap-2"><Chip value={q.numeric_actual} size={34} /> It ran {q.numeric_actual} minutes.</p>
      )}
    </div>
  );
}
