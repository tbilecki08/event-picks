import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { cx } from '../../lib';
import { Btn } from '../../ui';
import { useAdmin } from './Admin';
import { drawSignImage, downloadCanvas } from './qrImage';

/**
 * Printable QR signs on US Letter, at real size, cut to standard frame sizes:
 *  - 8x10: one per page (8 x 10 frame)
 *  - 5x7:  two per landscape page
 *  - 4x6:  three per page (one turned sideways on top + two upright below)
 */
type Layout = '8x10' | '5x7' | '4x6';
type Spot = { x: number; y: number; rot?: boolean };
const LAYOUTS: Record<Layout, { label: string; note: string; landscape: boolean; w: number; h: number; font: number; qr: number; spots: Spot[] }> = {
  '8x10': { label: '8 × 10', note: 'One 8 × 10 in sign. Trim the thin white edge on the dashed line to fit an 8 × 10 frame, or leave it as a letter-size sign.',
    landscape: false, w: 8, h: 10, font: 22, qr: 4.4, spots: [{ x: 0, y: 0.25 }] },
  '5x7': { label: '5 × 7', note: 'Two 5 × 7 in cards on a sideways (landscape) page. Cut on the dashed lines to fit 5 × 7 frames.',
    landscape: true, w: 5, h: 7, font: 15, qr: 3, spots: [{ x: 0.25, y: 0.5 }, { x: 5.25, y: 0.5 }] },
  '4x6': { label: '4 × 6', note: 'Three 4 × 6 in cards: one turned sideways at the top and two upright below. Cut on the dashed lines to fit 4 × 6 frames or card stands.',
    landscape: false, w: 4, h: 6, font: 12, qr: 2.4, spots: [{ x: 1, y: 0, rot: true }, { x: 0, y: 4.25 }, { x: 4, y: 4.25 }] },
};

