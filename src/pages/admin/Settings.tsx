import { useEffect, useState } from 'react';
import { api, fmtTime, isoToLocalInput, localInputToIso, usePoll } from '../../lib';
import { Btn } from '../../ui';
import { THEMES, applyTheme } from '../../themes';
import { DEFAULT_PAY_MESSAGE, fillPayMessage } from '../../PayCard';
import { errText, useAdmin } from './Admin';
import { ConfirmBtn } from './Queue';

const input = 'w-full min-h-12 rounded-md bg-ivory text-ink px-3';

/** Common US time zones; daylight saving is handled automatically. */
const US_ZONES: [string, string][] = [
  ['America/New_York', 'Eastern'],
  ['America/Chicago', 'Central'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona (no DST)'],
  ['America/Los_Angeles', 'Pacific'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
  ['America/Puerto_Rico', 'Atlantic (Puerto Rico)'],
];

type ResetScope = 'all' | 'guests' | 'picks' | 'results' | 'payments' | 'gifts';
const RESETS: Record<ResetScope, { label: string; what: string }> = {
  all: { label: 'Reset all', what: 'Removes every guest with their picks, payments, gifts and problem reports, and re-opens all questions. Use the day before the wedding to clear test data.' },
  guests: { label: 'Reset guests', what: 'Removes every guest, along with their picks, PINs, payments, gifts and problem reports.' },
  picks: { label: 'Reset picks', what: 'Deletes every pick and re-opens all questions. Guests, PINs and payments stay.' },
  results: { label: 'Reset questions', what: 'Re-opens every question and clears answers, frozen odds and the winner reveal. Picks stay; questions you turned off stay off.' },
  payments: { label: 'Reset payments', what: 'Marks everyone unpaid and clears “I’ve sent my buy-in” claims. Picks stay.' },
  gifts: { label: 'Reset gifts', what: 'Deletes all honeymoon gifts and winner donations.' },
};
const resetSummary = (c: Record<string, number> = {}) => {
  const parts = [c.guests != null && `${c.guests} guests removed`, c.picks != null && `${c.picks} picks deleted`,
    c.questions != null && `${c.questions} questions re-opened`, c.payments != null && `${c.payments} payments cleared`,
    c.gifts != null && `${c.gifts} gifts deleted`].filter(Boolean);
  return parts.length ? ' ' + parts.join(', ') + '.' : '';
};

/** Upload the Zelle QR code image (from the bank app's "Receive with QR code" screen). Shrunk on the phone before upload. */
function ZelleQrUpload({ has, version, onChange }: { has: boolean; version: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true); setErr('');
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
      await api('/api/admin/pay/zelle-qr', { method: 'PUT', json: { data_url: cv.toDataURL('image/png') } });
      onChange();
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  async function remove() {
    setBusy(true); setErr('');
    try { await api('/api/admin/pay/zelle-qr', { method: 'DELETE' }); onChange(); } catch (e) { setErr(errText(e)); }
    setBusy(false);
  }
  return (
    <div className="rounded-md border border-ivory/15 p-3 space-y-2">
      <div className="font-semibold text-sm">Zelle QR code</div>
      <p className="text-xs text-muted">In your bank app, open Zelle and find your QR code (often under Receive or your profile). Screenshot it and upload it here. You can crop the screenshot first, but you don't have to.</p>
      {has && <img src={`/api/pay/zelle-qr?v=${encodeURIComponent(version)}`} alt="Zelle QR code" className="w-40 h-40 object-contain bg-white rounded p-1" />}
      <div className="flex gap-2 items-center">
        <label className="inline-flex items-center min-h-10 px-3 rounded-md bg-gold text-ink font-bold text-sm cursor-pointer">
          {busy ? 'Working…' : has ? 'Replace image' : 'Upload image'}
          <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {has && <button className="text-sm text-muted underline" onClick={remove} disabled={busy}>Remove</button>}
      </div>
      {err && <p className="text-xs text-red-300">{err}</p>}
    </div>
  );
}

export default function Settings() {
  const { event, reload } = useAdmin();
  const tz = event.timezone;
  const [f, setF] = useState({
    couple_names: event.couple_names,
    wedding_date: event.wedding_date ? String(event.wedding_date).slice(0, 10) : '',
    timezone: event.timezone,
    buy_in: String(event.buy_in_cents / 100),
    payment_note: event.payment_note,
    payout_mode: event.payout_mode,
    split: (Array.isArray(event.payout_split) && event.payout_split.length === 3 ? event.payout_split : [60, 30, 10]).map(String),
    prize_paid_only: event.prize_paid_only,
    allow_fun_play: (event as any).allow_fun_play !== false,
    gifts_on: event.gifts_on === true,
    fun_only: (event as any).fun_only === true,
    theme: (event as any).theme || 'speakeasy',
    prize_note: (event as any).prize_note ?? '',
    fund_note: event.fund_note ?? '',
    apple_pay_phone: (event as any).apple_pay_phone ?? '',
    pay_message: (event as any).pay_message || DEFAULT_PAY_MESSAGE,
    lock_at: isoToLocalInput(event.lock_at, tz),
  });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [resetText, setResetText] = useState('');
  const [resetScope, setResetScope] = useState<ResetScope | null>(null);
  const [log, setLog] = useState<any[] | null>(null);
  const set = (k: keyof typeof f, v: unknown) => setF({ ...f, [k]: v });

  async function save() {
    setMsg(''); setErr('');
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        json: {
          couple_names: f.couple_names, wedding_date: f.wedding_date || null, timezone: f.timezone,
          buy_in_cents: Math.round(Number(f.buy_in) * 100), payment_note: f.payment_note,
          payout_mode: f.payout_mode, payout_split: f.split.map(Number), prize_paid_only: f.prize_paid_only, allow_fun_play: f.allow_fun_play,
          gifts_on: f.gifts_on, fund_note: f.fund_note,
          apple_pay_phone: f.apple_pay_phone, pay_message: f.pay_message,
          fun_only: f.fun_only, prize_note: f.prize_note, theme: f.theme,
          lock_at: localInputToIso(f.lock_at, f.timezone),
        },
      });
      applyTheme(f.theme);
      setMsg('Saved.');
      reload();
    } catch (e) { setErr(errText(e)); }
  }

  async function reset() {
    if (!resetScope) return;
    setMsg(''); setErr('');
    try {
      const r = await api('/api/admin/reset', { json: { confirm: resetText, scope: resetScope } });
      setMsg(`${RESETS[resetScope].label} done.${resetSummary(r.counts)}`);
      setResetText(''); setResetScope(null);
    } catch (e) { setErr(errText(e)); }
  }


  useEffect(() => {
    api('/api/admin/audit').then((d) => setLog(d.log.map((l: any) => {
      let detail = l.detail;
      try { if (typeof detail === 'string') detail = JSON.parse(detail); } catch {}
      return { ...l, detail: detail && typeof detail === 'object' ? detail : {} };
    }))).catch(() => {});
  }, [msg]);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h1 className="font-display text-2xl font-bold text-gold">Settings</h1>
        <div className="space-y-2">
          <div className="text-xs text-muted">Color theme (changes the whole site and TV for everyone after you save)</div>
          <div className="grid grid-cols-2 gap-2">
            {THEMES.map((t) => (
              <button key={t.id} type="button" onClick={() => { set('theme', t.id); applyTheme(t.id); }}
                className={`rounded-lg p-3 text-left border-2 transition ${f.theme === t.id ? 'border-gold' : 'border-ivory/15'}`}
                style={{ background: t.swatch[0] }}>
                <div className="flex gap-1 mb-2">
                  {t.swatch.map((c) => <span key={c} className="w-6 h-6 rounded-full border border-white/20" style={{ background: c }} />)}
                </div>
                <div className="font-semibold" style={{ color: t.swatch[3] }}>{t.name}{t.id === 'speakeasy' && <span className="text-xs font-normal opacity-70"> (default)</span>}</div>
                <div className="text-xs" style={{ color: t.swatch[2] }}>{t.blurb}</div>
              </button>
            ))}
          </div>
          {f.theme !== ((event as any).theme || 'speakeasy') && <p className="text-xs text-gold">Previewing on this screen. Tap Save settings to apply it for everyone.</p>}
        </div>
        <label className="block text-xs text-muted">Couple names (use &amp;)
          <input className={input} value={f.couple_names} onChange={(e) => set('couple_names', e.target.value)} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-muted">Wedding date
            <input type="date" className={input} value={f.wedding_date} onChange={(e) => set('wedding_date', e.target.value)} /></label>
          <label className="text-xs text-muted">Time zone
            <select className={input} value={f.timezone} onChange={(e) => set('timezone', e.target.value)}>
              {!US_ZONES.some(([z]) => z === f.timezone) && <option value={f.timezone}>{f.timezone}</option>}
              {US_ZONES.map(([z, label]) => <option key={z} value={z}>{label}</option>)}
            </select></label>
        </div>
        <label className="block text-xs text-muted">Global lock time ({US_ZONES.find(([z]) => z === f.timezone)?.[1] ?? f.timezone} time). Suggested: just before the ceremony starts.
          <input type="datetime-local" className={input} value={f.lock_at} onChange={(e) => set('lock_at', e.target.value)} /></label>
        {event.lock_at && <p className="text-xs text-muted">Currently: {fmtTime(event.lock_at, tz, true)}</p>}
        <div className={f.fun_only ? 'rounded-lg border-2 border-gold bg-oxblood/40 p-3 space-y-2' : 'rounded-lg border border-ivory/15 p-3 space-y-2'}>
          <label className="flex items-center gap-3 min-h-12 text-sm font-semibold">
            <input type="checkbox" className="w-6 h-6 accent-gold" checked={f.fun_only} onChange={(e) => set('fun_only', e.target.checked)} />
            For fun only (no buy-in, no pot, no payouts)
          </label>
          <p className="text-xs text-muted">Guests play for points and bragging rights. All money is hidden everywhere; turning this off brings your money settings back.</p>
          {f.fun_only && (
            <label className="block text-xs text-muted">Prize (optional), e.g. “A bottle of champagne”. Leave blank for bragging rights.
              <input className={input} value={f.prize_note} maxLength={120} onChange={(e) => set('prize_note', e.target.value)} placeholder="Bragging rights" /></label>
          )}
        </div>
        {!f.fun_only && <>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-muted">Buy-in ($)
            <input inputMode="decimal" className={input} value={f.buy_in} onChange={(e) => set('buy_in', e.target.value.replace(/[^0-9.]/g, ''))} /></label>
          <label className="text-xs text-muted">Payout
            <select className={input} value={f.payout_mode} onChange={(e) => set('payout_mode', e.target.value)}>
              <option value="winner_takes_all">Winner takes all</option>
              <option value="split_ties">Split among ties for 1st</option>
              <option value="top3">Top 3</option>
            </select></label>
        </div>
        {f.payout_mode === 'top3' && (
          <div className="grid grid-cols-3 gap-2">
            {['1st %', '2nd %', '3rd %'].map((l, i) => (
              <label key={l} className="text-xs text-muted">{l}
                <input inputMode="numeric" className={input} value={f.split[i]} onChange={(e) => set('split', f.split.map((s, j) => j === i ? e.target.value.replace(/\D/g, '') : s))} /></label>
            ))}
          </div>
        )}
        <label className="flex items-center gap-3 min-h-12 text-sm">
          <input type="checkbox" className="w-6 h-6 accent-gold" checked={f.gifts_on} onChange={(e) => set('gifts_on', e.target.checked)} />
          Let guests give extra to the honeymoon fund (optional for them; also on the Fund tab)
        </label>
        {f.gifts_on && (
          <label className="block text-xs text-muted">Where honeymoon gifts go (leave blank to use the buy-in payment note)
            <input className={input} value={f.fund_note} onChange={(e) => set('fund_note', e.target.value)} placeholder="Zelle christie@email.com" /></label>
        )}
        <label className="block text-xs text-muted">Payment note shown to guests
          <input className={input} value={f.payment_note} onChange={(e) => set('payment_note', e.target.value)} placeholder="Zelle 555-555-0100 (Christie)" /></label>
        <ZelleQrUpload has={!!(event as any).zelle_qr_at} version={String((event as any).zelle_qr_at ?? '')} onChange={reload} />
        <div className="rounded-md border border-ivory/15 p-3 space-y-2">
          <div className="font-semibold text-sm">Apple Cash (iMessage)</div>
          <label className="block text-xs text-muted">iPhone number that receives Apple Cash in iMessage (leave blank to hide the button)
            <input className={input} type="tel" inputMode="tel" value={f.apple_pay_phone} onChange={(e) => set('apple_pay_phone', e.target.value)} placeholder="(555) 555-0100" /></label>
          <label className="block text-xs text-muted">Pre-written iMessage. <b className="text-ivory">{'{name}'}</b> becomes the guest's sign-in name and <b className="text-ivory">{'{amount}'}</b> the buy-in.
            <textarea className={input + ' py-2 min-h-20'} maxLength={300} value={f.pay_message} onChange={(e) => set('pay_message', e.target.value)} /></label>
          <p className="text-xs text-muted">Preview: <span className="text-ivory">{fillPayMessage(f.pay_message, 'Aunt Linda', Math.round(Number(f.buy_in) * 100) || 0)}</span></p>
        </div>
        <label className="flex items-center gap-3 min-h-12 text-sm">
          <input type="checkbox" className="w-6 h-6 accent-gold" checked={f.prize_paid_only} onChange={(e) => set('prize_paid_only', e.target.checked)} />
          Only paid guests who joined before lock can win money
        </label>
        <label className="flex items-start gap-3 min-h-12 text-sm">
          <input type="checkbox" className="w-6 h-6 accent-gold mt-0.5" checked={f.allow_fun_play} onChange={(e) => set('allow_fun_play', e.target.checked)} />
          <span>Let guests play free, just for fun, alongside buy-in players
            <span className="block text-xs text-muted">They choose “Just for fun” when they sign up (or switch later). They show on the leaderboard with a 🎈 but can never win money.</span></span>
        </label>
        </>}
        <Btn className="w-full" onClick={save}>Save settings</Btn>
        {msg && <p className="text-sm text-gold">{msg}</p>}
        {err && <p className="text-sm text-red-300">{err}</p>}
      </section>

      <EventReady onDone={(m) => { setMsg(m); reload(); }} />

      <section className="space-y-2">
        <h2 className="font-display text-xl font-bold text-gold">Tools</h2>
        <div className="grid grid-cols-2 gap-2">
          <a href="/api/admin/export/picks.csv"><Btn variant="dark" className="w-full">Export picks CSV</Btn></a>
          <a href="/api/admin/export/standings.csv"><Btn variant="dark" className="w-full">Export standings CSV</Btn></a>
          <a href="/tv" target="_blank" rel="noreferrer"><Btn variant="dark" className="w-full">Open TV view</Btn></a>
          <Btn variant="dark" onClick={async () => { await api('/api/admin/logout', { json: {} }); location.reload(); }}>Sign out</Btn>
        </div>
        <div className="rounded-md border border-oxblood-2 bg-oxblood/30 p-3 space-y-2">
          <p className="text-sm"><b>Reset</b>: pick what to clear. Questions and settings are never deleted.</p>
          <div className="space-y-1.5">
            {(Object.keys(RESETS) as ResetScope[]).map((k) => (
              <button key={k} type="button" onClick={() => { setResetScope(resetScope === k ? null : k); setResetText(''); }}
                className={`w-full text-left rounded-md border-2 px-3 py-2 ${resetScope === k ? 'border-red-400 bg-oxblood/60' : 'border-ivory/15'}`}>
                <div className="font-bold text-sm uppercase tracking-wide">{RESETS[k].label}</div>
                <div className="text-xs text-muted">{RESETS[k].what}</div>
              </button>
            ))}
          </div>
          {resetScope && (
            <div className="space-y-2 pt-1">
              <input className={input} value={resetText} onChange={(e) => setResetText(e.target.value)} placeholder="Type RESET to confirm" />
              <ConfirmBtn variant="red" className="w-full" disabled={resetText !== 'RESET'} onConfirm={reset} confirmText="Tap again: this can't be undone">
                {RESETS[resetScope].label}
              </ConfirmBtn>
            </div>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-xl font-bold text-gold">Audit log</h2>
        <ul className="text-xs space-y-1 max-h-96 overflow-y-auto">
          {(log ?? []).map((l) => (
            <li key={l.id} className="flex gap-2 border-b border-ivory/5 py-1">
              <span className="text-muted w-20 shrink-0">{fmtTime(l.created_at, tz)}</span>
              <span className="text-gold w-32 shrink-0">{l.action.replace(/_/g, ' ')}</span>
              <span className="text-ivory/70 break-all">{l.detail?.prompt ?? l.detail?.name ?? l.detail?.answer ?? ''}{l.detail?.answer && l.detail?.prompt ? ` → ${l.detail.answer}` : ''}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** One button for the real night: clears every guest and all test activity, keeps the questions exactly as set up. */
function EventReady({ onDone }: { onDone: (msg: string) => void }) {
  const { event } = useAdmin();
  const { data: qs } = usePoll(() => api<{ questions: { status: string; type: string; id: string }[] }>('/api/admin/questions'), 30000);
  const { data: gs } = usePoll(() => api<{ guests: { joined_at: string }[] }>('/api/admin/guests'), 30000);
  const [err, setErr] = useState('');
  const tz = event.timezone;
  const on = qs?.questions.filter((q) => q.status !== 'draft') ?? [];
  const placeholderPay = /your-handle|set the phone or email/i.test(event.payment_note || '');
  const lockPast = !!event.lock_at && new Date(event.lock_at).getTime() < Date.now();
  const checks: [boolean | 'optional', string][] = [
    [on.length > 0, `${on.length} questions turned on`],
    [!!event.tiebreaker_question_id && on.some((q) => q.id === event.tiebreaker_question_id), 'Tiebreaker question is on'],
    [!!event.lock_at && !lockPast, !event.lock_at ? 'No lock time set (you can tap “Lock all now” instead)'
      : lockPast ? `Lock time ${fmtTime(event.lock_at, tz, true)} has already passed: set the real one above` : `Picks lock ${fmtTime(event.lock_at, tz, true)}`],
    ...(event.fun_only ? [] : [
      [!!event.payment_note && !placeholderPay, placeholderPay || !event.payment_note ? 'Zelle details still need setting (payment note)' : `Payment note: ${event.payment_note}`] as [boolean | 'optional', string],
      [event.zelle_qr_at || event.apple_pay_phone ? true : 'optional', event.zelle_qr_at || event.apple_pay_phone
        ? [event.zelle_qr_at && 'Zelle QR code', event.apple_pay_phone && 'Apple Cash'].filter(Boolean).join(' + ') + ' set up'
        : 'Optional: add a Zelle QR code or Apple Cash number'] as [boolean | 'optional', string],
    ]),
  ];
  const since = event.ready_at ? gs?.guests.filter((g) => new Date(g.joined_at) >= new Date(event.ready_at!)).length : null;
  const total = gs?.guests.length ?? 0;

  async function go() {
    setErr('');
    try {
      const r = await api('/api/admin/reset', { json: { confirm: 'RESET', scope: 'ready' } });
      onDone(`Event ready. ${r.counts.guests ?? 0} test guests cleared; questions kept as they were.`);
    } catch (e) { setErr(errText(e)); }
  }

  return (
    <section className="space-y-2">
      <h2 className="font-display text-xl font-bold text-gold">Event ready</h2>
      <div className="rounded-md border-2 border-gold/60 bg-ink-2 p-3 space-y-3">
        <p className="text-sm">
          Gives guests a <b>fresh sign-up</b>: removes every guest and what they did (names, PINs, picks, payments, gifts, problem reports).
        </p>
        <p className="text-sm">
          <b>Everything else stays exactly as you set it</b>: questions (wording, order, on/off), lock time, buy-in, payout, Zelle and Apple Cash details, theme and QR signs.
          If you locked or scored questions while testing, they're simply opened again so guests can pick.
        </p>
        <ul className="text-sm space-y-1">
          {checks.map(([ok, label]) => (
            <li key={label} className="flex gap-2">
              <span className={ok === 'optional' ? 'text-muted' : ok ? 'text-gold' : 'text-red-300'}>{ok === 'optional' ? '·' : ok ? '✓' : '!'}</span>
              <span className={ok === 'optional' ? 'text-muted' : ok ? '' : 'text-red-200'}>{label}</span>
            </li>
          ))}
        </ul>
        {event.ready_at && (
          <p className="text-xs text-gold">
            Set event ready {fmtTime(event.ready_at, tz, true)}.{since != null && ` ${since} guest${since === 1 ? '' : 's'} joined since then`}
            {since != null && total > since && ` (${total - since} from before)`}.
          </p>
        )}
        <ConfirmBtn variant="gold" className="w-full" onConfirm={go} confirmText={`Tap again: remove all ${total} guests`}>
          Set event ready
        </ConfirmBtn>
        {err && <p className="text-sm text-red-300">{err}</p>}
      </div>
    </section>
  );
}
