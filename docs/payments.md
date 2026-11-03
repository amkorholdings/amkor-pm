# Payments: how it works and how to launch

## How money moves

| Tenant pays with | Where it lands | Posts to the lease |
| --- | --- | --- |
| Card or bank (ACH) in the portal | Stripe, then paid out to the Increase **Operating** account | Card: at once. Bank: when it clears (3 to 5 business days) |
| Autopay (saved card or bank) | Same as above | Same as above |
| Western Union, online banking, or a wire to the unit's **rent** number | Increase **Operating** account | When the transfer settles |
| The same, to the unit's **deposit** number | Increase **Deposit Trust** account | When the transfer settles |

- Every payment covers any security deposit still owed first, then everything else. The deposit part always ends up in
  the Deposit Trust account: when it arrives anywhere else, the app moves it with an Increase account transfer (free and
  instant). For Stripe payments this happens when Stripe's payout reaches Operating. If a payment is refunded, disputed,
  or returned, the payment comes back off the ledger and any deposit moved for it goes back to Operating.
- Money sent to a deposit number counts as deposit up to what's owed. Anything more is rent: it's moved back to
  Operating and an alert is sent (check the lease's deposit if that looks wrong).
- Cash or anything else entered by hand never counts as deposit automatically, because the app can't move it to
  trust. Record those deposits on the lease page and move the money yourself.
- Credit cards pay a surcharge: the lower of the percent on the Settings page and the card cost (Stripe's 2.9% + 30¢),
  never more than 3%. Debit cards, prepaid cards, and bank payments are free. The tenant sees the surcharge before
  confirming, and it's listed on the Stripe receipt. The surcharge isn't on the tenant ledger; the ledger shows the
  payment amount.
- Autopay charges the full balance (less payments still clearing) on the day of the month the tenant picks (1st to
  28th). A failed autopay shows in the portal and on the lease page, and goes to the alert webhook if one is set.
- Daily jobs (`vercel.json`, about 6 to 8am Eastern): the billing run posts rent on the 1st (if turned on), cancels
  payments a tenant started but never finished, and runs autopay; it runs twice so a cut-off run is finished. The bank
  run catches up on the last week of incoming transfers and Stripe payouts (in case a webhook was missed), retries
  transfers that couldn't be placed, and finishes any deposit moves.
- If the app can't tell whether a card or bank charge went through (for example a timeout), the payment stays
  "checking" instead of failing, and the tenant is told not to pay again yet. Stripe's update settles it.
- Refunds of at least the payment amount take it off the ledger; smaller refunds send an alert to fix by hand. A
  dispute takes the payment off the ledger, and a won dispute puts it back.

## Launch checklist

### Before launch

1. **Merge with the live app.** The live app was built in another chat and isn't on GitHub yet. Push it to GitHub,
   merge this branch into it, and deploy from that.
2. **Database.** In Supabase → SQL editor, run `supabase/migrations/0005_increase_autopay_settings.sql`.
   It marks every existing lease's security deposit as already collected (in Buildium). On the lease page, correct any
   lease where that isn't true.
3. **Vercel.** Make sure `CRON_SECRET` is set (a long random string), then redeploy. `vercel.json` schedules the daily
   job.
4. **Stripe account.**
   - Finish account activation with Amkor Holdings, LLC's details.
   - Payout bank: in Increase, create one more account number on the Operating account named `STRIPE PAYOUTS`. In
     Stripe → Settings → Payouts, add routing 123308582 and that account number. Don't use a unit's rent number.
   - Settings → Payment methods: turn on Cards and ACH Direct Debit.
   - Settings → Customer emails: turn on emails for successful payments, so tenants get receipts showing the surcharge.
5. **Connect Stripe.** Developers → API keys. On the app's **Settings** page, paste the secret key (`sk_live_…`) and
   publishable key (`pk_live_…`), save, then press **Connect Stripe**. That registers the webhook and saves its
   secret.
6. **Connect Increase.** Increase → Developers → API keys → create a key. Paste it on **Settings**, save, press
   **Connect Increase**, and check that Operating and Deposit Trust are picked correctly.
7. **Link the account numbers.** Open **Bank accounts**. Every number has a suggested unit; check them and press
   **Save links**.
8. **Card surcharge notice.** Card networks require 30 days' notice before surcharging. Tell Stripe (support) and
   notify Visa and Mastercard of your intent to surcharge. Leave the surcharge at 0 until 30 days have passed, then set
   it to 3 on Settings. Surcharges are allowed in North Carolina and Oregon; confirm if you ever rent in Connecticut,
   Massachusetts, or Maine.

### Test before tenants use it

1. Make a test lease for yourself and log in to the portal as the tenant.
2. Pay $1 with a debit card: no fee shown, the ledger updates right away.
3. Pay $1 by bank: shows as clearing, then posts after it clears.
4. Turn on autopay with your card, then turn it off.
5. Send $1 by Western Union (or your bank) to the test unit's rent number: it posts when it settles and appears on
   **Bank accounts → Incoming transfers**.
6. Refund the test payments in Stripe: each comes back off the ledger.

### Switching over from Buildium

- Turn off Buildium ePay (and autopay there) the same day you invite tenants to the new portal, so nobody pays twice.
- When Buildium stops posting rent, turn on **Monthly rent charges** in Settings. From then on, rent is charged on the 1st
  before autopay runs. Move-in prorations and late fees are still entered by hand on the lease page.
- The Plaid bank feed is only needed for a bank that isn't on Increase.
