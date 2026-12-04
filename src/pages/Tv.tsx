import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api, usePoll, money, pct } from '../lib';
import { Chip, Rank, modeLabel, prizeLabel, scoringStarted, type Board, type FeedItem } from '../ui';
import { useNewResult } from './Live';
import { applyTheme } from '../themes';

const W = 1920, H = 1080, ROW = 64;

function useScale() {
  const calc = () => Math.min(window.innerWidth / W, window.innerHeight / H);
  const [s, setS] = useState(calc);
  useEffect(() => { const on = () => setS(calc()); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return s;
}

/** One row of marquee bulbs around the frame, evenly spaced; neighbors blink alternately. */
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
  const bulbs = ring(17, 30);
  return (
    <svg className="absolute inset-0 pointer-events-none" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <defs>
        <radialGradient id="bulb">
          <stop offset="0%" style={{ stopColor: 'var(--color-ivory)' }} />
          <stop offset="55%" style={{ stopColor: 'var(--color-gold-2)' }} />
          <stop offset="100%" style={{ stopColor: 'var(--color-gold)' }} />
        </radialGradient>
      </defs>
      {bulbs.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={7} fill="url(#bulb)" className={i % 2 ? 'bulb-b' : 'bulb-a'} />)}
    </svg>
  );
}

export default function Tv() {
  const { data: b } = usePoll(() => api<Board>('/api/board'), 4000);
  const [qr, setQr] = useState('');
  const scale = useScale();
  useEffect(() => {
    QRCode.toDataURL(window.location.origin + '/', { margin: 1, width: 540, errorCorrectionLevel: 'M', color: { dark: '#14110F', light: '#F5EEDC' } }).then(setQr);
  }, []);

  useEffect(() => { if (b) applyTheme(b.event.theme); }, [b?.event.theme]);
  const top = b?.leaderboard.filter((r) => !r.hidden).slice(0, 10) ?? [];
  const started = b ? scoringStarted(b) : false;
  const celebrate = useNewResult(b, 8000);
  const reveal = useReveal(Boolean(b?.reveal));
  const [first, second] = (b?.event.couple_names ?? 'Christie & Jonathan').split(/\s*&\s*/);
  const latest = b?.recent[0];
  const ticker = b?.recent ?? [];
  const winners = new Map(started || b?.reveal ? (b?.payout.winners ?? []).map((w) => [w.guest_id, w.amount_cents]) : []);

  return (
    <div className="fixed inset-0 bg-ink overflow-hidden">
      <div style={{ width: W, height: H, left: '50%', top: '50%', transform: `translate(-50%, -50%) scale(${scale})` }} className="absolute">
        {/* marquee frame */}
        <Bulbs />
        <div className="absolute inset-[34px] deco rounded-xl bg-ink-2 flex flex-col px-14 pt-6 pb-6 overflow-hidden">
          <header className="flex items-end justify-between">
            <div>
              <div className="text-gold tracking-[.5em] uppercase text-xl">The Leaderboard</div>
              <h1 className="font-display font-black text-6xl leading-tight">
                {first} <span className="italic text-gold">&amp;</span> {second}
              </h1>
            </div>
            <div className="text-right">
              {b?.event.fun_only ? (
                <>
                  <div className="text-muted uppercase tracking-[.3em] text-lg">Playing for</div>
                  <div className="font-display font-black text-gold text-6xl leading-tight max-w-[700px] truncate">{prizeLabel(b.event)}</div>
                  <div className="text-muted text-xl mt-1">{b.guests} playing · free to play</div>
                </>
              ) : (
                <>
                  <div className="text-muted uppercase tracking-[.3em] text-lg">The Pot</div>
                  <div className="font-display font-black text-gold text-7xl leading-none">{money(b?.pot_cents ?? 0)}</div>
                  <div className="text-muted text-xl mt-1">{b ? `${b.paid_guests} paid · ${modeLabel(b.event.payout_mode)}` : ''}</div>
                </>
              )}
              {b && b.fund.total_cents > 0 && <div className="text-gold text-xl">💍 {money(b.fund.total_cents)} honeymoon fund</div>}
            </div>
          </header>
          <div className="rule my-3 text-2xl">♠ ♥ ♦ ♣</div>

          <div className="flex-1 flex gap-12 min-h-0 overflow-hidden">
            {/* leaderboard */}
            <div className="flex-1 relative" style={{ height: ROW * 10 }}>
              {top.length === 0 && <p className="font-display italic text-4xl text-muted text-center mt-40">Scan the code to make your picks.</p>}
              {top.length > 0 && !started && (
                <p className="absolute left-0 right-0 text-center text-2xl text-muted italic font-display" style={{ top: top.length * ROW + 6 }}>Rankings start after the first result is in.</p>
              )}
              {top.map((r, i) => (
                <div key={r.guest_id}
                  className="absolute inset-x-0 flex items-center gap-6 px-6 rounded-lg border border-gold/20 transition-all duration-700 ease-out"
                  style={{ top: i * ROW, height: ROW - 10, background: i === 0 ? 'linear-gradient(90deg, var(--color-oxblood), var(--color-ink-3))' : 'var(--color-ink-2)' }}>
                  <span className={`font-display font-black text-4xl w-36 shrink-0 ${i < 3 ? 'text-gold' : 'text-muted'}`}>
                    {started ? <Rank rank={r.rank} tied={r.tied} tagClass="text-sm" /> : <span className="text-muted/50">·</span>}
                  </span>
                  <span className="flex-1 text-4xl font-semibold truncate">{r.name}{r.for_fun && <span className="text-2xl text-muted font-normal"> 🎈</span>}</span>
                  {winners.get(r.guest_id) ? <span className="text-gold text-3xl font-bold">{money(winners.get(r.guest_id)!)}</span> : null}
                  <span className="text-muted text-2xl w-24 text-right">{r.correct}✓</span>
                  <span className="font-display font-black text-5xl w-40 text-right">{r.points}</span>
                </div>
              ))}
            </div>

            {/* side column */}
            <aside className="w-[460px] flex flex-col gap-4">
              <div className="rounded-xl bg-oxblood/60 border border-gold/50 px-6 pt-6 pb-7 shrink-0">
                <div className="text-gold uppercase tracking-[.3em] text-lg">Just resolved</div>
                {latest ? (
                  <div key={latest.id} className="pop">
                    <p className="text-3xl mt-3 leading-snug line-clamp-2">{latest.prompt}</p>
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
              <div className="mt-auto flex flex-col items-center rounded-xl bg-ink-3 px-5 pt-5 pb-4 border border-gold/30 text-center">
                {qr && (
                  <div className="bg-ivory rounded-lg p-3">
                    <img src={qr} alt="Join QR code" className="w-[256px] h-[256px] block" />
                  </div>
                )}
                <div className="font-display font-bold text-[34px] leading-tight mt-3">Scan to join the game</div>
                <HostName />
                {b?.payout.provisional && started && <div className="text-gold text-lg mt-1">Tied at the top. The tiebreaker decides it.</div>}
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
            ) : <span className="text-2xl text-muted px-6">Make your picks. Long shots pay big, and love is a sure thing.</span>}
          </div>
        </div>
        {celebrate && !reveal && <Celebration key={celebrate.id + (celebrate.resolved_at ?? '')} f={celebrate} />}
        {reveal && b && <Reveal phase={reveal} b={b} />}
      </div>
    </div>
  );
}

