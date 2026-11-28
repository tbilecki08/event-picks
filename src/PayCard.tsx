import { money } from './lib';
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
        <div className="rounded-md bg-ink/40 border border-gold/30 p-3">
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
        <div className="rounded-md bg-ink/40 border border-gold/30 p-3">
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