export default function Qr() {
  const { event } = useAdmin();
  const url = window.location.origin + '/';
  const [layout, setLayout] = useState<Layout>('8x10');
  const [bw, setBw] = useState(false);
  // Black & white: white card, black text, thinner border (saves toner)
  const C = bw
    ? { bg: '#fff', ink: '#000', accent: '#000', amp: '#000', frame: '#000', line: '#000' }
    : { bg: 'var(--color-ivory)', ink: 'var(--color-ink)', accent: 'var(--color-oxblood)', amp: 'var(--color-gold)', frame: 'var(--color-oxblood)', line: 'var(--color-gold)' };
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#14110F', light: '#00000000' } }).then(setSvg);
  }, [url]);
  const [first, second] = event.couple_names.split(/\s*&\s*/);
  // "Zelle siegels2026@gmail.com" -> "Zelle for buy-in: siegels2026@gmail.com"
  const note = event.fun_only ? '' : (event.payment_note ?? '').trim();
  const payLine = !note ? '' : /^zelle\b/i.test(note)
    ? `Zelle for buy-in: ${note.replace(/^zelle\b[:\s]*/i, '')}`
    : `Buy-in: ${note}`;
  const [perPage, setPerPage] = useState<'fit' | 'one'>('fit');
  const base = LAYOUTS[layout];
  const fitCount = base.spots.length;
  // "1 per page": one sign centred on an upright letter page, with cut lines.
  const L = perPage === 'one' && fitCount > 1
    ? { ...base, landscape: false, spots: [{ x: (8 - base.w) / 2, y: (10.5 - base.h) / 2 }],
        note: `One ${base.w} × ${base.h} in sign in the middle of the page. Cut on the dashed lines.` }
    : base;
  const [saving, setSaving] = useState(false);
  async function saveImage() {
    setSaving(true);
    try {
      const cv = await drawSignImage({
        wIn: L.w, hIn: L.h, fontPt: L.font, qrIn: L.qr, first, second, url, bw,
        line2: payLine || undefined,
      });
      await downloadCanvas(cv, `qr-sign-${layout}${bw ? '-bw' : ''}.jpg`);
    } finally { setSaving(false); }
  }

  const card = (spot: Spot, k: number) => (
    <div key={k} className="qr-cut absolute" style={{ left: `${spot.x}in`, top: `${spot.y}in`, width: `${spot.rot ? L.h : L.w}in`, height: `${spot.rot ? L.w : L.h}in` }}>
    <div className="absolute flex items-center justify-center" style={{ width: `${L.w}in`, height: `${L.h}in`,
      left: 0, top: 0, transformOrigin: 'top left', transform: spot.rot ? `translateY(${L.w}in) rotate(-90deg)` : undefined }}>
      <div className="flex flex-col items-center justify-between text-center"
        style={{ width: `calc(${L.w}in - .3in)`, height: `calc(${L.h}in - .3in)`, fontSize: `${L.font}pt`, padding: '.9em',
          background: C.bg, color: C.ink,
          outline: `${bw ? 1 : 1.5}px solid ${C.line}`, outlineOffset: '-.55em', border: `${bw ? (L.w >= 8 ? 4 : 3) : (L.w >= 8 ? 10 : 6)}px solid ${C.frame}`,
          printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
        <div className="flex flex-col items-center">
        <div className="uppercase" style={{ color: C.accent, fontSize: '.7em', letterSpacing: '.4em' }}>The House of</div>
        <div className="font-display font-black leading-tight" style={{ fontSize: '2.2em', marginTop: '.15em' }}>
          {first} {second && <><span className="italic" style={{ color: C.amp }}>&amp;</span> {second}</>}
        </div>
        <div className="font-display font-bold" style={{ fontSize: '1.5em', marginTop: '.3em' }}>Make Your Picks</div>
        <div style={{ width: `${L.qr}in`, height: `${L.qr}in`, marginTop: '.6em' }} dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="whitespace-nowrap" style={{ fontSize: '.75em', marginTop: '.45em' }}>
          <span className="opacity-70">Or visit: </span><b>{url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</b>
        </div>
        </div>
        <div className="flex flex-col items-center">
        <div className="font-bold" style={{ textWrap: 'balance' } as React.CSSProperties}>Scan, type your name, and call the night.</div>
        {payLine && <div style={{ fontSize: '.8em', marginTop: '.3em' }}>{payLine}</div>}
        </div>
      </div>
    </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="no-print space-y-3">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <h1 className="font-display text-2xl font-bold text-gold">QR signs</h1>
            <p className="text-xs text-muted">Points to {url}</p>
          </div>
          <div className="flex flex-col gap-2 items-end">
            <Btn onClick={() => window.print()}>Print</Btn>
            <Btn variant="ghost" disabled={saving} onClick={saveImage}>{saving ? 'Saving…' : `Save one ${L.w} × ${L.h} as image`}</Btn>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(LAYOUTS) as Layout[]).map((k) => (
            <button key={k} onClick={() => setLayout(k)}
              className={cx('px-3 min-h-10 rounded-md border text-sm', layout === k ? 'bg-gold text-ink border-gold font-bold' : 'border-ivory/20 text-ivory')}>
              {LAYOUTS[k].label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {fitCount > 1 && (['one', 'fit'] as const).map((v) => (
            <button key={v} onClick={() => setPerPage(v)}
              className={cx('px-3 min-h-10 rounded-md border text-sm', perPage === v ? 'bg-gold text-ink border-gold font-bold' : 'border-ivory/20 text-ivory')}>
              {v === 'one' ? '1 per page' : `${fitCount} per page`}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {([[false, 'Color'], [true, 'Black & white']] as const).map(([v, label]) => (
            <button key={label} onClick={() => setBw(v)}
              className={cx('px-3 min-h-10 rounded-md border text-sm', bw === v ? 'bg-gold text-ink border-gold font-bold' : 'border-ivory/20 text-ivory')}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">{L.note} <b>Save as image</b> downloads one {L.w} × {L.h} in sign as a 300 dpi JPG for photo-print sites (order it at {L.w} × {L.h}). To print at home, use Print: in the print dialog choose Letter{L.landscape ? ' (landscape)' : ''}, scale 100% (not “Fit to page”), and {bw ? 'set Color to Black & white if your printer asks' : 'turn on background graphics'}.</p>
      </div>
      <style>{`
        @media print {
          @page { size: letter ${L.landscape ? 'landscape' : 'portrait'}; margin: .25in; }
          body * { visibility: hidden; }
          .qr-sheet, .qr-sheet * { visibility: visible; }
          .qr-sheet { position: absolute; left: 0; top: 0; zoom: 1 !important; }
        }
        @media screen { .qr-sheet { zoom: .42; } }
        .qr-cut { outline: 1px dashed #999; outline-offset: -.5px; }
      `}</style>
      <div className="overflow-x-auto">
        <div className="qr-sheet bg-white relative" style={{ width: L.landscape ? '10.5in' : '8in', height: L.landscape ? '8in' : '10.5in' }}>
          {L.spots.map(card)}
        </div>
      </div>
    </div>
  );
}
