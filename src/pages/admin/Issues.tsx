import { useState } from 'react';
import { api, cx, fmtTime, usePoll } from '../../lib';
import { ConfirmBtn } from './Queue';
import { useAdmin } from './Admin';

interface Issue {
  id: string; name: string; message: string; page: string; device: string; status: 'open' | 'resolved';
  created_at: string; resolved_at: string | null; signed_in: boolean; paid: boolean | null;
}

const PAGE: Record<string, string> = { '/': 'Sign-in page', '/play': 'My Picks', '/live': 'Live Board', '/how': 'How It Works' };
const deviceLabel = (ua: string) =>
  /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Unknown device';
const browserLabel = (ua: string) =>
  /Brave/.test(ua) ? 'Brave' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';

export default function Issues() {
  const { event } = useAdmin();
  const { data, refresh } = usePoll(() => api<{ issues: Issue[]; open: number }>('/api/admin/issues'), 15000);
  const [showDone, setShowDone] = useState(false);
  if (!data) return <p className="p-4 text-muted">Loading…</p>;
  const open = data.issues.filter((i) => i.status === 'open');
  const done = data.issues.filter((i) => i.status === 'resolved');

  async function set(i: Issue, status: 'open' | 'resolved') {
    await api(`/api/admin/issues/${i.id}`, { method: 'PUT', json: { status } });
    refresh();
  }
  async function remove(i: Issue) {
    await api(`/api/admin/issues/${i.id}`, { method: 'DELETE' });
    refresh();
  }

  const card = (i: Issue) => (
    <li key={i.id} className={cx('rounded-md border p-3 space-y-1.5', i.status === 'open' ? 'border-gold/60 bg-oxblood/30' : 'border-ivory/10 bg-ink-2 opacity-70')}>
      <div className="flex items-baseline gap-2">
        <div className="font-semibold flex-1">{i.name || 'No name given'}{!i.signed_in && <span className="text-xs text-muted font-normal"> (not signed in)</span>}</div>
        <div className="text-xs text-muted whitespace-nowrap">{fmtTime(i.created_at, event.timezone, true)}</div>
      </div>
      <p className="text-sm whitespace-pre-wrap break-words">{i.message}</p>
      <div className="text-[11px] text-muted">
        {PAGE[i.page] ?? i.page} · {deviceLabel(i.device)}{browserLabel(i.device) && ` · ${browserLabel(i.device)}`}
        {i.signed_in && i.paid != null && ` · ${i.paid ? 'paid' : 'not paid yet'}`}
      </div>
      <div className="flex gap-2 pt-1">
        {i.status === 'open' ? (
          <button onClick={() => set(i, 'resolved')} className="min-h-10 px-3 rounded-md bg-gold text-ink font-bold text-sm">✓ Mark resolved</button>
        ) : (
          <button onClick={() => set(i, 'open')} className="min-h-10 px-3 rounded-md border border-ivory/30 text-sm">Reopen</button>
        )}
        <ConfirmBtn variant="dark" className="min-h-10 text-sm" onConfirm={() => remove(i)} confirmText="Delete?">Delete</ConfirmBtn>
      </div>
    </li>
  );

  return (
    <div className="p-3 space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold text-gold">Problem reports</h1>
        <p className="text-xs text-muted">From the “Report a problem” link on guests’ pages. Updates every 15 seconds.</p>
      </div>
      {open.length === 0 ? (
        <p className="rounded-md border border-ivory/10 p-4 text-center text-muted">No open reports. 🎉</p>
      ) : (
        <ul className="space-y-2">{open.map(card)}</ul>
      )}
      {done.length > 0 && (
        <div className="space-y-2">
          <button onClick={() => setShowDone(!showDone)} className="text-sm text-muted underline min-h-10">
            {showDone ? 'Hide' : 'Show'} resolved ({done.length})
          </button>
          {showDone && <ul className="space-y-2">{done.map(card)}</ul>}
        </div>
      )}
    </div>
  );
}
