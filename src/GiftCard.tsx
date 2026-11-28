import { useEffect, useState } from 'react';
import { api, ApiError, money, cx } from './lib';
import { Btn, type PublicEvent } from './ui';

interface Gift { id: string; amount_cents: number; status: 'pledged' | 'received' }

/** Guests pledge an extra gift to the honeymoon fund; they pay the couple directly and an admin confirms it. */
export function GiftCard({ event, onChange }: { event: PublicEvent; onChange?: () => void }) {
  const [gifts, setGifts] = useState<Gift[] | null>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => api<{ gifts: Gift[] }>('/api/gifts').then((d) => setGifts(d.gifts)).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 30000);
    return () => clearInterval(t);
  }, []);
  if (!event.gifts_on || !gifts) return null;

  const pledge = gifts.find((g) => g.status === 'pledged');
  const received = gifts.filter((g) => g.status === 'received');
  const note = event.fund_note || event.payment_note;

  async function give(cents: number) {
    setErr(''); setBusy(true);
    try { await api('/api/gifts', { json: { amount_cents: cents } }); setOpen(false); setMore(false); setOther(''); await load(); onChange?.(); }
    catch (e) { setErr(e instanceof ApiError && e.code.startsWith('amount') ? 'Gifts can be $1 to $1,000.' : 'Couldn’t save. Try again.'); }
    finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true);
    try { await api('/api/gifts/pledge', { method: 'DELETE' }); await load(); } finally { setBusy(false); }
  }

  return (
    <div className="rounded-lg border border-gold/50 bg-ink-2 p-4 space-y-3">
      <div className="flex items-start gap-3">
        <span className="text-2xl">💍</span>
        <div className="flex-1">
          <p className="font-display text-lg font-bold text-gold leading-tight">Give to the honeymoon fund</p>
          <p className="text-xs text-muted">Optional and separate from your buy-in. All of it goes to the couple, none to the pot.</p>
        </div>
      </div>

      {received.map((g) => (
        <p key={g.id} className="text-sm text-emerald-300">✓ Your {money(g.amount_cents)} gift was received. Thank you!</p>
      ))}

      {pledge && !open && (
        <div className="rounded-md bg-oxblood/50 border border-gold/30 p-3 space-y-2">
          <p className="text-sm">You're giving <b className="text-gold">{money(pledge.amount_cents)}</b>.</p>
          {note && <p className="text-sm">Send it to: <b>{note}</b>. In the memo, write “Honeymoon” and your name so it gets matched to you.</p>}
          <p className="text-xs text-muted">Waiting for the couple's helper to confirm it arrived.</p>
          <div className="grid grid-cols-2 gap-2">
            <Btn variant="dark" disabled={busy} onClick={() => setOpen(true)}>Change amount</Btn>
            <Btn variant="ghost" disabled={busy} onClick={cancel}>Cancel</Btn>
          </div>
        </div>
      )}

      {!pledge && received.length > 0 && !more && !open && (
        <Btn variant="ghost" className="w-full" onClick={() => setMore(true)}>Give a little more</Btn>
      )}
      {(open || (!pledge && (received.length === 0 || more))) && (
        true ? (
          <div className="space-y-2">
            <div className="grid grid-cols-4 gap-2">
              {[1000, 2500, 5000, 10000].map((c) => (
                <Btn key={c} variant={pledge?.amount_cents === c ? 'gold' : 'dark'} disabled={busy} onClick={() => give(c)}>{money(c)}</Btn>
              ))}
            </div>
            <div className="flex gap-2">
              <input inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Other amount ($)"
                className={cx('flex-1 min-w-0 min-h-12 rounded-md bg-ivory text-ink px-3')} />
              <Btn disabled={busy || !Number(other)} onClick={() => give(Math.round(Number(other) * 100))}>Give</Btn>
            </div>
            {open && <Btn variant="ghost" className="w-full" onClick={() => setOpen(false)}>Never mind</Btn>}
          </div>
        ) : null
      )}
      {err && <p className="text-sm text-red-300">{err}</p>}
    </div>
  );
}
