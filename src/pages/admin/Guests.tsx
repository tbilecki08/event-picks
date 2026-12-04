import { useState } from 'react';
import { api, usePoll, cx, money, fmtTime } from '../../lib';
import { Btn, Loading } from '../../ui';
import { errText, useAdmin } from './Admin';
import { ConfirmBtn } from './Queue';

interface G { id: string; name: string; full_name: string; paid: boolean; joined_at: string; answered: number; has_tiebreaker: boolean; joined_before_lock: boolean; hidden_on_tv: boolean; has_pin: boolean; paid_claimed_at: string | null; paid_method: string | null; paid_note: string | null; for_fun: boolean; fun_locked: boolean }

export default function Guests() {
  const { event } = useAdmin();
  const fun = event.fun_only;
  const { data, refresh, setData } = usePoll(() => api<{ guests: G[]; total_questions: number; buy_in_cents: number }>('/api/admin/guests'), 10000);
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [unpay, setUnpay] = useState<G | null>(null); // guest waiting for "mark unpaid?" confirmation
  if (!data) return <Loading />;

  const paid = data.guests.filter((g) => g.paid).length;
  const awaiting = fun ? [] : data.guests.filter((g) => !g.paid && g.paid_claimed_at);
  const forFun = fun ? 0 : data.guests.filter((g) => !g.paid && !g.paid_claimed_at && g.for_fun).length;
  const shown = data.guests.filter((g) => `${g.full_name} ${g.name}`.toLowerCase().includes(filter.toLowerCase()));

  async function togglePaid(g: G) {
    setErr('');
    setData((d) => d && { ...d, guests: d.guests.map((x) => x.id === g.id ? { ...x, paid: !g.paid } : x) });
    try { await api(`/api/admin/guests/${g.id}`, { method: 'PUT', json: { paid: !g.paid } }); }
    catch (e) { setErr(errText(e)); }
    refresh();
  }
  async function rename(g: G) {
    setErr('');
    try { await api(`/api/admin/guests/${g.id}`, { method: 'PUT', json: { name: newName } }); setRenaming(null); refresh(); }
    catch (e) { setErr(errText(e)); }
  }
  async function update(g: G, json: Record<string, unknown>, done: string) {
    setErr(''); setOk('');
    try { await api(`/api/admin/guests/${g.id}`, { method: 'PUT', json }); setOk(done); refresh(); }
    catch (e) { setErr(errText(e)); }
  }
  async function remove(g: G) {
    try { await api(`/api/admin/guests/${g.id}`, { method: 'DELETE' }); refresh(); } catch (e) { setErr(errText(e)); }
  }

  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl font-bold text-gold">Guests ({data.guests.length})</h1>
      {fun ? (
        <p className="text-sm text-muted">For fun only: no buy-ins to track.</p>
      ) : (
        <div className="grid grid-cols-4 gap-2 text-center">
          <Stat label="Paid" value={`${paid}`} />
          <Stat label="To check" value={`${awaiting.length}`} />
          <Stat label="Unpaid" value={`${data.guests.length - paid - awaiting.length - forFun}`} />
          <Stat label="Pot" value={money(paid * data.buy_in_cents)} />
        </div>
      )}
      {!fun && forFun > 0 && <p className="text-xs text-muted text-center -mt-2">🎈 {forFun} playing just for fun (free, can’t win money). Not counted as unpaid.</p>}
      {awaiting.length > 0 && (
        <section className="rounded-md border-2 border-gold/60 bg-oxblood/30 p-3 space-y-2">
          <h2 className="font-display text-lg font-bold text-gold">Says they paid · to check ({awaiting.length})</h2>
          <p className="text-xs text-muted">Find each payment, then confirm it. “Not received” tells the guest to check and try again.</p>
          {awaiting.map((g) => (
            <div key={g.id} className="rounded-md bg-ink-2 border border-ivory/10 p-2">
              <div className="font-semibold">{g.full_name}{g.full_name !== g.name && <span className="text-xs text-muted font-normal"> (shown as {g.name})</span>}</div>
              <div className="text-xs text-muted">
                {money(data.buy_in_cents)} by {g.paid_method === 'other' && g.paid_note ? <b className="text-ivory">“{g.paid_note}”</b> : METHOD[g.paid_method ?? 'other'] ?? 'other'} · said paid {fmtTime(g.paid_claimed_at!, event.timezone, true)}
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <Btn onClick={() => update(g, { paid: true }, `${g.name} is marked paid.`)}>✓ Confirm paid</Btn>
                <ConfirmBtn onConfirm={() => update(g, { claim: 'reject' }, `${g.name} will be asked to check their payment.`)} confirmText="Not found?">Not received</ConfirmBtn>
              </div>
            </div>
          ))}
        </section>
      )}
      <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search names"
        className="w-full min-h-12 rounded-md bg-ivory text-ink px-3" />
      {err && <p className="text-sm text-red-300">{err}</p>}
      {ok && <p className="text-sm text-gold">{ok}</p>}
      {unpay && (
        <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4" onClick={() => setUnpay(null)}>
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-lg bg-ink-2 border-2 border-gold/60 p-4 space-y-3 pop" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-display text-xl font-bold text-gold">Mark {unpay.name} as unpaid?</h2>
            <p className="text-sm text-ivory/90">
              Their {money(data.buy_in_cents)} comes out of the pot, and they can't win money until you mark them paid again.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Btn variant="dark" onClick={() => setUnpay(null)}>Keep as paid</Btn>
              <Btn variant="red" onClick={() => { const g = unpay; setUnpay(null); togglePaid(g); }}>Mark unpaid</Btn>
            </div>
          </div>
        </div>
      )}
      <ul className="space-y-1.5">
        {shown.map((g) => (
          <li key={g.id} className="rounded-md bg-ink-2 border border-ivory/10 p-2">
            <div className="flex items-center gap-2">
              {!fun && <button disabled={g.fun_locked && !g.paid} onClick={() => (g.paid ? setUnpay(g) : togglePaid(g))}
                className={cx('min-h-12 w-20 rounded-md font-bold text-sm border-2 leading-tight', g.paid ? 'bg-gold text-ink border-gold' : g.paid_claimed_at ? 'border-gold text-gold border-dashed' : g.for_fun ? 'border-ivory/15 text-muted/80' : 'border-ivory/30 text-muted')}
                title={g.fun_locked && !g.paid ? 'Fun only: can’t buy in (turn off under the guest’s name)' : g.for_fun && !g.paid ? 'Playing for fun. Tap to mark paid if they bought in after all.' : undefined}>
                {g.paid ? '✓ Paid' : g.paid_claimed_at ? 'To check' : g.fun_locked ? '🎈 Fun only' : g.for_fun ? '🎈 Fun' : 'Unpaid'}
              </button>}
              <button className="flex-1 text-left" onClick={() => { setRenaming(renaming === g.id ? null : g.id); setNewName(g.full_name); }}>
                <div className="font-semibold">
                  {g.full_name}
                  {g.full_name !== g.name && <span className="text-xs text-muted font-normal"> · shown as {g.name}</span>}
                  {g.fun_locked && <span className="ml-2 text-[10px] font-bold uppercase bg-oxblood text-gold px-1.5 py-0.5 rounded">🎈 fun only</span>}
                  {g.hidden_on_tv && <span className="ml-2 text-[10px] font-bold uppercase bg-oxblood text-gold px-1.5 py-0.5 rounded">hidden from TV</span>}
                </div>
                <div className="text-xs text-muted">
                  {g.answered}/{data.total_questions} picks
                  {!g.has_tiebreaker && <span className="text-gold"> · no tiebreaker</span>}
                  {!fun && !g.joined_before_lock && <span> · joined after lock</span>}
                  {!g.has_pin && <span> · no PIN</span>}
                </div>
              </button>
            </div>
            {renaming === g.id && (
              <div className="mt-2 space-y-2">
                <div className="flex gap-2">
                  <input className="flex-1 min-h-12 rounded-md bg-ivory text-ink px-3" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="First and last name" />
                  <Btn onClick={() => rename(g)}>Rename</Btn>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Btn variant={g.hidden_on_tv ? 'gold' : 'dark'} onClick={() => update(g, { hidden_on_tv: !g.hidden_on_tv }, g.hidden_on_tv ? `${g.name} is visible again.` : `${g.name} now shows as "Hidden guest".`)}>
                    {g.hidden_on_tv ? 'Show name' : 'Hide name'}
                  </Btn>
                  <ConfirmBtn onConfirm={() => update(g, { reset_pin: true }, `PIN cleared. ${g.name} picks a new one next time they sign in.`)} confirmText="Clear PIN?">Reset PIN</ConfirmBtn>
                  <ConfirmBtn variant="red" onConfirm={() => remove(g)} confirmText="Remove + picks?">Remove</ConfirmBtn>
                </div>
                {!fun && (
                  <Btn variant={g.fun_locked ? 'gold' : 'dark'} className="w-full"
                    onClick={() => update(g, { fun_locked: !g.fun_locked }, g.fun_locked ? `${g.name} can buy in again.` : `${g.name} now plays just for fun and can't buy in.`)}>
                    {g.fun_locked ? '🎈 Fun only: on (tap to allow buying in)' : '🎈 Make fun only (can’t buy in)'}
                  </Btn>
                )}
                <p className="text-xs text-muted">Hide name: still plays and can win, but shows as "Hidden guest" on the TV and leaderboard.{!fun && ' Fun only: for people who shouldn’t play for money, like the couple. They make picks and show on the board with a 🎈, but can’t buy in or win.'}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const METHOD: Record<string, string> = { zelle: 'Zelle', apple_cash: 'Apple Cash', other: 'other' };

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-ink-3 p-2">
      <div className="text-[10px] uppercase tracking-widest text-muted">{label}</div>
      <div className="font-display text-xl font-bold text-gold">{value}</div>
    </div>
  );
}
