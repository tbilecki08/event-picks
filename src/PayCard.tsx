import { useState } from 'react';
import { api, money, usePoll } from './lib';
import type { PublicEvent } from './ui';

export const DEFAULT_PAY_MESSAGE = 'Hi! Here is my {amount} buy-in for the wedding picks game. My name in the game: {name}';

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function fillPayMessage(template: string, name: string | undefined, amountCents: number) {
  return (template?.trim() || DEFAULT_PAY_MESSAGE)
    .replaceAll('{name}', name?.trim() || '(your name)')
    .replaceAll('{amount}', money(amountCents));
}

/** sms: link that opens iMessage (the Messages app) with the number and text filled in (iOS wants "&body=", others "?body="). */
export function smsLink(phone: string, body: string, ios = isIOS()) {
  return `sms:${phone}${ios ? '&' : '?'}body=${encodeURIComponent(body)}`;
}

export const hasPayOptions = (e: PublicEvent) => !e.fun_only && (!!e.zelle_qr_at || !!e.apple_pay_phone);

const prettyPhone = (p: string) => {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p;
};

/** How to pay the buy-in: Zelle QR code and/or Apple Cash in iMessage. */
export function PayCard({ event, guestName }: { event: PublicEvent; guestName?: string }) {
  const amount = money(event.buy_in_cents);
  const ios = isIOS();
  const msg = fillPayMessage(event.pay_message, guestName, event.buy_in_cents);
  return (
    <div className="space-y-3 text-sm">
      {event.zelle_qr_at && (
        <div className="rounded-md bg-ink/40 border border-gold/30 p-3 text-center">
          <div className="font-bold text-gold">Zelle</div>
          <img src={`/api/pay/zelle-qr?v=${encodeURIComponent(String(event.zelle_qr_at))}`} alt="Zelle QR code"
            className="mx-auto my-2 w-56 h-56 object-contain rounded bg-white p-2" />
          <p className="text-xs text-muted leading-snug">
            In your bank app, open Zelle and choose <b className="text-ivory">Send</b>, then the <b className="text-ivory">QR code</b> option, and scan this.
            {' '}On your own phone? Take a screenshot; many bank apps can scan a QR code from your photos.
            {event.payment_note && <> Or send to: <b className="text-ivory">{event.payment_note}</b>.</>}
          </p>
          <p className="text-xs mt-1">Send <b className="text-gold">{amount}</b> and put {guestName ? <b className="text-ivory">“{guestName}”</b> : 'your name'} in the memo.</p>
        </div>
      )}
      {event.apple_pay_phone && (
        <div className="rounded-md bg-ink/40 border border-gold/30 p-3 text-center">
          <div className="font-bold text-gold">Apple Cash (iMessage)</div>
          <a href={smsLink(event.apple_pay_phone, msg, ios)}
            className="mt-2 flex items-center justify-center gap-2 min-h-12 rounded-md bg-ivory text-ink font-bold">
             Send Apple Cash in iMessage
          </a>
          <p className="text-xs text-muted mt-2 leading-snug">
            Opens iMessage to {prettyPhone(event.apple_pay_phone)} with a note that has your name in it. Send the note, then tap
            {' '}<b className="text-ivory">＋</b> next to the text box, choose <b className="text-ivory">Apple Cash</b>, and send <b className="text-gold">{amount}</b>.
          </p>
          {!ios && <p className="text-xs text-gold mt-1">Apple Cash works on iPhone only. On other phones, use Zelle.</p>}
        </div>
      )}
    </div>
  );
}

export type PayState = { full_name?: string; for_fun?: boolean; fun_locked?: boolean; paid: boolean; paid_claimed_at: string | null; paid_method: string | null; paid_note: string | null; paid_claim_rejected_at: string | null };
const METHOD_LABEL: Record<string, string> = { zelle: 'Zelle', apple_cash: 'Apple Cash', other: 'another way' };

/** Under the buy-in box: pay options, then "I've sent my buy-in" -> awaiting the admin's check -> paid. */
/** The guest's own payment status, polled so "paid" shows up soon after the admin confirms it. */
export function usePayState(enabled: boolean) {
  return usePoll(() => (enabled ? api<{ guest: PayState }>('/api/me').then((d) => d.guest) : Promise.resolve(null)), 20000, [enabled]);
}

