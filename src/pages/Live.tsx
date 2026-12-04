import { ReportProblem } from '../ReportProblem';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, usePoll, money, pct, cx, getToken, clearToken } from '../lib';
import { Btn, Chip, GuestNav, InfoBanner, Loading, Rank, ReportNudge, Title, modeLabelFor, scoringStarted, type Board, type FeedItem, type LeaderRow } from '../ui';
import type { Question } from './Play';
import { GiftCard } from '../GiftCard';
import { WinnerCard } from '../WinnerCard';

export default function Live() {
  const board = usePoll(() => api<Board>('/api/board'), 5000);
  const [joined, setJoined] = useState(Boolean(getToken()));
  const mine = usePoll(async () => {
    if (!joined) return null;
    try { return await api<{ guest: { id: string; name: string }; questions: Question[] }>('/api/questions'); }
    catch (e) { if (e instanceof ApiError && e.status === 401) { clearToken(); setJoined(false); } throw e; }
  }, 15000, [joined]);

  const b = board.data;
  const toast = useNewResult(b);
  // Arriving from the "Report what happened" button on My Picks: jump to the reporting section.
  const jumped = useRef(false);
  useEffect(() => {
    if (!jumped.current && b && mine.data && window.location.hash === '#awaiting') {
      jumped.current = true;
      setTimeout(() => document.getElementById('awaiting')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    }
  }, [b, mine.data]);
  if (!b) return <Loading label="Dealing the leaderboard…" />;
  const me = mine.data?.guest;
  const myRow = me ? b.leaderboard.find((r) => r.guest_id === me.id) : undefined;
  const qById = new Map((mine.data?.questions ?? []).map((q) => [q.id, q]));
  // Projected winnings only once scoring has started (before that everyone is tied at 0).
  const winners = new Map(scoringStarted(b) || b.reveal ? b.payout.winners.map((w) => [w.guest_id, w.amount_cents]) : []);
  const tbId = b.event.tiebreaker_question_id;

  const resolved = b.feed.filter((f) => f.status === 'resolved' && f.id !== tbId)
    .sort((x, y) => new Date(y.resolved_at!).getTime() - new Date(x.resolved_at!).getTime());
  const awaiting = b.feed.filter((f) => f.status === 'locked' && f.id !== tbId);
  const open = b.feed.filter((f) => f.status === 'open');

  return (
    <main className="max-w-md mx-auto pb-28 px-4 pt-6 space-y-6">
      <Title sub={`${b.guests} at the table · ${modeLabelFor(b.event)}`}>The Leaderboard</Title>
      <InfoBanner event={b.event} pot={b.pot_cents} fund={b.fund.total_cents} guestName={me?.name} />
      {me && <ReportNudge count={awaiting.length} someOpen={open.length > 0} onLive={() => document.getElementById('awaiting')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />}

      {b.reveal && b.payout.winners.length > 0 && (
        <div className="deco rounded-lg bg-oxblood p-5 text-center pop">
          <div className="text-xs tracking-[.4em] uppercase text-gold">{b.event.fun_only ? "Tonight's champion" : 'The house pays out'}</div>
          {b.payout.winners.map((w) => (
            <div key={w.guest_id} className="mt-2">
              <div className="font-display text-3xl font-black">{w.place === 1 ? '🏆 ' : `${w.place}. `}{w.guest_id === me?.id ? me.name : w.name}</div>
              {w.amount_cents > 0 && <div className="text-gold font-bold">{money(w.amount_cents)}</div>}
            </div>
          ))}
          {b.fund.total_cents > 0 && <p className="mt-3 text-sm">💍 Plus <b className="text-gold">{money(b.fund.total_cents)}</b> for the honeymoon fund</p>}
          {myRow && b.payout.winners.some((w) => w.guest_id === myRow.guest_id) && <p className="mt-3 font-display text-xl text-gold">{b.event.fun_only ? (b.event.prize_note ? 'That’s you! Find the couple to claim your prize.' : 'That’s you! Take a bow.') : 'That’s you! Find the couple to collect.'}</p>}
        </div>
      )}
      {me && <WinnerCard reveal={b.reveal} />}
      {toast && (
        <div className="fixed top-3 inset-x-3 z-30 max-w-md mx-auto rounded-lg bg-oxblood border-2 border-gold p-3 shadow-2xl shadow-black pop">
          <div className="text-[10px] tracking-[.3em] uppercase text-gold">Just settled</div>
          <div className="text-sm">{toast.prompt}</div>
          <div className="font-display text-xl font-bold text-gold">{toast.correct_label} · pays {toast.correct_points}</div>
        </div>
      )}
      {myRow && (
        <div className="sticky top-2 z-10"><Row r={{ ...myRow, name: me!.name }} me payout={winners.get(myRow.guest_id)} started={scoringStarted(b)} /></div>
      )}
      {!me && (
        <div className="text-center text-sm text-muted">
          Watching from the bar? <Link to="/" className="text-gold underline">Join the game</Link>
        </div>
      )}

      <section className="space-y-2">
        <h2 className="rule font-display text-lg font-bold tracking-widest uppercase">Standings</h2>
        {!b.event.fun_only && b.leaderboard.some((r) => !r.eligible) && (
          <p className="text-xs text-center text-muted">Only guests who bought in can win money. 🎈 = playing just for fun. If one of them finishes on top, the money goes to the highest-placed buy-in player.</p>
        )}
        {b.payout.provisional && scoringStarted(b) && (
          <p className="text-xs text-center text-gold">Tied at the top: the ceremony-length tiebreaker decides it once it's in.</p>
        )}
        {b.tiebreaker_actual != null && (
          <p className="text-xs text-center text-muted">Ceremony ran {b.tiebreaker_actual} minutes.</p>
        )}
        <ol className="space-y-1.5">
          {b.leaderboard.map((r) => (
            <li key={r.guest_id}><Row r={r.guest_id === me?.id ? { ...r, name: me!.name } : r} me={r.guest_id === me?.id} payout={winners.get(r.guest_id)} started={scoringStarted(b)} /></li>
          ))}
        </ol>
        {b.leaderboard.length === 0 && <p className="text-center text-muted text-sm">No one's made any picks yet.</p>}
        {b.leaderboard.length > 0 && !scoringStarted(b) && <p className="text-center text-muted text-xs italic">Rankings start after the first result is in.</p>}
      </section>

      {awaiting.length > 0 && (
        <section id="awaiting" className="space-y-3 scroll-mt-28">
          <h2 className="rule font-display text-lg font-bold tracking-widest uppercase">Awaiting the result</h2>
          <p className="text-xs text-muted text-center">Saw it happen? Tell the house. An admin confirms before anything scores.</p>
          {awaiting.map((f) => (
            <AwaitingCard key={f.id} id={f.id} prompt={f.prompt} weight={f.weight} q={qById.get(f.id)} canReport={Boolean(me)}
              onDone={mine.refresh} />
          ))}
        </section>
      )}

      {resolved.length > 0 && (
        <section className="space-y-2">
          <h2 className="rule font-display text-lg font-bold tracking-widest uppercase">Settled</h2>
          {resolved.map((f) => {
            const q = qById.get(f.id);
            const hit = q?.my_pick?.option_id && q.my_pick.option_id === f.correct_option_id;
            return (
              <div key={f.id} className="rounded-md bg-ink-2 border border-ivory/10 p-3 flex gap-3 items-center">
                <Chip value={f.correct_points ?? '–'} size={42} />
                <div className="flex-1">
                  <p className="text-sm leading-snug">{f.prompt}</p>
                  <p className="text-sm mt-0.5">
                    <b className="text-gold">{f.correct_label}</b>
                    {f.correct_share != null && <span className="text-muted text-xs"> · {pct(f.correct_share)} called it</span>}
                  </p>
                </div>
                {q && <span className={cx('text-xs font-bold', hit ? 'text-emerald-300' : 'text-muted')}>{hit ? `+${f.correct_points}` : '0'}</span>}
              </div>
            );
          })}
        </section>
      )}

      {me && <GiftCard event={b.event} onChange={board.refresh} />}

      {open.length > 0 && (
        <section className="space-y-2">
          <h2 className="rule font-display text-lg font-bold tracking-widest uppercase">Still open</h2>
          <p className="text-center text-sm text-muted">{open.length} question{open.length === 1 ? '' : 's'} still taking picks.</p>
          {me && <Link to="/play" className="block"><Btn className="w-full">Make my picks</Btn></Link>}
        </section>
      )}
      <ReportProblem />
      <GuestNav />
    </main>
  );
}

function Row({ r, me, payout, started = true }: { r: LeaderRow; me?: boolean; payout?: number; started?: boolean }) {
  return (
    <div className={cx('flex items-center gap-3 rounded-md px-3 min-h-14 border',
      me ? 'bg-oxblood border-gold shadow-lg shadow-black/50' : 'bg-ink-2 border-ivory/10')}>
      <span className={cx('w-[4.25rem] shrink-0 font-display font-bold text-lg', r.rank <= 3 ? 'text-gold' : 'text-muted')}>
        {started ? <Rank rank={r.rank} tied={r.tied} /> : <span className="text-muted/50">·</span>}
      </span>
      <span className="flex-1 min-w-0 flex items-baseline gap-1">
        <span className="font-semibold truncate">{r.name}</span>
        {me && <span className="shrink-0 text-gold text-xs">(you)</span>}
        {r.for_fun ? <span className="shrink-0 text-sm" title="Playing just for fun: can't win money">🎈</span>
          : !r.eligible && <span className="shrink-0 text-muted text-[10px]" title="Not eligible for the pot">not in pot</span>}
      </span>
      {payout != null && payout > 0 && <span className="text-xs font-bold text-gold">{money(payout)}</span>}
      <span className="text-xs text-muted w-10 text-right">{r.correct}✓</span>
      <span className="font-display font-bold text-xl w-14 text-right">{r.points}</span>
    </div>
  );
}

function AwaitingCard({ id, prompt, weight, q, canReport, onDone }: {
  id: string; prompt: string; weight: number; q?: Question; canReport: boolean; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const myPick = q?.options.find((o) => o.id === q.my_pick?.option_id);
  async function report(optionId: string) {
    setBusy(true); setMsg('');
    try {
      if (q?.my_report === optionId) await api(`/api/reports/${id}`, { method: 'DELETE' });
      else await api(`/api/reports/${id}`, { method: 'PUT', json: { option_id: optionId } });
      setMsg('Thanks, the house has been told.');
      onDone();
    } catch (e) {
      setMsg(e instanceof ApiError && e.status === 429 ? 'Easy there. Try again in a bit.' : 'Couldn’t send. Try again.');
    } finally { setBusy(false); }
  }
  const yesNo = q && q.type === 'yes_no';
  return (
    <div className="rounded-lg bg-ink-2 border border-gold/30 p-4 space-y-3">
      <div className="flex gap-2">
        <p className="flex-1 font-semibold leading-snug">{prompt}</p>
        {weight > 1 && <span className="text-[11px] font-bold text-gold">{weight}×</span>}
        <span>🔒</span>
      </div>
      {myPick && <p className="text-xs text-muted">Your pick: <b className="text-ivory">{myPick.label}</b> · pays <b className="text-gold">{myPick.points}</b></p>}
      {canReport && q && (
        yesNo ? (
          <div className="grid grid-cols-[2fr_1fr] gap-2">
            {q.options.map((o, i) => (
              <Btn key={o.id} disabled={busy} variant={q.my_report === o.id ? 'gold' : i === 0 ? 'red' : 'dark'} onClick={() => report(o.id)}>
                {i === 0 ? '🙌 This happened' : 'It didn’t'}{q.my_report === o.id && ' ✓'}
              </Btn>
            ))}
          </div>
        ) : (
          <div className="grid gap-2">
            <p className="text-xs text-muted">I saw it. The answer was:</p>
            {q.options.map((o) => (
              <Btn key={o.id} disabled={busy} variant={q.my_report === o.id ? 'gold' : 'dark'} onClick={() => report(o.id)}>
                {o.label}{q.my_report === o.id && ' ✓'}
              </Btn>
            ))}
          </div>
        )
      )}
      {q?.my_report && <p className="text-xs text-muted">Tap your report again to take it back.</p>}
      {msg && <p className="text-xs text-gold">{msg}</p>}
    </div>
  );
}

/** Shows each newly settled result for a few seconds (not the ones already settled when the page opened). */
export function useNewResult(b: Board | null, ms = 6000) {
  const seen = useRef<Map<string, string> | null>(null);
  const [queue, setQueue] = useState<FeedItem[]>([]);
  useEffect(() => {
    if (!b) return;
    const settled = b.feed.filter((f) => f.status === 'resolved' && f.type !== 'numeric');
    if (!seen.current) { seen.current = new Map(settled.map((f) => [f.id, f.resolved_at ?? ''])); return; }
    const fresh = settled.filter((f) => seen.current!.get(f.id) !== (f.resolved_at ?? ''));
    fresh.forEach((f) => seen.current!.set(f.id, f.resolved_at ?? ''));
    if (fresh.length) setQueue((q) => [...q, ...fresh]);
  }, [b]);
  useEffect(() => {
    if (!queue.length) return;
    const t = setTimeout(() => setQueue((q) => q.slice(1)), ms);
    return () => clearTimeout(t);
  }, [queue, ms]);
  return queue[0] ?? null;
}
