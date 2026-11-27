import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken, ApiError, money, fmtTime } from '../lib';
import { Btn, Chip, type PublicEvent } from '../ui';

export default function Join() {
  const nav = useNavigate();
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [pot, setPot] = useState(0);
  const [me, setMe] = useState<{ name: string } | null>(null);
  const [name, setName] = useState('');
  const [exists, setExists] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/api/event').then((d) => { setEvent(d.event); setPot(d.pot_cents); }).catch(() => {});
    api('/api/me').then((d) => setMe(d.guest)).catch(() => {});
  }, []);

  async function submit(resume = false) {
    setErr('');
    setBusy(true);
    try {
      const d = await api('/api/join', { json: { name: resume ? exists : name, resume } });
      if (d.exists) { setExists(d.name); return; }
      setToken(d.token);
      nav('/play');
    } catch (e) {
      setErr(e instanceof ApiError && e.code === 'invalid_name' ? 'Names need 1–40 characters.'
        : e instanceof ApiError && e.status === 429 ? 'Too many tries. Give it a minute.'
        : 'No signal at the table. Try again.');
    } finally { setBusy(false); }
  }

  const [first, second] = (event?.couple_names ?? 'Christie & Jonathan').split(/\s*&\s*/);

  return (
    <main className="min-h-dvh flex flex-col items-center px-5 pt-10 pb-12 max-w-md mx-auto">
      <div className="deco w-full rounded-lg bg-ink-2/80 px-6 pt-8 pb-7 text-center">
        <div className="text-[11px] tracking-[.4em] uppercase text-gold">The House of</div>
        <h1 className="font-display font-black text-ivory leading-none mt-3">
          <span className="block text-5xl">{first}</span>
          <span className="block text-3xl italic text-gold my-1">&amp;</span>
          <span className="block text-5xl">{second ?? ''}</span>
        </h1>
        <div className="rule my-5 text-xs tracking-[.3em] uppercase">
          {event?.wedding_date ? new Date(event.wedding_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : 'Wedding Night'}
        </div>
        <p className="font-display text-2xl font-bold">Place your bets.</p>
        <p className="text-sm text-muted mt-2">
          Call the cake smash, the tears and the toasts. Long shots pay big. The house always cries.
        </p>
        <div className="flex justify-center gap-3 mt-5">
          <Chip value="13" /><Chip value="49" size={48} /><Chip value="100" />
        </div>
      </div>

      <div className="w-full mt-8 space-y-4">
        {me && !exists && (
          <div className="rounded-md bg-ink-3 p-4 text-center space-y-3">
            <p>Welcome back, <b className="text-gold">{me.name}</b>.</p>
            <Btn className="w-full" onClick={() => nav('/play')}>Back to my picks</Btn>
          </div>
        )}

        {exists ? (
          <div className="rounded-md bg-ink-3 p-5 text-center space-y-3 pop">
            <p className="font-display text-xl">Is this you?</p>
            <p className="text-sm text-muted">Someone already joined as <b className="text-ivory">{exists}</b>.</p>
            <Btn className="w-full" disabled={busy} onClick={() => submit(true)}>Continue as {exists}</Btn>
            <Btn variant="ghost" className="w-full" onClick={() => { setExists(null); setName(name + ' '); }}>
              No, I'm a different {exists.split(' ')[0]}
            </Btn>
            <p className="text-xs text-muted">Tip: add a last initial, like "{exists.split(' ')[0]} R."</p>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
            <label className="block text-sm text-muted" htmlFor="name">{me ? 'Or join as someone new' : 'Your name'}</label>
            <input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              autoComplete="name"
              placeholder="First name + last initial"
              className="w-full min-h-14 rounded-md bg-ivory text-ink px-4 text-lg placeholder:text-ink/40 outline-none focus:ring-2 ring-gold"
            />
            <Btn type="submit" className="w-full text-lg" disabled={busy || !name.trim()}>
              {busy ? 'Pulling up a chair…' : 'Take a seat'}
            </Btn>
          </form>
        )}
        {err && <p className="text-center text-sm text-red-300">{err}</p>}

        {event && (
          <p className="text-center text-xs text-muted leading-relaxed">
            Buy-in {money(event.buy_in_cents)} · Pot so far {money(pot)}
            {event.lock_at && <><br />Picks lock {fmtTime(event.lock_at, event.timezone, true)}</>}
          </p>
        )}
      </div>
    </main>
  );
}