export function BuyInStatus({ event, guestName, data, setData }: {
  event: PublicEvent; guestName: string; data: PayState | null; setData: (d: PayState) => void;
}) {
  const [showPay, setShowPay] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState(false);
  const [note, setNote] = useState('');
  if (!data) return null;

  async function claim(method: string | null) {
    setBusy(true);
    try {
      const r = await api<PayState>('/api/me/paid-claim', method ? { json: { method, note } } : { method: 'DELETE' });
      setData({ ...data!, ...r });
      setChoosing(false); setShowPay(false); setOther(false); setNote('');
    } catch { /* keep the current state */ }
    setBusy(false);
  }

  if (data.paid) {
    return (
      <div className="pt-3 flex justify-center">
        <div className="rounded-full bg-gold/15 border border-gold/50 text-gold font-bold text-sm px-4 py-2">✓ You're paid. Good luck!</div>
      </div>
    );
  }
  if (data.paid_claimed_at) {
    return (
      <div className="pt-3 text-center">
        <div className="rounded-md bg-ink/40 border border-gold/40 px-3 py-2 text-sm">
          ⏳ Thanks! You sent your buy-in {data.paid_method === 'other' && data.paid_note
            ? <>by <b className="text-gold">“{data.paid_note}”</b></>
            : <>with <b className="text-gold">{METHOD_LABEL[data.paid_method ?? 'other'] ?? 'another way'}</b></>}.
          <div className="text-xs text-muted mt-0.5">We'll check it and mark you as paid soon.</div>
        </div>
        <button className="mt-1 text-xs text-muted underline min-h-8" disabled={busy} onClick={() => claim(null)}>Oops, I haven't sent it yet</button>
      </div>
    );
  }
  const methods: [string, string][] = [['zelle', 'Zelle'], ...(event.apple_pay_phone ? [['apple_cash', 'Apple Cash'] as [string, string]] : []), ['other', 'Other']];
  return (
    <div className="pt-3 space-y-3">
      {data.paid_claim_rejected_at && (
        <p className="text-xs text-center text-gold">We couldn't find your payment yet. Check that it went through, then tap “I've sent my buy-in” again.</p>
      )}
      <div className="flex flex-col items-center gap-2">
        {hasPayOptions(event) && (
          <button onClick={() => setShowPay(!showPay)} className="min-h-11 px-6 rounded-md bg-gold text-ink font-bold text-sm">
            {showPay ? 'Hide payment options' : 'Pay my buy-in'}
          </button>
        )}
      </div>
      {showPay && <PayCard event={event} guestName={data.full_name || guestName} />}
      <div className="flex flex-col items-center gap-2">
        {!choosing ? (
          <button onClick={() => setChoosing(true)} className="min-h-11 px-5 rounded-md border-2 border-gold/60 text-gold font-bold text-sm">
            I've sent my buy-in
          </button>
        ) : (
          <div className="text-center w-full">
            <div className="text-xs text-muted mb-1.5">How did you send it?</div>
            <div className="flex flex-wrap justify-center gap-2">
              {methods.map(([m, label]) => (
                <button key={m} disabled={busy} onClick={() => (m === 'other' ? setOther(true) : claim(m))}
                  className={'min-h-11 px-4 rounded-md font-bold text-sm ' + (m === 'other' && other ? 'bg-gold text-ink' : 'bg-ivory text-ink')}>{label}</button>
              ))}
            </div>
            {other && (
              <form className="mt-2 mx-auto w-full max-w-md flex gap-2" onSubmit={(e) => { e.preventDefault(); if (note.trim()) claim('other'); }}>
                <input autoFocus value={note} maxLength={100} onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. cash to Christie" className="flex-1 min-w-0 min-h-11 rounded-md bg-ivory text-ink px-3" />
                <button type="submit" disabled={busy || !note.trim()} className="min-h-11 px-4 rounded-md bg-gold text-ink font-bold text-sm disabled:opacity-40">Send</button>
              </form>
            )}
            <button className="mt-1 text-xs text-muted underline min-h-8" onClick={() => { setChoosing(false); setOther(false); }}>Cancel</button>
          </div>
        )}
        {event.allow_fun_play && !choosing && (
          <button disabled={busy} className="text-xs text-muted underline underline-offset-4 min-h-8"
            onClick={async () => { setBusy(true); try { setData({ ...data!, ...(await api<PayState>('/api/me/mode', { json: { for_fun: true } })) }); } catch { /* stay */ } setBusy(false); }}>
            Not buying in? Play just for fun instead (free, can’t win money)
          </button>
        )}
      </div>
    </div>
  );
}
