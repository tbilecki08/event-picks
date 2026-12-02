import { ReportProblem } from '../ReportProblem';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, money, fmtTime, getToken } from '../lib';
import { Chip, GuestNav, Loading, Title, type PublicEvent } from '../ui';

/** Same formula the server uses when a question locks (see supabase/001_schema.sql compute_points). */
export function pointsFor(n: number, total: number, k: number, weight = 1) {
  const p = (n + 1) / (total + k);
  return Math.round(weight * Math.min(100, Math.max(10, Math.round(10 / p))));
}

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg bg-ink-2 border border-ivory/10 p-5 space-y-3">
      <h2 className="flex items-center gap-3 font-display text-xl font-bold text-gold">
        <Chip value={n} size={34} />
        {title}
      </h2>
      <div className="space-y-3 text-[15px] leading-relaxed text-ivory/90">{children}</div>
    </section>
  );
}

export default function How() {
  const [e, setE] = useState<PublicEvent | null>(null);
  const [pot, setPot] = useState(0);
  const [guests, setGuests] = useState(0);
  const [pickers, setPickers] = useState(20);
  const joined = Boolean(getToken());
  useEffect(() => {
    api('/api/event').then((d) => { setE(d.event); setPot(d.pot_cents); setGuests(d.guests); }).catch(() => {});
  }, []);
  if (!e) return <Loading />;

  const crowd = 100;
  const pts = pointsFor(pickers, crowd, 2);
  const examplePot = pot > 0 ? pot : e.buy_in_cents * 50;
  const prize = examplePot;
  const split = e.payout_split ?? [60, 30, 10];
  const tz = e.timezone;

  return (
    <main className="max-w-md mx-auto px-4 pt-6 pb-28 space-y-5">
      <Title sub="Everything, in plain English. No experience needed.">How It Works</Title>

      <div className="deco rounded-lg bg-oxblood/50 p-5 space-y-2">
        <p className="font-display text-lg font-bold text-gold">The short version</p>
        <ol className="list-decimal pl-5 space-y-1 text-[15px]">
          <li>Guess what will happen at the wedding (Will the groom cry? Will the bouquet hit the floor?).</li>
          <li>Right guesses earn points. Guesses that fewer people made earn <b>more</b> points.</li>
          <li>Most points at the end of the night wins{e.fun_only ? (e.prize_note ? ` ${e.prize_note}` : ' bragging rights') : e.buy_in_cents > 0 ? ' the pot' : ''}. Wrong guesses never cost you anything.</li>
        </ol>
      </div>

      <Section n={1} title={e.fun_only ? 'Joining' : 'Joining and paying in'}>
        <p>Enter your first and last name and pick a 4-digit PIN. Other guests see your first name and last initial (or your full name if someone else shares it). The PIN only matters if you need to sign in again on a different phone.</p>
        {e.buy_in_cents > 0 ? (
          <>
            <p>
              Playing for the prize costs <b className="text-gold">{money(e.buy_in_cents)}</b>
              {e.payment_note ? <>, paid to <b>{e.payment_note}</b></> : null}. You pay that outside the app. <b>Put your first and last name in the Zelle memo</b>, so a helper can find you and tick you off as paid once it arrives.
            </p>
            {e.allow_fun_play && (
              <p><b>Not buying in?</b> Choose <b>“Just for fun”</b> when you sign up. It’s free, you make picks and show on the leaderboard (with a 🎈),
                but <b>you can’t win any money</b>. You can switch to buying in later, before picks lock.</p>
            )}
            {e.prize_paid_only && (
              <p>To win money you need to have bought in, be marked as paid, and have joined before picks lock.{!e.allow_fun_play && <> Anyone can still play along, and you'll show on the leaderboard either way.</>}</p>
            )}
            <p>The most you can ever spend is the buy-in. There's nothing else to pay and no way to owe money.</p>
          </>
        ) : <p>It's free to play. There's no buy-in and no money involved. {e.fun_only && <>You're playing for <b className="text-gold">{e.prize_note || 'bragging rights'}</b>.</>}</p>}
      </Section>

      <Section n={2} title="Making your picks">
        <p>Open <b>My Picks</b> and tap an answer for each question. It saves the moment you tap it. You can change your mind as often as you like until picks lock.</p>
        <p>
          {e.lock_at ? <>Picks lock <b className="text-gold">{fmtTime(e.lock_at, tz, true)}</b>, right before the ceremony.</> : <>Picks lock right before the ceremony.</>}
          {' '}A few questions about later moments, like toasts or the cake, may stay open a little longer. Each one shows its own lock time.
        </p>
        <p>You don't have to answer everything. A skipped question just scores 0.</p>
        <p>One question asks you to guess how many minutes the ceremony will last. That's the <b>tiebreaker</b> (more on that below), so please fill it in.</p>
      </Section>

      <Section n={3} title="How points work">
        <p>Each correct answer is worth between <b>10 and 100 points</b>. How many depends on how many other guests made the same guess:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li><b>Popular guess</b> (most people picked it): fewer points if you're right.</li>
          <li><b>Underdog guess</b> (few people picked it): lots of points if you're right.</li>
          <li><b>Wrong guess:</b> 0 points. You never lose points.</li>
        </ul>

        <div className="rounded-md bg-ink-3 p-4 space-y-3">
          <p className="text-sm text-muted">Try it: a Yes/No question with 100 guests.</p>
          <label className="block text-sm" htmlFor="pickers">
            If <b className="text-gold">{pickers}</b> out of 100 people picked the same answer as you…
          </label>
          <input id="pickers" type="range" min={0} max={100} value={pickers} onChange={(ev) => setPickers(Number(ev.target.value))}
            className="w-full accent-gold h-8" />
          <div className="flex items-center gap-3">
            <Chip value={pts} size={56} />
            <p className="text-sm">…and you're right, you get <b className="text-gold text-lg">{pts} points</b>.</p>
          </div>
        </div>

        <p>
          Real example: if 104 of 130 guests say "Yes, the groom will cry" and he does, each of them gets <b>13</b> points.
          The 26 who said "No" would have gotten <b>49</b> each if he hadn't.
        </p>
        <p>Some big moments count <b>2×</b>, and they're marked on the question.</p>
        <p>Nobody can see how others are picking until a question locks, so you can't copy the crowd. When it locks, the points are set and won't change.</p>
      </Section>

      <Section n={4} title="Who decides what happened">
        <p>Once picks lock, you become the couple’s eyes. When a moment happens (or doesn’t), tap <b>"This happened"</b> or <b>"It didn’t"</b>, or the answer you saw, under <b>Awaiting the result</b> on the Live Board. A gold “Report what happened” box on your pages takes you there. Those taps only alert the helpers running the game. They don't score anything.</p>
        <p>A helper confirms the real answer, and then points appear for everyone. If a helper makes a mistake, they can fix it, and everyone's points update automatically.</p>
        <p>If a moment never happens at all (say, there’s no bouquet toss), the helpers can cancel that question, and then nobody gets points for it.</p>
      </Section>

      <Section n={5} title="Winning and ties">
        <p>The person with the most points at the end of the night wins.</p>
        {!e.fun_only && e.buy_in_cents > 0 && (
          <p>Only buy-in players can win money. If someone playing just for fun (or who hasn't been marked paid) finishes on top, they get the glory, and the money goes to the highest-placed buy-in player.</p>
        )}
        <p>If two or more people tie, the <b>ceremony-length guess</b> decides it: whoever is closest to the real number of minutes <b>without going over</b> wins. If everyone guessed over, the closest guess wins. If it's still a tie, whoever entered their guess first wins.</p>
      </Section>

      {e.fun_only && e.gifts_on && (
        <Section n={6} title="The honeymoon fund">
          <p>The game itself is free. If you'd like, you can give a little extra straight to the couple's honeymoon fund. It's completely optional and has nothing to do with points.</p>
        </Section>
      )}
      {e.buy_in_cents > 0 && (
        <Section n={6} title="Where the money goes">
          <p>The pot is simply everyone's buy-ins added together: <b className="text-gold">{money(e.buy_in_cents)}</b> × the number of paid guests.
            {pot > 0 && <> Right now it's <b className="text-gold">{money(pot)}</b>{guests ? ` with ${guests} people playing` : ''}.</>}</p>
          <div className="rounded-md bg-ink-3 p-4 text-sm space-y-1">
            <p className="text-muted">Example with a {money(examplePot)} pot{pot > 0 ? ' (tonight’s pot so far)' : ''}:</p>
            {e.payout_mode === 'winner_takes_all' && <p>🏆 Winner: <b className="text-gold">{money(prize)}</b></p>}
            {e.payout_mode === 'split_ties' && <p>🏆 Winner: <b className="text-gold">{money(prize)}</b>. If people tie for first, they split it evenly instead of using the tiebreaker.</p>}
            {e.payout_mode === 'top3' && (
              <>
                <p>🥇 1st ({split[0]}%): <b className="text-gold">{money(Math.round((prize * split[0]) / 100))}</b></p>
                <p>🥈 2nd ({split[1]}%): <b className="text-gold">{money(Math.round((prize * split[1]) / 100))}</b></p>
                <p>🥉 3rd ({split[2]}%): <b className="text-gold">{money(Math.round((prize * split[2]) / 100))}</b></p>
              </>
            )}
          </div>
          <p>All of the pot goes to the winner{e.payout_mode === 'winner_takes_all' ? '' : 's'}. Nobody running the game takes a cut.</p>
          <p>The app keeps score and does the math. The money itself is handed over in person at the end of the night.</p>
          <p>💍 If you win, you'll get a private option on your phone to give part of your winnings to the couple's honeymoon fund. It's completely up to you, and nobody else sees whether you did.</p>
          {e.gifts_on && (
            <p>You can also give a little extra straight to the honeymoon fund. It's completely optional and separate from the game, and it never goes into the pot.</p>
          )}
        </Section>
      )}

      <section className="rounded-lg bg-ink-2 border border-ivory/10 p-5 space-y-3">
        <h2 className="font-display text-xl font-bold text-gold">Quick questions</h2>
        <Faq q="Do I have to pay to play?" a={e.buy_in_cents > 0 ? 'No. Anyone can play for fun. You only need to pay the buy-in if you want a shot at the prize.' : 'No, it’s free. There’s no money involved at all.'} />
        {e.buy_in_cents > 0 && <Faq q="Can I lose more than the buy-in?" a="No. Wrong answers are worth 0 points. The buy-in is the only money involved." />}
        <Faq q="I joined late. Can I still play?" a="Yes. You can answer anything still open and follow the leaderboard. Questions that already locked can't be picked." />
        <Faq q="My phone died. What now?" a="Open the link on any phone, type the same name, and enter your PIN. All your picks will be there. If you forgot the PIN, ask a helper to reset it." />
        <Faq q="Can anyone see my picks?" a="Not before a question locks. Afterwards, everyone sees how the crowd split (for example, 62% said Yes), but never who picked what." />
        <Faq q="Who runs this?" a={`The couple and a few helpers from the wedding party. Questions? Grab one of them. They want this to be fun for everyone.`} />
      </section>

      <div className="text-center space-y-2 pt-2">
        <p className="font-display italic text-lg text-gold">Have fun, cheer loudly, and congratulations to {e.couple_names}!</p>
        {!joined && <Link to="/" className="inline-block underline text-gold">Join the game</Link>}
      </div>
      <ReportProblem />
      {joined && <GuestNav />}
    </main>
  );
}

function Faq({ q, a }: { q: string; a: string }) {
  return (
    <details className="group rounded-md bg-ink-3 px-4 py-3">
      <summary className="cursor-pointer font-semibold list-none flex justify-between items-center min-h-8">
        {q}<span className="text-gold group-open:rotate-45 transition">+</span>
      </summary>
      <p className="mt-2 text-sm text-ivory/85 leading-relaxed">{a}</p>
    </details>
  );
}
