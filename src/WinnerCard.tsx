import { useEffect, useState } from 'react';
import { api, ApiError, money } from './lib';
import { Btn } from './ui';

interface W { winner: boolean; amount_cents?: number; place?: number; gift?: { amount_cents: number; status: 'pledged' | 'received' } | null }
const DISMISS = 'pb_win_dismissed';

/** Shown only on the winner's own phone after the reveal: an optional, private chance to give part of the winnings. */
export function WinnerCard({ reveal }: { reveal: boolean }) {
  const [w, setW] = useState<W | null>(null);
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem(DISMISS) === '1'; } catch { return false; } });
  const [editing, setEditing] = useState(false);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => api<W>('/api/winnings').then(setW).catch(() => {});
  useEffect(() => { if (reveal) load(); else setW(null); }, [reveal]);
  if (!reveal || !w?.winner || !w.amount_cents) return null;

  const won = w.amount_cents;
  const gift = w.gift;
  async function give(cents: number) {
    setErr(''); setBusy(true);
    try { await api('/api/winnings', { json: { amount_cents: cents } }); setEditing(false); setOther(''); await load(); }
    catch (e) { setErr(e instanceof ApiError && e.code.startsWith('amount') ? `Choose an amount up to ${money(won)}.` : 'Couldn’t save. Try again.'); }
    finally { setBusy(false); }
  }
  async function undo() {
    setBusy(true);
    try { await api('/api/winnings', { method: 'DELETE' }); await load(); } finally { setBusy(false); }
  }
  function noThanks() {
    try { localStorage.setItem(DISMISS, '1'); } catch {}
    setDismissed(true);
  }

  if (gift?.status === 'received') {
    return (
      <div className="rounded-lg border-2 border-gold bg-oxblood/50 p-4 text-center">
        <p className="font-display text-lg text-gold">💍 Thank you!</p>
        <p className="text-sm">You gave {money(gift.amount_cents)} of your winnings to the honeymoon fund.</p>
      </div>
    );
  }
  if (dismissed && !gift) return null;

  const options = [1000, 2500, 5000, 10000].filter((c) => c < won);
  return (
    <div className="rounded-lg border-2 border-gold bg-oxblood/50 p-5 space-y-3 pop">
      <p className="font-display text-2xl font-bold text-gold text-center">🏆 Congratulations!</p>
      <p className="text-center">You won <b className="text-gold">{money(won)}</b>. Find the couple's helper to collect it.</p>
      {gift && !editing ? (
        <div className="rounded-md bg-ink/50 p-3 space-y-2 text-sm">
          <p>You're giving <b className="text-gold">{money(gift.amount_cents)}</b> to the honeymoon fund, so you'll be handed <b>{money(won - gift.amount_cents)}</b>.</p>
          <div className="grid grid-cols-2 gap-2">
            <Btn variant="dark" disabled={busy} onClick={() => setEditing(true)}>Change</Btn>
            <Btn variant="ghost" disabled={busy} onClick={undo}>Never mind</Btn>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-center text-ivory/85">If you'd like, you can give part of your winnings to the couple's honeymoon fund. It's completely optional and private.</p>
          {options.length > 0 && (
            <div className={`grid gap-2 grid-cols-${Math.min(4, options.length)}`} style={{ gridTemplateColumns: `repeat(${Math.min(4, options.length)}, minmax(0, 1fr))` }}>
              {options.map((c) => <Btn key={c} variant="dark" disabled={busy} onClick={() => give(c)}>{money(c)}</Btn>)}
            </div>
          )}
          <div className="flex gap-2">
            <input inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Other amount ($)"
              className="flex-1 min-w-0 min-h-12 rounded-md bg-ivory text-ink px-3" />
            <Btn disabled={busy || !Number(other)} onClick={() => give(Math.round(Number(other) * 100))}>Give</Btn>
          </div>
          <Btn variant="ghost" className="w-full" disabled={busy} onClick={editing ? () => setEditing(false) : noThanks}>
            {editing ? 'Keep it as is' : 'No thanks, I’ll keep my winnings'}
          </Btn>
        </div>
      )}
      {err && <p className="text-sm text-red-300 text-center">{err}</p>}
    </div>
  );
}