/** The site address on one line, shrunk to fit rather than wrapped. */
function HostName() {
  return <div className="font-sans font-semibold text-gold text-[22px] tracking-tight whitespace-nowrap">{window.location.hostname}</div>;
}

/** 'drum' for the first 4.5s after the admin taps reveal, then 'show'. */
function useReveal(on: boolean) {
  const [phase, setPhase] = useState<null | 'drum' | 'show'>(null);
  const first = useRef(true);
  useEffect(() => {
    if (!on) { setPhase(null); first.current = false; return; }
    if (first.current) { setPhase('show'); first.current = false; return; } // page opened mid-reveal
    setPhase('drum');
    const t = setTimeout(() => setPhase('show'), 4500);
    return () => clearTimeout(t);
  }, [on]);
  return phase;
}

function Confetti({ n = 90 }: { n?: number }) {
  const bits = useMemo(() => Array.from({ length: n }, (_, i) => ({
    left: Math.random() * 100, delay: Math.random() * 3, dur: 3 + Math.random() * 3,
    size: 8 + Math.random() * 10, color: ['var(--color-gold)', 'var(--color-gold-2)', 'var(--color-ivory)', 'var(--color-oxblood-2)', 'var(--color-gold-2)'][i % 5], rot: Math.random() * 360,
  })), [n]);
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {bits.map((c, i) => (
        <span key={i} className="confetti" style={{
          left: `${c.left}%`, width: c.size, height: c.size * 0.45, background: c.color,
          animationDelay: `${c.delay}s`, animationDuration: `${c.dur}s`, transform: `rotate(${c.rot}deg)`,
        }} />
      ))}
    </div>
  );
}

