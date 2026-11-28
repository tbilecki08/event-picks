import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { money } from '../../lib';
import { Btn } from '../../ui';
import { useAdmin } from './Admin';

/** Printable table card: four 4x6-ish cards per US Letter page. */
export default function Qr() {
  const { event } = useAdmin();
  const url = window.location.origin + '/';
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 0, color: { dark: '#14110F', light: '#00000000' } }).then(setSvg);
  }, [url]);
  const [first, second] = event.couple_names.split(/\s*&\s*/);

  const card = (k: number) => (
    <div key={k} className="qr-card relative bg-ivory text-ink p-6 flex flex-col items-center text-center"
      style={{ outline: '1.5px solid var(--color-gold)', outlineOffset: -10, border: '6px solid var(--color-oxblood)', printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
      <div className="text-[10px] tracking-[.4em] uppercase text-oxblood">The House of</div>
      <div className="font-display font-black text-3xl leading-tight mt-1">{first} <span className="italic text-gold">&amp;</span> {second}</div>
      <div className="font-display text-xl font-bold mt-2">Make Your Picks</div>
      <div className="w-40 h-40 my-3" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="text-sm">Scan, type your name, and call the night.</div>
      <div className="text-xs mt-1 text-oxblood">Long shots pay big · Buy-in {money(event.buy_in_cents)}</div>
      {event.payment_note && <div className="text-xs mt-0.5">{event.payment_note}</div>}
      <div className="text-[10px] mt-2 opacity-70 break-all">{url.replace(/^https?:\/\//, '')}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="no-print flex items-center gap-3">
        <div className="flex-1">
          <h1 className="font-display text-2xl font-bold text-gold">QR table card</h1>
          <p className="text-xs text-muted">Prints four cards per page. Points to {url}</p>
        </div>
        <Btn onClick={() => window.print()}>Print</Btn>
      </div>
      <style>{`@media print { @page { size: letter; margin: .4in; } .qr-sheet { gap: .3in !important; } .qr-card { break-inside: avoid; } }`}</style>
      <div className="qr-sheet grid grid-cols-2 gap-4">{[0, 1, 2, 3].map(card)}</div>
    </div>
  );
}
