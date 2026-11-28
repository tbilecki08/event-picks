import { useState } from 'react';
import { api, usePoll, money, fmtTime, cx } from '../../lib';
import { Btn, Loading } from '../../ui';
import { errText, useAdmin } from './Admin';
import { ConfirmBtn } from './Queue';

interface Gift { id: string; name: string; amount_cents: number; status: 'pledged' | 'received'; kind: 'gift' | 'winnings'; created_at: string; received_at: string | null; guest_id: string | null }
interface Totals { received_cents: number; received_count: number; pledged_cents: number; pledged_count: number; pot_share_cents: number; fund_total_cents: number }

export default function Fund() {
  const { event, reload } = useAdmin();
  const [toggling, setToggling] = useState(false);
  async function setGifts(on: boolean) {
    setToggling(true); setErr('');
    try { await api('/api/admin/settings', { method: 'PUT', json: { gifts_on: on } }); reload(); }
    catch (e) { setErr(errText(e)); } finally { setToggling(false); }
  }
  const { data, refresh, setData } = usePoll(() => api<{ gifts: Gift[]; totals: Totals }>('/api/admin/gifts'), 10000);
  const [name, setName] = useState('');
  const [amt, setAmt] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  if (!data) return <Loading />;
  const t = data.totals;

  async function mark(g: Gift, received: boolean) {
    setErr('');
    setData((d) => d && { ...d, gifts: d.gifts.map((x) => x.id === g.id ? { ...x, status: received ? 'received' : 'pledged' } : x) });
    try { await api(`/api/admin/gifts/${g.id}`, { method: 'PUT', json: { received } }); } catch (e) { setErr(errText(e)); }
    refresh();
  }
  async function add() {
    setErr(''); setOk('');
    try { await api('/api/admin/gifts', { json: { name, amount_cents: Math.round(Number(amt) * 100) } }); setOk(`Added ${money(Math.round(Number(amt) * 100))} from ${name}.`); setName(''); setAmt(''); refresh(); }
    catch (e) { setErr(errText(e)); }
  }
  async function remove(g: Gift) {
    try { await api(`/api/admin/gifts/${g.id}`, { method: 'DELETE' }); refresh(); } catch (e) { setErr(errText(e)); }
  }
  const pledged = data.gifts.filter((g) => g.status === 'pledged');
  const received = data.gifts.filter((g) => g.status === 'received');

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-bold text-gold">💍 Honeymoon fund</h1>
      <div className={cx('rounded-lg border-2 p-4 flex items-center gap-3', event.gifts_on ? 'border-gold bg-oxblood/40' : 'border-ivory/15 bg-ink-2')}>
        <div className="flex-1">
          <div className="font-semibold">Guest gifts are <span className={event.gifts_on ? 'text-gold' : 'text-muted'}>{event.gifts_on ? 'ON' : 'OFF'}</span></div>
          <div className="text-xs text-muted">{event.gifts_on
            ? 'Guests see a "Give to the honeymoon fund" card. Totally optional for them.'
            : 'Guests don’t see any gift option. You can still record gifts below.'}</div>
        </div>
        <button role="switch" aria-checked={event.gifts_on} disabled={toggling} onClick={() => setGifts(!event.gifts_on)}
          className={cx('relative w-16 h-9 rounded-full transition shrink-0', event.gifts_on ? 'bg-gold' : 'bg-ink-3 border border-ivory/20')}>
          <span className={cx('absolute top-1 w-7 h-7 rounded-full bg-ivory shadow transition-all', event.gifts_on ? 'left-8' : 'left-1')} />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Fund total" value={money(t.fund_total_cents)} />
        <Stat label="Gifts received" value={`${money(t.received_cents)}`} sub={`${t.received_count} gift${t.received_count === 1 ? '' : 's'}`} />
        <Stat label="Promised" value={money(t.pledged_cents)} sub={`${t.pledged_count} waiting`} />
      </div>
      {t.pledged_count > 0 && <p className="text-sm text-muted">{money(t.pledged_cents)} more promised by {t.pledged_count} guest{t.pledged_count === 1 ? '' : 's'}, waiting to be confirmed.</p>}
      {err && <p className="text-sm text-red-300">{err}</p>}
      {ok && <p className="text-sm text-gold">{ok}</p>}

      <section className="space-y-2">
        <h2 className="font-display text-lg text-gold">Waiting to arrive ({pledged.length})</h2>
        <p className="text-xs text-muted">Check Zelle, then tap Received. For a gift “from winnings”, tap Received once you've handed the winner their prize minus that amount. Only received gifts count toward the fund.</p>
        {pledged.length === 0 && <p className="text-sm text-muted">Nothing waiting.</p>}
        {pledged.map((g) => <Row key={g.id} g={g} tz={event.timezone} onMark={mark} onRemove={remove} />)}
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-lg text-gold">Received ({received.length})</h2>
        {received.map((g) => <Row key={g.id} g={g} tz={event.timezone} onMark={mark} onRemove={remove} />)}
      </section>

      <section className="rounded-md bg-ink-3 p-3 space-y-2">
        <h2 className="font-semibold">Add a gift from someone not playing</h2>
        <div className="flex gap-2">
          <input className="flex-1 min-w-0 min-h-12 rounded-md bg-ivory text-ink px-3" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          <input className="w-24 shrink-0 min-h-12 rounded-md bg-ivory text-ink px-3" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="$" />
        </div>
        <Btn className="w-full" disabled={!name.trim() || !Number(amt)} onClick={add}>Add as received</Btn>
      </section>

      <a href="/api/admin/export/gifts.csv"><Btn variant="dark" className="w-full">Export gift list (CSV) for thank-you notes</Btn></a>
    </div>
  );
}

function Row({ g, tz, onMark, onRemove }: { g: Gift; tz: string; onMark: (g: Gift, r: boolean) => void; onRemove: (g: Gift) => void }) {
  const got = g.status === 'received';
  return (
    <div className="rounded-md bg-ink-2 border border-ivory/10 p-2 flex items-center gap-2">
      <button onClick={() => onMark(g, !got)} className={cx('min-h-12 w-24 rounded-md font-bold text-sm border-2', got ? 'bg-gold text-ink border-gold' : 'border-ivory/30 text-muted')}>
        {got ? '✓ Received' : 'Received?'}
      </button>
      <div className="flex-1">
        <div className="font-semibold">{g.name} <span className="text-gold">{money(g.amount_cents)}</span>
          {g.kind === 'winnings' && <span className="ml-2 text-[10px] font-bold uppercase bg-gold text-ink px-1.5 py-0.5 rounded">from winnings</span>}</div>
        <div className="text-xs text-muted">{got && g.received_at ? `received ${fmtTime(g.received_at, tz)}` : `promised ${fmtTime(g.created_at, tz)}`}{!g.guest_id && ' · added by admin'}</div>
      </div>
      <ConfirmBtn variant="dark" onConfirm={() => onRemove(g)} confirmText="Delete?">✕</ConfirmBtn>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md bg-ink-3 p-2">
      <div className="text-[10px] uppercase tracking-widest text-muted">{label}</div>
      <div className="font-display text-xl font-bold text-gold">{value}</div>
      {sub && <div className="text-[11px] text-muted">{sub}</div>}
    </div>
  );
}
