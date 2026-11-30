import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, ApiError, getToken } from './lib';

/** Small "Report a problem" link that opens a sheet with a short message box. */
export function ReportProblem({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const page = useLocation().pathname;
  const signedIn = Boolean(getToken());

  async function send() {
    setBusy(true); setErr('');
    try {
      await api('/api/issues', { json: { message: msg, name, page } });
      setSent(true); setMsg('');
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 429 ? 'You’ve sent a few already. Please find one of the couple’s helpers.' : 'Couldn’t send that. Check your signal and try again.');
    }
    setBusy(false);
  }
  const close = () => { setOpen(false); setSent(false); setErr(''); };

  return (
    <>
      <div className={'text-center ' + className}>
        <button onClick={() => setOpen(true)} className="text-xs text-muted underline underline-offset-4 min-h-10 px-2">
          Something not working? Report a problem
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-3" onClick={close}>
          <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg bg-ink-2 border-2 border-gold/60 p-4 space-y-3 pop mb-[env(safe-area-inset-bottom)]">
            {sent ? (
              <>
                <h2 className="font-display text-xl font-bold text-gold">Thanks, we got it.</h2>
                <p className="text-sm">The couple’s helpers will take a look.</p>
                <button onClick={close} className="w-full min-h-12 rounded-md bg-gold text-ink font-bold">Done</button>
              </>
            ) : (
              <>
                <h2 className="font-display text-xl font-bold text-gold">Report a problem</h2>
                {!signedIn && (
                  <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Your name"
                    className="w-full min-h-12 rounded-md bg-ivory text-ink px-3" />
                )}
                <textarea autoFocus value={msg} maxLength={500} onChange={(e) => setMsg(e.target.value)}
                  placeholder="What happened? e.g. my pick won't save"
                  className="w-full min-h-28 rounded-md bg-ivory text-ink px-3 py-2" />
                <div className="text-[11px] text-muted text-right -mt-2">{msg.length}/500</div>
                {err && <p className="text-sm text-red-300">{err}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={close} className="min-h-12 rounded-md border border-ivory/30">Cancel</button>
                  <button onClick={send} disabled={busy || msg.trim().length < 3}
                    className="min-h-12 rounded-md bg-gold text-ink font-bold disabled:opacity-40">{busy ? 'Sending…' : 'Send'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
