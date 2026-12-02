// Pure scoring helpers: ranking with the tiebreaker, and payouts.
// Kept free of I/O so they can be unit tested.

export interface BoardRow {
  guest_id: string;
  name: string;
  paid: boolean;
  joined_at: string | Date;
  points: number;
  correct: number;
  tb_value: number | null;
  tb_at: string | Date | null;
  for_fun?: boolean; // chose to play free, just for fun: never wins money
}

export interface RankedRow extends BoardRow {
  rank: number;
  tied: boolean;
  rank_label: string; // "1", "T-2"
  eligible: boolean;
}

const t = (d: string | Date | null) => (d == null ? Infinity : new Date(d).getTime());

/** Tiebreaker key: [group, distance, submittedAt]. Lower is better. */
function tbKey(r: BoardRow, actual: number): [number, number, number] {
  if (r.tb_value == null) return [2, 0, Infinity];
  const v = Number(r.tb_value);
  if (v <= actual) return [0, actual - v, t(r.tb_at)];
  return [1, v - actual, t(r.tb_at)];
}

export function compareRows(a: BoardRow, b: BoardRow, actual: number | null): number {
  if (b.points !== a.points) return b.points - a.points;
  if (actual == null) return 0;
  const ka = tbKey(a, actual);
  const kb = tbKey(b, actual);
  for (let i = 0; i < 3; i++) {
    if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  }
  return 0;
}

export function isEligible(r: BoardRow, prizePaidOnly: boolean, lockAt: string | Date | null) {
  if (r.for_fun) return false;
  if (!prizePaidOnly) return true;
  if (!r.paid) return false;
  if (lockAt == null) return true;
  return t(r.joined_at) <= t(lockAt);
}

export function rankRows(
  rows: BoardRow[],
  actual: number | null,
  prizePaidOnly: boolean,
  lockAt: string | Date | null,
): RankedRow[] {
  const sorted = [...rows].sort(
    (a, b) => compareRows(a, b, actual) || a.name.localeCompare(b.name),
  );
  const out: RankedRow[] = [];
  sorted.forEach((r, i) => {
    const prev = out[i - 1];
    const sameAsPrev = prev && compareRows(prev, r, actual) === 0;
    out.push({
      ...r,
      points: Number(r.points),
      correct: Number(r.correct),
      tb_value: r.tb_value == null ? null : Number(r.tb_value),
      rank: sameAsPrev ? prev.rank : i + 1,
      tied: false,
      rank_label: '',
      eligible: isEligible(r, prizePaidOnly, lockAt),
    });
  });
  const counts = new Map<number, number>();
  out.forEach((r) => counts.set(r.rank, (counts.get(r.rank) ?? 0) + 1));
  out.forEach((r) => {
    r.tied = (counts.get(r.rank) ?? 0) > 1;
    r.rank_label = r.tied ? `T-${r.rank}` : String(r.rank);
  });
  return out;
}

export type PayoutMode = 'winner_takes_all' | 'split_ties' | 'top3';

export interface Payout {
  mode: PayoutMode;
  pot_cents: number;
  couple_cents: number; // set aside for the newlyweds
  prize_cents: number;  // what the winner(s) split
  provisional: boolean; // true while a tie for a paid slot depends on the tiebreaker
  winners: { guest_id: string; name: string; place: number; amount_cents: number }[];
}

/** Split cents into parts by weights, handing leftover cents to the earliest parts. */
export function splitCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length, left--) parts[i]++;
  return parts;
}

export function computePayout(
  ranked: RankedRow[],
  opts: { mode: PayoutMode; buyInCents: number; split: number[]; tiebreakerKnown: boolean; couplePct?: number },
): Payout {
  const total = ranked.filter((r) => r.paid).length * opts.buyInCents;
  const pct = Math.min(100, Math.max(0, opts.couplePct ?? 0));
  const couple = Math.round((total * pct) / 100);
  const pot = total - couple; // the prize pool
  const el = ranked.filter((r) => r.eligible);
  const base: Payout = { mode: opts.mode, pot_cents: total, couple_cents: couple, prize_cents: pot, provisional: false, winners: [] };
  if (el.length === 0) return base;

  if (opts.mode === 'split_ties') {
    const top = el.filter((r) => r.points === el[0].points);
    const amounts = splitCents(pot, top.map(() => 1));
    base.winners = top.map((r, i) => ({ guest_id: r.guest_id, name: r.name, place: 1, amount_cents: amounts[i] }));
    return base;
  }

  const pcts = opts.mode === 'top3' ? opts.split.slice(0, 3) : [100];
  const slots = el.slice(0, pcts.length);
  const amounts = splitCents(pot, pcts.slice(0, slots.length));
  base.winners = slots.map((r, i) => ({
    guest_id: r.guest_id,
    name: r.name,
    place: i + 1,
    amount_cents: amounts[i],
  }));
  // Provisional if any paid slot is decided only by a points tie the tiebreaker hasn't settled.
  if (!opts.tiebreakerKnown) {
    const lastPaid = slots[slots.length - 1];
    const tieInside = slots.some((r, i) => i > 0 && r.points === slots[i - 1].points);
    const tieAcross = el[slots.length] && el[slots.length].points === lastPaid.points;
    base.provisional = Boolean(tieInside || tieAcross);
  }
  return base;
}

export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const n = raw.replace(/\s+/g, ' ').trim();
  if (n.length < 1 || n.length > 40) return null;
  return n;
}

/** "  mary   ann " -> "Mary ann"-style cleanup: trims, collapses spaces, capitalises the first letter. */
function cleanPart(raw: unknown, max: number) {
  if (typeof raw !== 'string') return null;
  const n = raw.replace(/\s+/g, ' ').trim();
  if (n.length < 1 || n.length > max) return null;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/**
 * First + last name from the join form. Older clients send one `name`: the last word becomes the last name.
 * Returns null if either part is missing.
 */
export function splitFullName(b: { first_name?: unknown; last_name?: unknown; name?: unknown }) {
  if (b.first_name !== undefined || b.last_name !== undefined) {
    const first = cleanPart(b.first_name, 30);
    const last = cleanPart(b.last_name, 30);
    return first && last ? { first, last } : null;
  }
  const n = normalizeName(b.name);
  if (!n) return null;
  const i = n.lastIndexOf(' ');
  if (i < 1) return { first: n, last: '' }; // older single-name sign-ups: kept exactly as typed
  return { first: cleanPart(n.slice(0, i), 30)!, last: cleanPart(n.slice(i + 1), 30)! };
}

/** Public name: first name + last initial ("Tyler B"). */
export const shortName = (first: string, last: string) => (last ? `${first} ${last.charAt(0).toUpperCase()}` : first);
export const fullNameOf = (p: { first: string; last: string }) => (p.last ? `${p.first} ${p.last}` : p.first);

export function nameKey(name: string) {
  return name.toLowerCase();
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = v == null ? '' : String(v);
          const safe = typeof v === 'string' && /^[=+\-@]/.test(s) ? `'${s}` : s; // avoid spreadsheet formula injection
          return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
        })
        .join(','),
    )
    .join('\n');
}
