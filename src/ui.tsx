import { Link, NavLink } from 'react-router-dom';
import { useState, type ReactNode } from 'react';
import { api, cx, money } from './lib';
import { BuyInStatus, PayCard, hasPayOptions, usePayState } from './PayCard';

export interface PublicEvent {
  couple_names: string;
  wedding_date: string | null;
  timezone: string;
  buy_in_cents: number;
  payment_note: string;
  payout_mode: 'winner_takes_all' | 'split_ties' | 'top3';
  payout_split: number[];
  prize_paid_only: boolean;
  couple_cut_pct: number;
  gifts_on: boolean;
  fund_note: string;
  fun_only: boolean;
  prize_note: string;
  theme: string;
  apple_pay_phone: string;
  allow_fun_play?: boolean;
  pay_message: string;
  zelle_qr_at: string | null;
  lock_at: string | null;
  tiebreaker_question_id: string | null;
}

export interface LeaderRow {
  guest_id: string; name: string; points: number; correct: number;
  rank: number; rank_label: string; tied: boolean; eligible: boolean; hidden?: boolean; for_fun?: boolean;
}

export interface Board {
  event: PublicEvent;
  now: string;
  tiebreaker_actual: number | null;
  guests: number;
  paid_guests: number;
  pot_cents: number;
  payout: { mode: string; pot_cents: number; couple_cents: number; prize_cents: number; provisional: boolean; winners: { guest_id: string; name: string; place: number; amount_cents: number }[] };
  reveal: boolean;
  fund: { pot_share_cents: number; gifts_cents: number; gift_count: number; total_cents: number };
  leaderboard: LeaderRow[];
  feed: FeedItem[];
  recent: FeedItem[];
}

export interface FeedItem {
  id: string; category: string; prompt: string; type: string; status: string; weight: number;
  resolved_at: string | null; correct_option_id: string | null; correct_label: string | null;
  correct_points: number | null; correct_share: number | null; correct_count: number | null; numeric_actual: number | null;
}

export function Chip({ value, size = 40, className }: { value: ReactNode; size?: number; className?: string }) {
  return (
    <span className={cx('chip', className)} style={{ width: size, height: size, fontSize: size * 0.32 }}>
      {value}
    </span>
  );
}

export function Btn({
  children, onClick, variant = 'gold', className, disabled, type = 'button',
}: {
  children: ReactNode; onClick?: () => void; variant?: 'gold' | 'ghost' | 'red' | 'dark';
  className?: string; disabled?: boolean; type?: 'button' | 'submit';
}) {
  const styles = {
    gold: 'bg-gold text-ink hover:bg-gold-2',
    ghost: 'border border-gold/60 text-gold hover:bg-gold/10',
    red: 'bg-oxblood text-ivory border border-gold/40 hover:bg-oxblood-2',
    dark: 'bg-ink-3 text-ivory border border-ivory/15 hover:border-gold/60',
  }[variant];
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cx('min-h-12 px-4 rounded-md font-semibold transition disabled:opacity-40 active:scale-[.98]', styles, className)}
    >
      {children}
    </button>
  );
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="text-center">
      <h1 className="font-display text-3xl font-black text-gold tracking-wide">{children}</h1>
      {sub && <p className="mt-1 text-sm text-muted italic font-display">{sub}</p>}
    </div>
  );
}

/** What everyone is playing for, in for-fun-only mode. */
export const prizeLabel = (e: PublicEvent) => e.prize_note?.trim() || 'Bragging rights';

