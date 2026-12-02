# Event Picks: Christie & Jonathan, Dec 3, 2026

Guests scan a QR code, type their name and make picks on 41 wedding props. Picks lock before the ceremony, odds freeze from the crowd split, and a live leaderboard runs all night on phones and the reception TV. Admins confirm what actually happened.

**Stack:** React (Vite + Tailwind) frontend and a Hono API, both served by one **Cloudflare Worker**, with **Supabase Postgres** as the database. The browser never talks to the database; the Worker holds the connection string.

| Route | Who | What |
|---|---|---|
| `/` | Guests | Join with a name |
| `/play` | Guests | Make picks (autosave) |
| `/live` | Anyone | Leaderboard, results, "This happened" reports |
| `/tv` | Anyone | Big-screen leaderboard (scales to any TV) |
| `/admin` | Passcode | Results queue, questions, guests, settings, QR card |

---

## One-time setup (about 20 minutes)

### 1. Supabase: create the database
1. In Supabase, click **New project**. Pick the region **East US (North Virginia)**, which is closest to Florida. Save the database password somewhere.
2. Open **SQL Editor → New query**, paste the whole of `supabase/001_schema.sql`, and click **Run**.
3. Open a new query, paste `supabase/002_seed.sql`, and click **Run**. This creates the event and the 41 starter questions.
4. Click **Connect** at the top of the project and choose **Transaction pooler**. Copy the connection string (it uses port **6543**) and replace `[YOUR-PASSWORD]` with the password from step 1. That string is your `DATABASE_URL`.

### 2. Cloudflare: deploy from GitHub
1. In the Cloudflare dashboard, go to **Workers & Pages → Create → Import a repository** and pick `tbilecki08/event-picks`.
2. Project name: `cj` (renamed from wedding-prop-bets). Build command: `npm run build`. Deploy command: `npx wrangler deploy`. Click **Deploy**.
3. Open the Worker → **Settings → Variables and Secrets** and add three **Secrets**:
   - `DATABASE_URL`: the Supabase string from step 1.4
   - `ADMIN_PASSCODE`: the passcode the couple and bridal party will share
   - `SESSION_SECRET`: any long random string (mash the keyboard, 40+ characters)
4. Redeploy so the secrets take effect: **Deployments → … → Retry deployment**, or push any commit.
5. Your link is shown on the Worker's page: `https://cj.eventpicks.workers.dev`.

Every push to `main` redeploys automatically.

> **Recommended:** switch to **Workers Paid ($5/month)** for December. The free plan allows 100,000 requests a day. The app pauses polling whenever a phone's screen is off, but 130 guests watching the board through a long reception can still get close to that cap. If it's hit, the app stops until midnight UTC. Cancel in January.

### 3. Smoke test
1. Open `/admin`, enter the passcode, and set the real details in **Settings**.
2. Join from your phone at `/`, make a few picks, and open `/tv` on a laptop.
3. In **Questions**, lock one question, resolve it in **Results**, and watch the board update.
4. When you're done testing: **Settings → Reset event data** (type RESET). This deletes all guests and picks and keeps the questions.

---

## Wedding-week checklist (open items from the handoff doc)

- [ ] **Settings:** buy-in amount, Zelle phone or email (payment note), payout mode, prize eligibility
- [ ] **Settings → Global lock time:** set it to just before the ceremony starts. Until it's set, picks never lock on their own (the admin screen shows a red warning).
- [ ] **Questions:** trim and edit to the real timeline (e.g. the "by 9 PM" questions). Set 2× on the big moments. Use **Hold open until** for anything that should stay open past the ceremony (toasts, cake).
- [ ] **Tiebreaker:** confirm the wording, and decide who times the ceremony. Enter the number in **Results** when it's known.
- [ ] Give the admin passcode to whoever will confirm results on the night.
- [ ] Dress rehearsal on real phones (iPhone Safari + Android Chrome) and the actual TV.
- [ ] **Reset event data** the day before, then print the **QR card** (`/admin/qr`, four per page).
- [ ] Check the cell signal at the venue and where the TV will be.
- [ ] End of night: **Settings → Export picks CSV / standings CSV** as a backup.

## Night-of features

- **PINs:** guests pick a 4-digit PIN when they join. Signing back in on another phone ("Is this you?") needs it. After 8 wrong tries, that name is locked for 15 minutes. An admin can **Reset PIN** (Guests → tap a name); the guest then picks a new one at their next sign-in.
- **Hide name:** Guests → tap a name → **Hide name**. They keep playing and can still win, but show as "Hidden guest" on the TV and leaderboard. Use it for prank names.
- **How It Works page** (`/how`): a plain-English guide for guests who don’t usually bet. It uses the real settings (buy-in, lock time, payout, honeymoon share) and has a slider that shows how points work. Linked from the join page and the bottom menu.
- **Just-settled celebration:** every time an admin confirms a result, the TV flashes it full screen for 8 seconds (answer, points, how many called it), and phones on the Live Board get a banner.
- **Winner reveal:** Results tab → **🏆 End-of-night winner reveal**. It warns you if questions are still open or the tiebreaker is needed. Tap twice to play a drumroll on the TV, then the winner with confetti; phones show the payout too. You can hide it again.

## Optional: Hyperdrive (faster database connections)

