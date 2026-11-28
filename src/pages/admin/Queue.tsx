import { useEffect, useState, type ReactNode } from 'react';
import { api, usePoll, cx, fmtTime, plural } from '../../lib';
import { Btn, Loading, type Board } from '../../ui';
import { money } from '../../lib';
import { errText, useAdmin } from './Admin';

interface QOpt { id: string; label: string; locked_count: number; locked_points: number | null; reports: number }
interface QItem {
  id: string; category: string; prompt: string; type: string; status: string; weight: number;
  locked_at: string | null; resolved_at: string | null; correct_option_id: string | null; numeric_actual: number | null;
  options: QOpt[]; report_total: number; suggested_option_id: string | null;
}

/** A button that needs a second tap within 4 seconds. No pop-up dialogs. */
export function ConfirmBtn({ children, confirmText = 'Tap again to confirm', onConfirm, variant = 'dark', className, disabled }: {
  children: ReactNode; confirmText?: string; onConfirm: () => void; variant?: 'gold' | 'ghost' | 'red' | 'dark'; className?: string; disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  return (
    <Btn variant={armed ? 'red' : variant} className={className} disabled={disabled}
      onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>
      {armed ? confirmText : children}
    </Btn>
  );
}

export default function Queue() {
  const { event } = useAdmin();
  const { data, refresh } = usePoll(() => api<{ pending: QItem[]; resolved: QItem[]; open_count: number }>('/api/admin/queue'), 5000);
  const [msg, setMsg] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const board = usePoll(() => api<Board>('/api/board'), 8000);
  if (!data) return <Loading />;

  async function lockAll() {
    try { const r = await api('/api/admin/lock-all', { json: {} }); setMsg(`Locked ${plural(r.locked, 'question')}.`); refresh(); }
    catch (e) { setMsg(errText(e)); }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <h1 className="font-display text-2xl font-bold text-gold">Results queue</h1>
          <p className="text-xs text-muted">{plural(data.pending.length, 'question')} waiting · {data.open_count} still open</p>
        </div>
        {data.open_count > 0 && <ConfirmBtn variant="ghost" onConfirm={lockAll} confirmText="Lock everything?">Lock all now</ConfirmBtn>}
      </div>
      {msg && <p className="text-sm text-gold">{msg}</p>}

      {board.data && <RevealCard b={board.data} pending={data.pending.length} open={data.open_count} onDone={board.refresh} />}

      {data.pending.length === 0 && (
        <p className="text-center text-muted py-10 font-display italic">
          {data.open_count ? 'Nothing locked yet. Questions land here once picks lock.' : 'All caught up.'}
        </p>
      )}
      {data.pending.map((q) => <ResolveCard key={q.id} q={q} tz={event.timezone} onDone={refresh} />)}

      {data.resolved.length > 0 && (
        <div className="pt-4">
          <Btn variant="dark" className="w-full" onClick={() => setShowResolved(!showResolved)}>
            {showResolved ? 'Hide' : 'Show'} settled questions ({data.resolved.length})
          </Btn>
          {showResolved && <div className="space-y-3 mt-3">
            {data.resolved.map((q) => <ResolveCard key={q.id} q={q} tz={event.timezone} onDone={refresh} />)}
          </div>}
        </div>
      )}
    </div>
  );
}

function ResolveCard({ q, tz, onDone }: { q: QItem; tz: string; onDone: () => void }) {
  const resolved = q.status === 'resolved';
  const [sel, setSel] = useState<string | null>(resolved ? q.correct_option_id : q.suggested_option_id);
  const [num, setNum] = useState(q.numeric_actual != null ? String(q.numeric_actual) : '');
  const [open, setOpen] = useState(!resolved);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const totalPicks = q.options.reduce((s, o) => s + o.locked_count, 0);
  useEffect(() => {
    if (!resolved && !sel && q.suggested_option_id) setSel(q.suggested_option_id);
  }, [q.suggested_option_id, resolved, sel]);

  async function act(path: string, json: unknown = {}) {
    setBusy(true); setErr('');
    try { await api(`/api/admin/questions/${q.id}/${path}`, { json }); onDone(); }
    catch (e) { setErr(errText(e)); }
    finally { setBusy(false); }
  }

  const correct = q.options.find((o) => o.id === q.correct_option_id);

  return (
    <div className={cx('rounded-lg border p-4 space-y-3', resolved ? 'bg-ink-2 border-ivory/10' : 'bg-ink-2 border-gold/50')}>
      <div className="flex gap-2">
        <div className="flex-1">
          <div className="text-[11px] uppercase tracking-widest text-muted">{q.category}{q.weight > 1 && ` · ${q.weight}×`}</div>
          <p className="font-semibold leading-snug">{q.prompt}</p>
        </div>
        {q.report_total > 0 && !resolved && <span className="self-start text-xs font-bold bg-gold text-ink rounded-full px-2 py-1">{q.report_total} report{q.report_total > 1 ? 's' : ''}</span>}
      </div>

      {resolved && !open && (
        <div className="flex items-center gap-3">
          <p className="flex-1 text-sm">
            Settled: <b className="text-gold">{q.type === 'numeric' ? `${q.numeric_actual} min` : correct?.label}</b>
            {q.resolved_at && <span className="text-muted"> at {fmtTime(q.resolved_at, tz)}</span>}
          </p>
          <Btn variant="ghost" onClick={() => setOpen(true)}>Change</Btn>
        </div>
      )}

      {open && (q.type === 'numeric' ? (
        <div className="flex gap-2 items-center">
          <input inputMode="decimal" value={num} onChange={(e) => setNum(e.target.value.replace(/[^0-9.]/g, ''))}
            placeholder="Actual minutes" className="w-40 min-h-12 rounded-md bg-ivory text-ink px-3 text-xl font-bold" />
          <Btn disabled={busy || !num} onClick={() => act('resolve', { numeric_actual: Number(num) })}>Set tiebreaker</Btn>
        </div>
      ) : (
        <>
          <div className="grid gap-2">
            {q.options.map((o) => (
              <button key={o.id} onClick={() => setSel(o.id)}
                className={cx('min-h-12 rounded-md px-3 border-2 flex items-center gap-2 text-left',
                  sel === o.id ? 'border-gold bg-oxblood' : 'border-ivory/15 bg-ink-3')}>
                <span className="flex-1 font-semibold">{sel === o.id ? '● ' : ''}{o.label}</span>
                <span className="text-xs text-muted">{o.locked_count}/{totalPicks} picked · pays {o.locked_points ?? '–'}</span>
                <span className={cx('text-sm font-bold w-14 text-right', o.reports ? 'text-gold' : 'text-muted')}>{o.reports} saw</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Btn className="col-span-2 text-lg" disabled={busy || !sel} onClick={() => act('resolve', { option_id: sel })}>
              {resolved ? 'Save new answer' : 'Confirm'}{sel && `: ${q.options.find((o) => o.id === sel)?.label}`}
            </Btn>
            {!resolved && q.report_total > 0 && (
              <ConfirmBtn disabled={busy} onConfirm={() => act('reject-reports')} confirmText="Clear all reports?">Reject reports</ConfirmBtn>
            )}
            {!resolved && <ConfirmBtn disabled={busy} onConfirm={() => act('void')} confirmText="Void: nobody scores">Void</ConfirmBtn>}
            {resolved && <Btn variant="dark" onClick={() => setOpen(false)}>Cancel</Btn>}
          </div>
        </>
      ))}
      {err && <p className="text-sm text-red-300">{err}</p>}
    </div>
  );
}

function RevealCard({ b, pending, open, onDone }: { b: Board; pending: number; open: number; onDone: () => void }) {
  const [err, setErr] = useState('');
  const gifts = usePoll(() => api<{ gifts: { guest_id: string | null; amount_cents: number; kind: string; status: string }[] }>('/api/admin/gifts'), 10000, [b.reveal]);
  const fromWinnings = new Map((gifts.data?.gifts ?? []).filter((g) => g.kind === 'winnings' && g.guest_id).map((g) => [g.guest_id!, g]));
  const [expanded, setExpanded] = useState(false);
  async function set(show: boolean) {
    setErr('');
    try { await api('/api/admin/reveal', { json: { show } }); onDone(); } catch (e) { setErr(errText(e)); }
  }
  const warnings = [
    open > 0 && `${plural(open, 'question')} still open`,
    pending > 0 && `${plural(pending, 'question')} not settled yet`,
    b.payout.provisional && 'tied at the top: enter the tiebreaker first',
    !b.event.fun_only && b.paid_guests === 0 && 'nobody is marked paid',
  ].filter(Boolean) as string[];
  if (b.reveal) {
    return (
      <div className="rounded-lg border-2 border-gold bg-oxblood/50 p-4 space-y-3">
        <p className="font-display text-xl text-gold">🏆 The winner is showing on the TV</p>
        {!b.event.fun_only && b.payout.winners.map((w) => {
          const g = fromWinnings.get(w.guest_id);
          return (
            <div key={w.guest_id} className="rounded-md bg-ink/50 p-3 text-sm">
              <div className="flex justify-between"><span>{w.place}. {w.name}</span><span>won <b className="text-gold">{money(w.amount_cents)}</b></span></div>
              {g ? (
                <p className="mt-1">💍 Chose to give <b className="text-gold">{money(g.amount_cents)}</b> to the honeymoon fund. <b>Hand over {money(w.amount_cents - g.amount_cents)}</b>, then mark it Received on the Fund tab.</p>
              ) : <p className="mt-1 text-muted">Hand over {money(w.amount_cents)}. (Their phone offers an optional honeymoon gift; nothing chosen yet.)</p>}
            </div>
          );
        })}
        <Btn variant="dark" className="w-full" onClick={() => set(false)}>Hide the reveal (back to the leaderboard)</Btn>
        {err && <p className="text-sm text-red-300">{err}</p>}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-gold/40 bg-ink-2 p-4 space-y-3">
      <button className="w-full flex items-center text-left" onClick={() => setExpanded(!expanded)}>
        <span className="flex-1 font-display text-lg text-gold">🏆 End-of-night {b.event.fun_only ? 'champion' : 'winner'} reveal</span>
        <span className="text-muted">{expanded ? '▲' : '▼'}</span>
      </button>
      {expanded && (
        <>
          <ul className="text-sm space-y-1">
            {b.payout.winners.map((w) => (
              <li key={w.guest_id} className="flex justify-between"><span>{w.place}. {w.name}</span>{w.amount_cents > 0 && <b className="text-gold">{money(w.amount_cents)}</b>}</li>
            ))}
            {b.payout.winners.length === 0 && <li className="text-muted">No eligible winner yet.</li>}
            {b.fund.total_cents > 0 && <li className="flex justify-between"><span>💍 Honeymoon fund</span><b className="text-gold">{money(b.fund.total_cents)}</b></li>}
          </ul>
          {warnings.length > 0 && (
            <p className="text-sm text-orange-300">Before revealing: {warnings.join(' · ')}.</p>
          )}
          <ConfirmBtn variant="gold" className="w-full text-lg" onConfirm={() => set(true)} confirmText="Reveal on the TV now?">
            Reveal the winner on the TV
          </ConfirmBtn>
          <p className="text-xs text-muted">Plays a drumroll countdown, then shows the winner with confetti. Guests' phones show it too. You can hide it again.</p>
          {err && <p className="text-sm text-red-300">{err}</p>}
        </>
      )}
    </div>
  );
}