function Celebration({ f }: { f: FeedItem }) {
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-ink/85 backdrop-blur-sm celebrate-in">
      <Confetti n={60} />
      <div className="relative w-[1400px] deco rounded-2xl bg-oxblood px-20 py-16 text-center shadow-2xl shadow-black">
        <div className="text-gold tracking-[.6em] uppercase text-2xl">Just settled · {f.category}</div>
        <p className="text-5xl mt-8 leading-snug">{f.prompt}</p>
        <div className="font-display font-black text-gold text-[160px] leading-none mt-8 slam">{f.correct_label}</div>
        <div className="flex justify-center items-center gap-10 mt-10">
          <Chip value={f.correct_points ?? ''} size={130} />
          <div className="text-left">
            <div className="font-display text-6xl font-bold">pays {f.correct_points}</div>
            {f.correct_count != null && (
              <div className="text-3xl text-muted mt-2">
                {f.correct_count === 0 ? 'Nobody called it!' : `${f.correct_count} ${f.correct_count === 1 ? 'guest' : 'guests'} called it`}
                {f.weight > 1 && <span className="text-gold"> · {f.weight}× moment</span>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Reveal({ phase, b }: { phase: 'drum' | 'show'; b: Board }) {
  const w = b.payout.winners;
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-ink celebrate-in">
      {phase === 'drum' ? (
        <div className="text-center">
          <div className="text-gold tracking-[.6em] uppercase text-3xl">The house is paying out</div>
          <div className="font-display font-black text-[150px] leading-tight mt-6 drumroll">And the winner is…</div>
          <div className="flex justify-center gap-8 mt-10">{[0, 1, 2].map((i) => <span key={i} className="drumdot" style={{ animationDelay: `${i * 0.25}s` }} />)}</div>
        </div>
      ) : (
        <>
          <Confetti n={140} />
          <div className="relative text-center">
            <div className="text-gold tracking-[.6em] uppercase text-3xl">🏆 {b.event.fun_only ? "Tonight's champion" : "Tonight's big winner"}{w.length > 1 && b.payout.mode !== 'top3' ? 's' : ''}</div>
            {w.length === 0 && <div className="font-display text-7xl mt-10">No eligible winner</div>}
            {(b.payout.mode === 'top3' ? w.slice(0, 1) : w).map((x) => (
              <div key={x.guest_id} className="mt-6 slam">
                <div className="font-display font-black text-[170px] leading-none">{x.name}</div>
                {x.amount_cents > 0
                  ? <div className="font-display font-black text-gold text-9xl mt-6">{money(x.amount_cents)}</div>
                  : b.event.fun_only && b.event.prize_note ? <div className="font-display font-black text-gold text-7xl mt-8">wins {b.event.prize_note.replace(/^(A|An|The) /, (m) => m.toLowerCase())}</div> : null}
                <div className="text-4xl text-muted mt-4">{b.leaderboard.find((r) => r.guest_id === x.guest_id)?.points ?? ''} points</div>
              </div>
            ))}
            {b.payout.mode === 'top3' && w.length > 1 && (
              <div className="flex justify-center gap-24 mt-14 text-4xl">
                {w.slice(1).map((x) => (
                  <div key={x.guest_id}><span className="text-muted">{x.place === 2 ? '2nd' : '3rd'}</span> <b>{x.name}</b> <span className="text-gold">{money(x.amount_cents)}</span></div>
                ))}
              </div>
            )}
            {b.fund.total_cents > 0 && (
              <div className="font-display text-5xl mt-12">💍 <span className="text-gold font-black">{money(b.fund.total_cents)}</span> for the honeymoon fund</div>
            )}
            <div className="font-display italic text-4xl text-muted mt-10">Congratulations, {b.event.couple_names}!</div>
          </div>
        </>
      )}
    </div>
  );
}