Not required. Only worth it on Workers Paid (the free plan counts every database query against a 100,000/day limit).
1. Cloudflare → **Hyperdrive** → **Create configuration**. Use Supabase's **Direct connection** string (Connect → Direct), **turn query caching off**, and create it.
2. Send the configuration ID to whoever maintains the code. It goes in `wrangler.jsonc` as `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<id>" }]`. The Worker uses it automatically and falls back to `DATABASE_URL` without it.

## How scoring works

- When a question locks (global time, its own hold-open time, or an admin tap), the app counts picks per option and freezes the points: `p = (n+1)/(N+k)`, `points = weight × clamp(round(10/p), 10, 100)`. A fixed-odds override uses `round(10 × multiplier × weight)` instead.
- Wrong or missing picks score 0. Voided questions score nothing. Scores are always recalculated from the frozen snapshots, so changing an answer can't make totals drift.
- Ties on points are broken by the ceremony-length guess: at or under the real number beats over, then the closest guess, then the earliest submission. A skipped guess ranks last. Until the number is entered, ties show as `T-2`.
- **Color themes** (Settings): Speakeasy (default), Midnight, Emerald or Rosé. Recolors phones, TV, admin and printed QR cards for everyone within a minute.
- **For fun only** (Settings): no buy-in, pot or payouts anywhere. Guests play for points and an optional host prize ("A bottle of champagne") or bragging rights; the reveal crowns a champion. Honeymoon gifts still work. Turning it off restores the money settings.
- **Winner's optional donation:** the couple never takes a percentage of the pot. After the winner reveal, the winner alone sees a private card on their phone offering to give part of their winnings to the honeymoon fund (or "No thanks"). The admin Results tab shows how much to hand over; mark the gift Received on the Fund tab once paid out. Nothing about it shows on the TV or public leaderboard.
- **Honeymoon gifts:** guests can give extra on top of their buy-in (My Picks or Live Board → 💍 Give to the honeymoon fund). They pay the couple directly; an admin confirms it on the **Fund** tab. Only received gifts count, and gifts never go into the prize pot. Admins can also add gifts from people who aren't playing, and export the list for thank-you notes. **Off by default:** turn it on with the switch at the top of the **Fund** tab (or in Settings, where you can also set a separate Zelle for gifts).
- Payout modes: winner takes all (default), split among ties for first, or top 3 (60/30/10, editable). By default only guests marked Paid who joined before lock can win money; everyone still appears on the board.

## Notes and small changes from the handoff doc

- **Cloudflare instead of Vercel**, and Vite + React instead of Next.js. Same routes and behavior; one service fewer to manage.
- **Guest sessions table:** the doc put `token_hash` on `guests`. It's in a separate `guest_sessions` table so "Is this you?" can sign a guest in on a second phone without logging out the first.
- A one-minute Cloudflare cron locks questions on time even if nobody has the app open. **Lock all now** is the manual backstop.
- Admin "confirm" buttons need a second tap instead of a pop-up, which is easier one-handed.

## Development

```bash
npm install
npm test                                  # 20 acceptance tests against real Postgres (PGlite)
npm run build
npx tsx scripts/local-server.ts --demo    # http://localhost:8788 with 130 fake guests; admin passcode: letmein
```

Files: `supabase/` (schema, odds and lock functions, seed), `worker/` (API: `app.ts`, scoring: `logic.ts`, Cloudflare entry: `index.ts`), `src/` (screens), `test/` (acceptance tests).

## Payment options (Admin → Settings)

- **Zelle QR code:** in your bank app, open Zelle, find your QR code, screenshot it and upload it under *Zelle QR code*. Guests see it when they tap **Pay my buy-in**.
- **Apple Cash (iMessage):** enter the iPhone number that should receive Apple Cash. Guests get a **Send Apple Cash in iMessage** button that opens iMessage to that number with a pre-written note including their sign-in name (`{name}`) and the buy-in (`{amount}`). They send the note, then tap **+ → Apple Cash** to send the money (a web link can't fill in the amount for them).
- Both are hidden in *For fun only* mode.

## "I've sent my buy-in"

After paying, guests tap **I've sent my buy-in** and pick how they sent it (Zelle, Apple Cash or Other). They then show as **To check** in Admin → Guests (the Guests tab shows a count badge). Find the payment, then tap **Confirm paid**, or **Not received** to ask the guest to check and try again. A claim never counts toward the pot until you confirm it.

## Problem reports

Every guest page has a small **Something not working? Report a problem** link. Signed-in guests' reports are logged under their name automatically; people who haven't signed in type a name. Reports show in **Admin → Issues** (with a count on the tab), including which page they were on and their phone/browser. Mark them resolved or delete them. Limit: 5 reports per person per 15 minutes. **Set event ready** clears them.

## Playing just for fun (alongside buy-in players)

With a buy-in, guests choose at sign-up between **Buy in** (play for the pot) and **Just for fun** (free, can't win money). For-fun players make picks and show on the leaderboard and TV with a 🎈, but they're never eligible for money: if one finishes on top, the payout goes to the highest-placed paid player. Guests can switch to buying in until picks lock (not after). Admin → Guests shows them as "🎈 Fun" and doesn't count them as unpaid; marking one paid switches them to buy-in. Turn the option off in Settings ("Let guests play free, just for fun").