export function InfoBanner({ event, pot, fund, guestName }: { event: PublicEvent; pot: number; fund?: number; guestName?: string }) {
  const [showPay, setShowPay] = useState(false);
  const pay = usePayState(!!guestName && !event.fun_only);
  const [modeErr, setModeErr] = useState('');
  const memoName = pay.data?.full_name || guestName; // full name, so the payment can always be matched
  if (event.fun_only) {
    return (
      <div className="deco rounded-md bg-oxblood/40 px-4 py-3 text-sm flex items-center gap-3">
        <Chip value="🏆" size={34} />
        <div className="flex-1 leading-snug">
          <div>Playing for: <b className="text-gold">{prizeLabel(event)}</b></div>
          <div className="text-muted text-xs">Free to play. No buy-in, no money involved, just points and glory.</div>
          {fund != null && fund > 0 && <div className="text-gold text-xs mt-0.5">💍 Honeymoon fund so far: <b>{money(fund)}</b></div>}
        </div>
      </div>
    );
  }
  if (pay.data?.for_fun && !pay.data.paid) {
    // Chose to play free: show that, plus a way to buy in after all.
    return (
      <div className="deco rounded-md bg-oxblood/40 px-4 py-3 text-sm">
        <div className="flex items-center gap-3">
          <Chip value="🎈" size={34} />
          <div className="flex-1 leading-snug">
            <div className="font-bold text-gold text-base">You're playing just for fun.</div>
            <div className="text-xs text-muted">{pay.data.fun_locked
              ? 'The hosts set you up to play just for fun, so there’s no buy-in for you and nothing is wrong. Make your picks and watch the leaderboard. You just can’t win the money.'
              : "You're on the leaderboard, but you can't win money. Only guests who buy in can."}</div>
          </div>
          <div className="text-right self-start">
            <div className="text-[10px] uppercase tracking-widest text-muted">Pot</div>
            <div className="font-display text-xl font-bold text-gold">{money(pot)}</div>
          </div>
        </div>
        {!pay.data.fun_locked && <div className="flex justify-center pt-3">
          <button onClick={async () => {
              setModeErr('');
              try { pay.setData({ ...pay.data!, ...(await api('/api/me/mode', { json: { for_fun: false } })) }); }
              catch { setModeErr('Picks are locked, so it’s too late to buy in. Enjoy the game!'); }
            }}
            className="min-h-11 px-5 rounded-md border-2 border-gold/60 text-gold font-bold text-sm">
            Buy in ({money(event.buy_in_cents)}) to play for the pot
          </button>
        </div>}
        {modeErr && <p className="text-xs text-center text-muted pt-2">{modeErr}</p>}
      </div>
    );
  }
  if (pay.data?.paid) {
    // Bought in and confirmed: nothing left to do but play.
    return (
      <div className="deco rounded-md bg-oxblood/40 px-4 py-3 text-sm flex items-center gap-3">
        <Chip value="✓" size={34} />
        <div className="flex-1 leading-snug">
          <div className="font-bold text-gold text-base">You're paid. Good luck!</div>
          {fund != null && fund > 0 && <div className="text-gold text-xs mt-0.5">💍 Honeymoon fund so far: <b>{money(fund)}</b></div>}
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-widest text-muted">Pot</div>
          <div className="font-display text-xl font-bold text-gold">{money(pot)}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="deco rounded-md bg-oxblood/40 px-4 py-3 text-sm">
    <div className="flex items-center gap-3">
      <Chip value="$" size={34} />
      <div className="flex-1 leading-snug">
        <div>
          Buy-in <b className="text-gold">{money(event.buy_in_cents)}</b>
          {event.payment_note && <> · {event.payment_note}</>}
        </div>
        <div className="mt-1 rounded bg-ink/40 border border-gold/30 px-2 py-1.5 text-xs leading-snug">
          <b className="text-gold">Important:</b> put {memoName ? <>your name <b className="text-ivory whitespace-nowrap">“{memoName}”</b></> : <>your first and last name</>} in the Zelle memo so we can mark you as paid.{event.apple_pay_phone && <> Paying with Apple Cash? Your name is already in the iMessage.</>}
        </div>
        {fund != null && fund > 0 && (
          <div className="text-gold text-xs mt-0.5">💍 Honeymoon fund so far: <b>{money(fund)}</b></div>
        )}
      </div>
      <div className="text-right self-start">
        <div className="text-[10px] uppercase tracking-widest text-muted">Pot</div>
        <div className="font-display text-xl font-bold text-gold">{money(pot)}</div>
      </div>
    </div>
    {guestName ? (
      <BuyInStatus event={event} guestName={guestName} data={pay.data} setData={(d) => pay.setData(d)} />
    ) : hasPayOptions(event) && (
      <div className="flex justify-center pt-3">
        <button onClick={() => setShowPay(!showPay)} className="min-h-11 px-6 rounded-md bg-gold text-ink font-bold text-sm">
          {showPay ? 'Hide payment options' : 'Pay my buy-in'}
        </button>
      </div>
    )}
    {!guestName && showPay && <div className="pt-3"><PayCard event={event} /></div>}
    </div>
  );
}

export function GuestNav() {
  const item = ({ isActive }: { isActive: boolean }) =>
    cx('flex-1 min-h-14 grid place-items-center text-[13px] font-semibold tracking-wide uppercase text-center leading-tight px-1',
      isActive ? 'text-gold' : 'text-muted');
  return (
    <nav className="no-print fixed bottom-0 inset-x-0 z-20 bg-ink/95 backdrop-blur border-t border-gold/40 flex pb-[env(safe-area-inset-bottom)]">
      <NavLink to="/play" className={item}>♠ My Picks</NavLink>
      <NavLink to="/live" className={item}>♦ Live Board</NavLink>
      <NavLink to="/how" className={item}>♣ How It Works</NavLink>
    </nav>
  );
}

export function Loading({ label = 'Shuffling the deck…' }: { label?: string }) {
  return <div className="p-10 text-center text-muted font-display italic">{label}</div>;
}

export function NotJoined() {
  return (
    <div className="min-h-dvh grid place-items-center p-8 text-center">
      <div className="space-y-4">
      <p className="font-display text-xl">You haven't taken a seat at the table yet.</p>
      <Link to="/" className="inline-block"><Btn>Join the game</Btn></Link>
      </div>
    </div>
  );
}

/** Ranks mean nothing until at least one question has been settled. */
export const scoringStarted = (b: Board) => b.feed.some((f) => f.status === 'resolved' && f.type !== 'numeric');

/** Rank number with a small TIED tag underneath when shared. */
export function Rank({ rank, tied, className, tagClass = 'text-[9px]' }: { rank: number; tied: boolean; className?: string; tagClass?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 leading-none whitespace-nowrap', className)}>
      <span>{rank}</span>
      {tied && <span className={cx('font-sans font-bold tracking-wider uppercase px-1 py-0.5 rounded bg-gold/20 text-gold', tagClass)}>Tied</span>}
    </span>
  );
}

export const modeLabelFor = (e: PublicEvent) => (e.fun_only ? `Playing for ${prizeLabel(e).toLowerCase() === 'bragging rights' ? 'bragging rights' : prizeLabel(e)}` : modeLabel(e.payout_mode));
export const modeLabel = (m: string) =>
  m === 'split_ties' ? 'Ties for first split the pot' : m === 'top3' ? 'Top 3 get paid' : 'Winner takes all';

/** After lock: tells guests they can report what happened (on the Live Board). */
export function ReportNudge({ count, onLive, someOpen }: { count: number; onLive?: () => void; someOpen?: boolean }) {
  if (count <= 0) return null;
  const btn = 'inline-flex items-center justify-center min-h-11 px-5 rounded-md bg-gold text-ink font-bold text-sm';
  return (
    <div className="rounded-lg border-2 border-gold/70 bg-oxblood/40 p-4 text-center space-y-2">
      <p className="font-display text-lg font-bold text-gold">🔒 {someOpen ? 'Some picks are locked.' : 'Picks are locked.'} Be our eyes!</p>
      <p className="text-sm leading-snug">
        Saw one of the moments happen (or not)?<br />Tap <b>“This happened”</b> or <b>“It didn’t”</b>, or the answer you saw.
        The couple’s helpers confirm it before anything scores.
      </p>
      {onLive
        ? <button onClick={onLive} className={btn}>Report what happened ({count} waiting)</button>
        : <Link to="/live#awaiting" className={btn}>Report what happened ({count} waiting)</Link>}
    </div>
  );
}
