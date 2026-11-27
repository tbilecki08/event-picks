# Wedding Prop Bets: Christie & Jonathan, Dec 3, 2026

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
1. In the Cloudflare dashboard, go to **Workers & Pages → Create → Import a repository** and pick `tbilecki08/wedding-prop-bets`.
2. Project name: `wedding-prop-bets`. Build command: `npm run build`. Deploy command: `npx wrangler deploy`. Click **Deploy**.
3. Open the Worker → **Settings → Variables and Secrets** and add three **Secrets**:
   - `DATABASE_URL`: the Supabase string from step 1.4
   - `ADMIN_PASSCODE`: the passcode the couple and bridal party will share
   - `SESSION_SECRET`: any long random string (mash the keyboard, 40+ characters)
4. Redeploy so the secrets take effect: **Deployments → … → Retry deployment**, or push any commit.
5. Your link is shown on the Worker's page: `https://wedding-prop-bets.<your-subdomain>.workers.dev`.

Every push to `main` redeploys automatically.

> **Recommended:** switch to **Workers Paid ($5/month)** for December. The free plan allows 100,000 requests a day. The app pauses polling whenever a phone's screen is off, but 130 guests watching the board through a long reception can still get close to that cap. If it's hit, the app stops until midnight UTC. Cancel in January.

### 3. Smoke test
1. Open `/admin`, enter the passcode, and set the real details in **Settings**.
2. Join from your phone at `/`, make a few picks, and open `/tv` on a laptop.
3. In **Questions**, lock one question, resolve it in **Results**, and watch the board update.
4. When you're done testing: **Settings → Reset event data** (type RESET). This deletes all guests and picks and keeps the questions.

---

## Wedding-week checklist (open items from the handoff doc)

- [ ] **Settings:** buy-in amount, Venmo/Zelle handle (payment note), payout mode, prize eligibility
- [ ] **Settings → Global lock time:** set it to just before the ceremony starts. Until it's set, picks never lock on their own (the admin screen shows a red warning).
- [ ] **Questions:** trim and edit to the real timeline (e.g. the "by 9 PM" questions). Set 2× on the big moments. Use **Hold open until** for anything that should stay open past the ceremony (toasts, cake).
- [ ] **Tiebreaker:** confirm the wording, and decide who times the ceremony. Enter the number in **Results** when it's known.
- [ ] Give the admin passcode to whoever will confirm results on the night.
- [ ] Dress rehearsal on real phones (iPhone Safari + Android Chrome) and the actual TV.
- [ ] **Reset event data** the day before, then print the **QR card** (`/admin/qr`, four per page).
- [ ] Check the cell signal at the venue and where the TV will be.
- [ ] End of night: **Settings → Export picks CSV / standings CSV** as a backup.

## How scoring works

- When a question locks (global time, its own hold-open time, or an admin tap), the app counts picks per option and freezes the points: `p = (n+1)/(N+k)`, `points = weight × clamp(round(10/p), 10, 100)`. A fixed-odds override uses `round(10 × multiplier × weight)` instead.
- Wrong or missing picks score 0. Voided questions score nothing. Scores are always recalculated from the frozen snapshots, so changing an answer can't make totals drift.
- Ties on points are broken by the ceremony-length guess: at or under the real number beats over, then the closest guess, then the earliest submission. A skipped guess ranks last. Until the number is entered, ties show as `T-2`.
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
