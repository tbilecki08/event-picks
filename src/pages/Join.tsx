import { ReportProblem } from '../ReportProblem';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken, ApiError, money, fmtTime } from '../lib';
import { Btn, Chip, prizeLabel, type PublicEvent } from '../ui';

function PinInput({ value, onChange, id, autoFocus }: { value: string; onChange: (v: string) => void; id: string; autoFocus?: boolean }) {
  return (
    <input
      id={id}
      value={value}
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
      inputMode="numeric"
      autoComplete="off"
      pattern="[0-9]*"
      placeholder="••••"
      className="w-full min-h-14 rounded-md bg-ivory text-ink px-4 text-2xl tracking-[.6em] text-center font-bold placeholder:text-ink/30 outline-none focus:ring-2 ring-gold"
    />
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default function Join() {
  const nav = useNavigate();
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [pot, setPot] = useState(0);
  const [me, setMe] = useState<{ name: string } | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [pin, setPin] = useState('');
  const [forFun, setForFun] = useState(false);
  const [exists, setExists] = useState<{ name: string; has_pin: boolean } | null>(null);
  const [resumePin, setResumePin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/api/event').then((d) => { setEvent(d.event); setPot(d.pot_cents); }).catch(() => {});
    api('/api/me').then((d) => setMe(d.guest)).catch(() => {});
  }, []);

  async function submit(resume = false) {
    setErr('');
    if (!resume && pin.length !== 4) { setErr('Pick a 4-digit PIN so you can sign back in on another phone.'); return; }
    if (resume && resumePin.length !== 4) { setErr(exists?.has_pin ? 'Enter your 4-digit PIN.' : 'Choose a 4-digit PIN.'); return; }
    setBusy(true);
    try {
      const who = { first_name: firstName, last_name: lastName };
      const d = await api('/api/join', { json: resume ? { ...who, resume: true, pin: resumePin } : { ...who, pin, for_fun: forFun } });
      if (d.exists) { setExists({ name: d.name, has_pin: d.has_pin }); setResumePin(''); return; }
      setToken(d.token);
      nav('/play');
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setErr(code === 'need_first_and_last_name' || code === 'invalid_name' ? 'Enter your first and last name (up to 30 letters each).'
        : code === 'wrong_pin' ? 'That PIN doesn’t match. Try again.'
        : code === 'too_many_pin_tries' ? 'Too many wrong PINs. Ask the couple’s helper to reset it, or wait 15 minutes.'
        : code === 'pin_required' ? 'Enter a 4-digit PIN.'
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
        <p className="font-display text-2xl font-bold">Make your picks.</p>
        <p className="text-sm text-muted mt-2">
          Call the cake smash, the happy tears and the toasts. Long shots pay big, and love is a sure thing.
        </p>
        <div className="flex justify-center gap-3 mt-5">
          <Chip value="20" /><Chip value="50" size={48} /><Chip value="100" />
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
          <form className="rounded-md bg-ink-3 p-5 text-center space-y-3 pop" onSubmit={(e) => { e.preventDefault(); submit(true); }}>
            <p className="font-display text-xl">Is this you?</p>
            <p className="text-sm text-muted">
              Someone already joined as <b className="text-ivory">{firstName.trim()} {lastName.trim()}</b>.{' '}
              {exists.has_pin ? 'Enter your PIN to sign back in.' : 'Choose a 4-digit PIN to sign back in.'}
            </p>
            <label className="sr-only" htmlFor="rpin">PIN</label>
            <PinInput id="rpin" value={resumePin} onChange={setResumePin} autoFocus />
            <Btn type="submit" className="w-full" disabled={busy || resumePin.length !== 4}>Continue as {firstName.trim()} {lastName.trim()}</Btn>
            <Btn variant="ghost" className="w-full" onClick={() => { setExists(null); setErr(''); }}>
              No, I'm a different {firstName.trim()}
            </Btn>
            <p className="text-xs text-muted">Tip: add a middle initial to your first name, like "{firstName.trim()} J."</p>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-3">
            {me && <p className="text-sm text-muted">Or join as someone new</p>}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-sm text-muted mb-1" htmlFor="first">First name</label>
                <input id="first" value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={30}
                  autoComplete="given-name" autoCapitalize="words" placeholder="Jane"
                  className="w-full min-h-14 rounded-md bg-ivory text-ink px-4 text-lg placeholder:text-ink/40 outline-none focus:ring-2 ring-gold" />
              </div>
              <div>
                <label className="block text-sm text-muted mb-1" htmlFor="last">Last name</label>
                <input id="last" value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={30}
                  autoComplete="family-name" autoCapitalize="words" placeholder="Doe"
                  className="w-full min-h-14 rounded-md bg-ivory text-ink px-4 text-lg placeholder:text-ink/40 outline-none focus:ring-2 ring-gold" />
              </div>
            </div>
            <p className="text-xs text-muted -mt-1">
              Everyone else sees {firstName.trim() && lastName.trim()
                ? <b className="text-ivory">“{cap(firstName.trim())} {lastName.trim().charAt(0).toUpperCase()}”</b>
                : 'your first name and last initial'}
              {' '}(or your full name if another guest shares it).
            </p>
            <label className="block text-sm text-muted" htmlFor="pin">Pick a 4-digit PIN <span className="text-xs">(to sign back in on another phone)</span></label>
            <PinInput id="pin" value={pin} onChange={setPin} />
            {event && !event.fun_only && event.allow_fun_play && (
              <fieldset className="space-y-2">
                <legend className="block text-sm text-muted mb-1">How do you want to play?</legend>
                {([[false, `Buy in · ${money(event.buy_in_cents)}`, 'Play to win the pot.'],
                   [true, 'Just for fun · free', 'Play along and see your score. You can’t win any money.']] as const).map(([v, title, sub]) => (
                  <label key={String(v)} className={`flex gap-3 items-start rounded-md border-2 p-3 cursor-pointer ${forFun === v ? 'border-gold bg-oxblood/40' : 'border-ivory/15'}`}>
                    <input type="radio" name="mode" className="mt-1 w-5 h-5 accent-gold" checked={forFun === v} onChange={() => setForFun(v)} />
                    <span><b className="block">{title}</b><span className="text-sm text-muted">{sub}</span></span>
                  </label>
                ))}
                <p className="text-xs text-muted">Only guests who buy in (and are confirmed paid) can win money. You can switch later.</p>
              </fieldset>
            )}
            <Btn type="submit" className="w-full text-lg" disabled={busy || !firstName.trim() || !lastName.trim() || pin.length !== 4}>
              {busy ? 'Pulling up a chair…' : 'Take a seat'}
            </Btn>
          </form>
        )}
        {err && <p className="text-center text-sm text-red-300">{err}</p>}

        <Link to="/how" className="block text-center text-gold underline underline-offset-4">See how it works</Link>
        <ReportProblem />
        {event && (
          <p className="text-center text-xs text-muted leading-relaxed">
            {event.fun_only ? <>Free to play · Playing for {prizeLabel(event).toLowerCase() === 'bragging rights' ? 'bragging rights' : prizeLabel(event)}</> : <>Buy-in {money(event.buy_in_cents)} · Pot so far {money(pot)}</>}
            {event.lock_at && <><br />Picks lock {fmtTime(event.lock_at, event.timezone, true)}</>}
          </p>
        )}
      </div>
    </main>
  );
}
