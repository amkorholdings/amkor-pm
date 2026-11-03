# Requirements (from Eric's stated priorities)

- Replace Buildium, which currently has no API and whose next tier is too costly.
- Store of record for all property, unit, tenant, lease, and money data.
- Agents must be able to read and change all data through an API.
- Listing syndication to Zillow, Rent.com, Zumper, Facebook, and other free sites.
- Receive rent payments the way Buildium does:
  - Card and ACH through Stripe, inside the tenant portal. Tenants pay the credit card fee (a surcharge, credit cards
    only); debit cards and bank payments are free.
  - Autopay: the tenant saves a card or bank account and their full balance is charged on the day they pick.
  - Bank: Increase. Every unit has two Increase account numbers: rent (Operating account) and security deposit
    (Deposit Trust account). Cash goes through Western Union direct to bank using those numbers; the payment posts to
    the unit's lease by itself because the account number identifies the unit.
  - Security deposits are kept in the Deposit Trust account. Deposits paid by card, ACH, or to a rent number are
    moved there automatically.
  - Stripe and Increase keys are entered on a Settings page, not only in Vercel.
- Tenant ledger visible to tenants, plus an easy web UI for tenant profile and payment details.
- Owner and tenant sides.
- Evictions must be fully hands-off (handled by the eviction service, not this app's core).
- Existing data migrated from Buildium CSV exports.
