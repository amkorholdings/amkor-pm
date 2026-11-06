# Bookkeeping

amkor-pm keeps real double-entry books so year-end taxes come straight out of the system.

## How the books are organized

- **Books per owner.** Each land trust is an owner (Owners page) with its own books. A property's owner
  decides whose books its income and expenses land in. Reports run per owner or for all of them.
- **Chart of accounts.** One shared chart. Every income and expense account is mapped to a Schedule E
  line, so the Schedule E report needs no manual sorting. Seeded in `supabase/migrations/0018_bookkeeping.sql`.
- **Journal.** Every money event is a journal entry whose debits equal credits. The database rejects
  anything that doesn't balance. Any entry in any month can be edited or deleted (Accounting → Journal,
  or `PATCH`/`DELETE /api/v1/journal`) until that tax year is marked **filed** on the Reports page; then
  the year is locked. Every edit and delete is saved in `journal_audit`.
- **Tags.** Each line can carry property, unit, lease, and vendor, which is what makes per-property P&L,
  Schedule E, and 1099s possible.

## Where transactions come from

| Source | How it arrives | Posts as |
|---|---|---|
| Bank and credit card | Plaid, synced daily (Vercel Cron) and on Plaid's webhook | Review queue → posted by staff or the agent |
| Emailed receipts | Bookkeeping agent reads Gmail and files them via `POST /api/v1/receipts` | Matched to the card/bank charge by amount ± 5 days |
| Rent and tenant charges | Buildium "Transaction Detail by Account" CSV posted to `/api/v1/bookkeeping/import-gl` | `buildium_import` entries |
| Contractors on WhatsApp | Meta webhook `/api/webhooks/whatsapp`; photos/PDFs saved as receipts | Matched by Brook |
| Adjustments, depreciation | `POST /api/v1/journal` | Manual / agent entries |

Nothing from the bank feed reaches the books until it is posted. Suggestions come from vendor match
patterns (e.g. `HOME DEPOT` → Repairs), housing-agency deposits, and transfers.

## Parallel run until 1/1/2027

1. Buildium stays the system of record for rent through 12/31/2026.
2. Each month, export Buildium's Transaction Detail by Account (all dates) and post it to `/api/v1/bookkeeping/import-gl`.
   Re-importing is safe; already-imported Buildium journals are skipped.
3. Expenses come from Plaid and receipts in amkor-pm. (Buildium has almost none recorded.)
4. At year end, compare amkor-pm's trial balance to Buildium's. Then cut over: amkor-pm records rent itself.

## Brook (bookkeeping agent) and the "Needs attention" list

Brook never texts one question at a time. Anything she can't decide goes into the existing Needs-attention
queue (`POST /api/v1/bookkeeping/questions`): a transaction to categorize, a receipt she can't match, a new
category, or a question. The daily digest counts them; Eric answers on **Accounting → Brook's questions**
with Approve / Deny / category and unit pickers / a reply box. "Always do this" saves a vendor rule so the
same decision is never asked again. Brook reads decisions with `GET /api/v1/bookkeeping/questions?since=`.

If no category fits, Brook creates one (`POST /api/v1/accounts`, with the Schedule E line) and files a
`new_category` item so Eric sees it.

## Receipts from Gmail

Eric labels receipts `$accounting` (and `$accounting/oregon` for Oregon properties) in
amkor.holdings@gmail.com and gabriel.eric@gmail.com. Brook imports every labeled email (back to 2021 on
the first run) through `POST /api/v1/receipts`, keyed on the Gmail message id so nothing imports twice.
Oregon receipts are tagged to the Oregon property.

## Bookkeeping agent: daily routine

All calls use an agent API key from Settings (`Authorization: Bearer <key>`), with read and write scopes.

1. `POST /api/v1/bank-transactions` with `{"action":"sync"}` (the 6 a.m. cron also does this).
2. Search Gmail for receipts (Home Depot, Lowe's, Amazon, utilities, insurance) and `POST /api/v1/receipts`
   with the PDF or image, vendor, date, and total. Duplicate emails are ignored.
3. `GET /api/v1/bank-transactions`: the queue. For each:
   - `GET /api/v1/bank-transactions/:id` returns matching receipts.
   - `POST /api/v1/bank-transactions/:id` with `{ action: "post", account_code, property_id, vendor_id, receipt_id }`.
   - Personal or duplicate: `{ action: "exclude", reason }`. Other side of a transfer: `{ action: "transfer" }`.
   - Unsure: `POST /api/v1/bookkeeping/questions` with a recommended category; don't text Eric.
4. Rent deposits from housing agencies (e.g. Home Forward HAP) are matched to the tenant ledger before
   posting to 4010.

## Year-end checklist

1. Queue empty: every bank and card transaction posted or excluded.
2. Bank balances in amkor-pm equal the 12/31 statements.
3. Security deposit report: deposits held = cash in the deposit account.
4. 1099 report: every vendor marked `needs_1099` has a W-9 on file. File 1099-NEC by Jan 31.
5. Add depreciation (`fixed_assets`; 27.5-year residential, mid-month) and post the year's entry.
6. Download the CPA package from Reports (Schedule E, P&L, trial balance, 1099, deposits, GL detail).
7. When the signed return comes back in email, Brook marks the year filed on Reports, which locks it.
