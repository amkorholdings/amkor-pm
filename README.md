# Amkor Holdings — Property Manager (AmkorOS core)

Your own replacement for Buildium. What's built so far:

1. **Core records + tenant ledger** — properties, units, tenants, leases, recurring rent, charges, payments, credits,
   late fees, rent roll, delinquency aging, and a REST API for the AmkorOS agents (Collin, Leah, Make).
2. **Resident portal** — tenants sign in, see their balance and ledger, pay by bank (ACH) or card through Stripe
   with the payer covering the processing fee, and see their unit's cash / money-order deposit account.
3. **Listings & syndication** — photo uploads, a public "Available homes" site, and feeds for Zillow
   (`/feeds/zillow.xml`), the Apartments.com network / Zumper (`/feeds/mits.xml`) and your agents (`/feeds/listings.json`).

Stack: **Next.js** (web app) · **Supabase** (Postgres database, logins, photo storage) · **Vercel** (hosting + daily job) · **Stripe** (payments).

---

## One-time setup (about 30 minutes)

### 1. GitHub: store the code
1. Create a free account at https://github.com.
2. Click **New repository**, name it `amkor-pm`, choose **Private**, and click **Create**.
3. On the new repo page, click **uploading an existing file**. Drag in everything in this folder **except** `node_modules` and `.next`, then click **Commit changes**.

### 2. Supabase: database, logins and photo storage
1. Sign up at https://supabase.com, then click **New project**.
   - Name: `amkor-pm`, Region: **East US**, and a strong database password (save it in your password manager).
2. When the project is ready, open **SQL Editor → New query**. Paste in the whole file `supabase/migrations/0001_core.sql` and click **Run**. Then do the same with `supabase/migrations/0002_portal_listings.sql`. Each should end with "Success". (Run them in order; each one only once.)
3. Go to **Project Settings → API keys** and copy these three values:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon` `public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (**secret**: never paste it into a form or share it)
4. Go to **Authentication → URL Configuration**. Set **Site URL** to `https://portal.amkorholdings.com` and add these **Redirect URLs**: `https://portal.amkorholdings.com/**` and `https://*.vercel.app/**`.
5. Go to **Authentication → Email Templates** and change the link in each template so sign-in links work from any device:
   - **Confirm signup:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup`
   - **Invite user:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=/portal/welcome`
   - **Magic link:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=magiclink`
   - **Reset password:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/portal/welcome`
6. (Recommended, later) **Authentication → SMTP Settings**: add a real email sender (e.g. Resend or Gmail SMTP). Supabase's built-in sender only allows a few emails per hour, which is not enough for tenant invites.

### 3. Vercel: put it online
1. Sign up at https://vercel.com using **Continue with GitHub**.
2. Click **Add New → Project** and import `amkor-pm`.
3. Open **Environment Variables** and add:
   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | from step 2.3 |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from step 2.3 |
   | `SUPABASE_SERVICE_ROLE_KEY` | from step 2.3 |
   | `NEXT_PUBLIC_APP_URL` | `https://portal.amkorholdings.com` |
   | `CRON_SECRET` | any long random string |
   | `POST_CHARGES_DAYS_AHEAD` | `0` (or e.g. `5` to post rent 5 days early) |
   | `STRIPE_SECRET_KEY` | leave blank until step 7 |
   | `STRIPE_WEBHOOK_SECRET` | leave blank until step 7 |
4. Click **Deploy**. When it finishes, Vercel gives you a URL like `amkor-pm.vercel.app`.

### 4. Your own domain (recommended — the listing feeds should live on it)
1. In Vercel, go to **Project → Settings → Domains** and add `portal.amkorholdings.com`.
2. In IONOS, go to **Domains & SSL → amkorholdings.com → DNS → Add record**. Choose **CNAME**, enter host `portal`, and point it to `cname.vercel-dns.com`.
3. Wait 5–30 minutes; Vercel turns the domain green when it's live.

### 5. First login
Open the site, click **Create an account**, and sign up with your email. Confirm the email Supabase sends you.
**The first account ever created becomes the manager.** Everyone after that is a tenant login by default.

### 6. Agent API keys
In the app, go to **Settings → Agent API keys** and create one key per agent (Collin, Leah, Make).
Tick **Can write** only for agents that should post charges or payments.

