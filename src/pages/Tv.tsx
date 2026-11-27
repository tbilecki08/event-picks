import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, usePoll, money, pct } from '../lib';
import { Chip, modeLabel, type Board } from '../ui';

const W = 1920, H = 1080, ROW = 64;

function useScale() {
  const calc = () => Math.min(window.innerWidth / W, window.innerHeight / H);
  const [s, setS] = useState(calc);
  useEffect(() => { const on = () => setS(calc()); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return s;
}

/** Two rows of marquee bulbs around the frame, evenly spaced, blinking in a checkerboard chase. */
const BAND = 52;
function ring(inset: number, gap: number) {
  const pts: [number, number][] = [];
  const w = W - 2 * inset, h = H - 2 * inset;
  const nx = Math.round(w / gap), ny = Math.round(h / gap);
  const sx = w / nx, sy = h / ny;
  for (let i = 0; i <= nx; i++) pts.push([inset + i * sx, inset]);
  for (let j = 1; j <= ny; j++) pts.push([W - inset, inset + j * sy]);
  for (let i = nx - 1; i >= 0; i--) pts.push([inset + i * sx, H - inset]);
  for (let j = ny - 1; j >= 1; j--) pts.push([inset, inset + j * sy]);
  return pts;
}
function Bulbs() {
  const outer = ring(14, 30);
  const inner = ring(37, 30);
  return (
    <svg className="absolute inset-0 pointer-events-none" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <defs>
        <radialGradient id="bulb">
          <stop offset="0%" stopColor="#FFF8E1" />
          <stop offset="55%" stopColor="#E2C27A" />
          <stop offset="100%" stopColor="#B88E35" />
        </radialGradient>
      </defs>
      {outer.map(([x, y], i) => <circle key={'o' + i} cx={x} cy={y} r={6} fill="url(#bulb)" className={i % 2 ? 'bulb-b' : 'bulb-a'} />)}
      {inner.map(([x, y], i) => <circle key={'i' + i} cx={x} cy={y} r={6} fill="url(#bulb)" className={i % 2 ? 'bulb-a' : 'bulb-b'} />)}
    </svg>
  );
}

export default function Tv() {
  const { data: b } = usePoll(() => api<Board>('/api/board'), 4000);
  const [qr, setQr] = useState('');
  const scale = useScale();
  useEffect(() => {
    QRCode.toDataURL(window.location.origin + '/', { margin: 1, width: 360, color: { dark: '#14110F', light: '#F5EEDC' } }).then(setQr);
  }, []);

  const top = b?.leaderboard.slice(0, 10) ?? [];
  const [first, second] = (b?.event.couple_names ?? 'Christie & Jonathan').split(/\s*&\s*/);
  const latest = b?.recent[0];
  const ticker = b?.recent ?? [];
  const winners = new Map((b?.payout.winners ?? []).map((w) => [w.guest_id, w.amount_cents]));

  return (
    <div className="fixed inset-0 bg-ink overflow-hidden">
      <div style={{ width: W, height: H, left: '50%', top: '50%', transform: `translate(-50%, -50%) scale(${scale})` }} className="absolute">
        {/* marquee frame */}
        <Bulbs />
        <div className="absolute inset-[52px] deco rounded-xl bg-ink-2 flex flex-col px-14 pt-6 pb-6 overflow-hidden">
          <header className="flex items-end justify-between">
            <div>
              <div className="text-gold tracking-[.5em] uppercase text-xl">The Odds Board</div>
              <h1 className="font-display font-black text-6xl leading-tight">
                {first} <span className="italic text-gold">&amp;</span> {second}
              </h1>
            </div>
            <div className="text-right">
              <div className="text-muted uppercase tracking-[.3em] text-lg">The Pot</div>
              <div className="font-display font-black text-gold text-7xl leading-none">{money(b?.pot_cents ?? 0)}</div>
              <div className="text-muted text-xl mt-1">{b ? `${b.paid_guests} paid · ${modeLabel(b.event.payout_mode)}` : ''}</div>
            </div>
          </header>
          <div className="rule my-3 text-2xl">♠ ♥ ♦ ♣</div>

          <div className="flex-1 flex gap-12 min-h-0 overflow-hidden">
            {/* leaderboard */}
            <div className="flex-1 relative" style={{ height: ROW * 10 }}>
              {top.length === 0 && <p className="font-display italic text-4xl text-muted text-center mt-40">Scan the code to place your bets.</p>}
              {top.map((r, i) => (
                <div key={r.guest_id}
                  className="absolute inset-x-0 flex items-center gap-6 px-6 rounded-lg border border-gold/20 transition-all duration-700 ease-out"
                  style={{ top: i * ROW, height: ROW - 10, background: i === 0 ? 'linear-gradient(90deg,#5B1A22,#2A231F)' : '#1E1916' }}>
                  <span className={`font-display font-black text-4xl w-28 ${i < 3 ? 'text-gold' : 'text-muted'}`}>{r.rank_label}</span>
                  <span className="flex-1 text-4xl font-semibold truncate">{r.name}</span>
                  {winners.get(r.guest_id) ? <span className="text-gold text-3xl font-bold">{money(winners.get(r.guest_id)!)}</span> : null}
                  <span className="text-muted text-2xl w-24 text-right">{r.correct}✓</span>
                  <span className="font-display font-black text-5xl w-40 text-right">{r.points}</span>
                </div>
              ))}
            </div>

            {/* side column */}
            <aside className="w-[460px] flex flex-col gap-6">
              <div className="rounded-xl bg-oxblood/60 border border-gold/50 p-6 min-h-[300px]">
                <div className="text-gold uppercase tracking-[.3em] text-lg">Just resolved</div>
                {latest ? (
                  <div key={latest.id} className="pop">
                    <p className="text-3xl mt-3 leading-snug">{latest.prompt}</p>
                    <div className="flex items-center gap-4 mt-5">
                      <Chip value={latest.correct_points ?? ''} size={86} />
                      <div>
                        <div className="font-display font-black text-5xl text-gold">{latest.correct_label}</div>
                        {latest.correct_share != null && <div className="text-xl text-muted">{pct(latest.correct_share)} called it</div>}
                      </div>
                    </div>
                  </div>
                ) : <p className="text-2xl text-muted mt-4 italic font-display">Nothing settled yet. The night is young.</p>}
              </div>
              <div className="mt-auto flex items-center gap-6 rounded-xl bg-ink-3 p-5 border border-gold/30">
                {qr && <img src={qr} alt="Join QR code" className="w-44 h-44 rounded" />}
                <div>
                  <div className="font-display font-bold text-4xl">Join the game</div>
                  <div className="text-xl text-muted mt-2 break-all">{window.location.host}</div>
                  {b?.payout.provisional && <div className="text-gold text-lg mt-2">Tied at the top. The tiebreaker decides it.</div>}
                </div>
              </div>
            </aside>
          </div>

          {/* ticker */}
          <div className="mt-4 h-14 shrink-0 overflow-hidden border-y border-gold/40 flex items-center">
            {ticker.length > 0 ? (
              <div className="ticker whitespace-nowrap flex text-2xl">
                {[...ticker, ...ticker].map((f, i) => (
                  <span key={i} className="px-10"><span className="text-gold">◆</span> {f.prompt} <b className="text-gold">{f.correct_label}</b> pays {f.correct_points}</span>
                ))}
              </div>
            ) : <span className="text-2xl text-muted px-6">Place your bets. Long shots pay big. The house always cries.</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
