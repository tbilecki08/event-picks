import { useCallback, useEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------- API
const TOKEN_KEY = 'pb_token';
export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
export const setToken = (t: string) => { try { localStorage.setItem(TOKEN_KEY, t); } catch {} };
export const clearToken = () => { try { localStorage.removeItem(TOKEN_KEY); } catch {} };

export class ApiError extends Error {
  constructor(public status: number, public code: string, public hint?: string, public data?: any) { super(code); }
}

export async function api<T = any>(path: string, opts: { method?: string; json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const t = getToken();
  if (t) headers['x-guest-token'] = t;
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, {
    method: opts.method ?? (opts.json !== undefined ? 'POST' : 'GET'),
    headers,
    credentials: 'same-origin',
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
  });
  let data: any = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `http_${res.status}`, data?.hint, data);
  return data as T;
}

/** Poll while the tab is visible; pauses completely when the phone screen is off. */
export function usePoll<T>(fn: () => Promise<T>, ms: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const tickRef = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inflight = false;
    const tick = async () => {
      clearTimeout(timer);
      if (stopped) return;
      if (document.hidden) return; // resumes on visibilitychange
      if (!inflight) {
        inflight = true;
        try { setData(await fnRef.current()); setError(null); } catch (e) { setError(e); }
        inflight = false;
      }
      if (!stopped) timer = setTimeout(tick, ms);
    };
    tickRef.current = tick;
    const onVis = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);

  const refresh = useCallback(() => tickRef.current(), []);
  return { data, error, refresh, setData };
}

// ---------------------------------------------------------------- formatting
export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0 });

export function fmtTime(iso: string | null | undefined, tz: string, withDay = false) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', {
    timeZone: tz, hour: 'numeric', minute: '2-digit',
    ...(withDay ? { weekday: 'short', month: 'short', day: 'numeric' } : {}),
  });
}

/** Offset (ms) of a time zone at a given instant. */
function tzOffset(date: Date, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** "2026-12-03T16:30" wall time in `tz` -> ISO UTC string. */
export function localInputToIso(local: string, tz: string): string | null {
  if (!local) return null;
  const [d, t] = local.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [h, min] = (t ?? '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, day, h, min);
  let ts = guess - tzOffset(new Date(guess), tz);
  ts = guess - tzOffset(new Date(ts), tz); // settle DST edges
  return new Date(ts).toISOString();
}

/** ISO UTC -> "YYYY-MM-DDTHH:mm" in `tz`, for <input type="datetime-local">. */
export function isoToLocalInput(iso: string | null | undefined, tz: string) {
  if (!iso) return '';
  const d = new Date(iso);
  const local = new Date(d.getTime() + tzOffset(d, tz));
  return local.toISOString().slice(0, 16);
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function plural(n: number, one: string, many = one + 's') { return `${n} ${n === 1 ? one : many}`; }