### 7. Payments: Stripe and Increase (launch checklist)
Keys are typed into **Settings → Online payments** and **Settings → Bank (Increase)**. They are stored encrypted; nothing goes in Vercel except `CRON_SECRET` (and optionally `SETTINGS_ENCRYPTION_KEY`).
1. **Database:** run `supabase/migrations/0014_payments_increase.sql`, `0015_payments_hardening.sql` and `0016_tenant_fees.sql`, in that order, in the Supabase SQL editor.
2. **Vercel:** set `CRON_SECRET` (any long random text) if it isn't set, then redeploy. The crons in `vercel.json` need it.
3. **Increase:** create one more account number on the Operating account named `STRIPE PAYOUTS`. In Increase, create an API key, paste it in **Settings → Bank (Increase)**, then click **Connect Increase** (it picks the Operating and Deposit Trust accounts and sets up the webhook).
4. **Bank accounts page:** check the suggested unit for each `RENT ·` / `DEP ·` number and click **Save links**. From then on, money sent to a unit's number posts to its lease by itself. Then click **Block debits on all RENT and DEP numbers**, so nobody can use a unit's numbers to pull money out (leave debits allowed on `STRIPE PAYOUTS`). Linking and blocking are manager-only.
5. **Stripe:** under *Settings → Payouts*, set the payout bank to the `STRIPE PAYOUTS` number. Under *Payment methods*, turn on Cards and ACH Direct Debit. Copy the secret key, publishable key into **Settings → Online payments**, then click **Connect Stripe** (it creates the webhook and saves its secret).
6. **Test:** with Stripe test keys first, pay with `4242 4242 4242 4242` and a test bank, set up autopay on a test lease, and check the ledger. Then switch to the live keys and click **Connect Stripe** again.
7. **Fees (Settings → Online payments):** bank payments pass Stripe's 0.8% (max $5) to the tenant by default. A flat debit fee can be set (ask Stripe first; card rules forbid percentage debit surcharges). Leave the credit card surcharge at 0% until 30 days after you notify Visa/Mastercard and Stripe, then set it (max 3% and never above card cost). Oregon homes get no bank/debit fees (ORS 90.302).
8. **Cut over:** turn off Buildium ePay and update the amkorholdings.com pay page to link to the portal.

---

## Daily automation
Vercel calls `/api/cron/daily` every morning (10:00 UTC, about 6 AM Eastern), then `/api/cron/payments?part=billing` at 10:30 (charges autopay, settles any card/ACH payment whose webhook was missed) and `?part=bank` at 11:30 (picks up missed bank transfers, matches Stripe payouts, moves security deposits into the Deposit Trust account). The daily job does two things:
1. **Posts recurring charges** (rent, pet rent, lot rent…) that are due. It's safe to run repeatedly, because a charge never posts twice.
2. **Adds late fees** to rent still unpaid after the lease's grace period, once per rent charge.

You can also run it from **Settings → Run now**.

## How payments are applied
Each payment or credit pays the **oldest open charge first**. The ledger is rebuilt automatically whenever
anything changes, so voiding, returning, or back-dating a payment always leaves the balances correct.
An overpayment shows as a credit (negative) balance and applies to the next charge.

## Resident portal
- **Getting tenants in:** add the tenant's email on their page, then click **Send portal invite**. Anyone who signs up with an email that matches a tenant on file is linked automatically; you can also link an existing login from the tenant page.
- **Paying:** the tenant pays the balance due (or another amount) by card or bank account inside the portal; the processing fee for that payment type is shown before they confirm. Card payments post at once; bank (ACH) payments show as processing and post when they clear (about 4 business days).
- **Autopay:** the tenant saves a card or bank account and picks a day; the balance due is charged that day each month. Failures go on the dashboard.
- **Cash (Western Union) and bank transfers:** the payment page shows the unit's Increase rent and deposit account numbers. Money sent there posts to the lease automatically, with no memo needed.
- **Security deposits:** deposit charges are paid first; the deposit part of any payment is moved to the Deposit Trust account automatically.
- **Refunds, returns, disputes / chargebacks** automatically mark the payment as returned (and a won dispute restores it). Each shows on the dashboard.

## Listings & syndication
1. On a unit, add photos (they're resized automatically), set the market rent, deposit and available date, tick **Advertise this unit**, and save. Vacant and rehab units that are advertised appear on `/listings` and in all feeds; a unit drops out automatically when a lease starts.
2. Company contact info, the application link, the "Hablo Español" footer and the pets note live in **Settings → Company & listing settings**. They're added to every listing description.
3. **Apply as a feed provider** (each site approves you once, then pulls the feed automatically every few hours):
   - **Zillow / Trulia / HotPads:** submit the Rentals Integrations intake form (linked from https://www.zillowgroup.com/developers/api/rentals/rentals-feed-integrations/) with the feed URL `https://portal.amkorholdings.com/feeds/zillow.xml`. Testing takes 4–6 weeks on real listings. Ask `rentalfeedinquiries@zillowgroup.com` whether North Carolina requires a paid listing agreement.
   - **Apartments.com network (Apartments.com, Homes.com, ForRent, ApartmentFinder…):** request a direct data feed at https://www.apartments.com/advertise/advfeeds (or email `industryrelations@apartments.com`) with `https://portal.amkorholdings.com/feeds/mits.xml`.
   - **Zumper:** apply through Zumper's partner/feed program with the same MITS URL. Each listing needs an address, at least 1 photo, a 50+ character description and the real rent.
   - **Facebook Marketplace / Craigslist:** no feed for small landlords; post by hand (or with a browser agent) from the public listing page.
4. Keep Buildium's syndication running until the feeds are approved, then stop listing there.

---

## Agent API (for Collin, Leah, Make)
Send `Authorization: Bearer <key>` with every request. All amounts are dollars; dates are `YYYY-MM-DD`.

| Method | Path | What it does |
|---|---|---|
| GET | `/api/v1/tenants?phone=7045551234` | Find a tenant by phone (any format), `?email=` or `?q=name`; returns their leases and balances |
| GET | `/api/v1/leases/{id}` | Lease, tenants, balance, aging, full ledger, open charges |
| GET | `/api/v1/delinquency` | Every live lease that's past due, with tenant phone, email and preferred language |
| GET | `/api/v1/rent-roll` | Every unit with its lease, tenants and balance |
| GET | `/api/v1/units?status=vacant` | Units and listing details |
| GET | `/feeds/listings.json` | **No key needed.** Advertised homes with photos, rent, deposit, move-in total — for Leah's availability answers and the Make "Properties" sync |
| POST | `/api/v1/charges` | `{lease_id, category, description, amount, due_date}`, e.g. `COURT_FEE` for eviction filing fees |
| POST | `/api/v1/payments` | `{lease_id, amount, method, payment_date?, reference?}`; returns the new balance |
| POST | `/api/v1/credits` | `{lease_id, category, description, amount}`, e.g. a handyman program credit |

Charge categories: `RENT, LOT_RENT, DEPOSIT, PET_RENT, PET_FEE, UTILITY, LATE_FEE, NSF_FEE, COURT_FEE, MAINT, OTHER`.
Payment methods: `ach, card, cash, money_order, check, cashapp, zelle, voucher, other`.
Every agent write is recorded in `audit_log` with the agent's name.

Example (Make HTTP module):
```
POST https://portal.amkorholdings.com/api/v1/charges
Authorization: Bearer amk_xxxxxxxx
Content-Type: application/json

{"lease_id":"…","category":"COURT_FEE","description":"Summary ejectment filing — Catawba Co.","amount":126,"due_date":"2026-10-23"}
```

---

## Moving off Buildium
Export these from Buildium as CSV: **Rent Roll**, **Tenants** (with phone and email), and either a
**Tenant balances** report (simplest) or a full **Tenant ledger / transaction detail** (complete history).

```
cp .env.example .env.local      # fill in the Supabase values
npm install
npm run import:buildium -- rentroll  rent-roll.csv  --dry-run   # preview, then run without --dry-run
npm run import:buildium -- tenants   tenants.csv
npm run import:buildium -- balances  balances.csv --as-of 2026-10-31   # OR: ledger transactions.csv
```
Imported leases start posting rent on the 1st of the following month. Everything before that
comes from the opening balance (or the ledger import), so nobody is double-charged.

---

## Local development
```
npm install
cp .env.example .env.local   # fill in values
npm run dev                  # http://localhost:3000
npm test                     # fee math, feed XML, and database tests (needs a local Postgres on port 5433)
```

## Roadmap
1. **Core + tenant ledger** ✓
2. **Resident portal with Stripe ACH/card and cash instructions** ✓
3. **Listings, photos, Zillow + MITS feeds** ✓
4. Maintenance requests and work orders
5. Owner statements, expenses and vendor bills
6. Eviction workflow tied to Collin (court fees → ledger, status → "eviction", calendar)
7. Lead inbox: Zillow Lead API / email leads straight into the applicant pipeline
