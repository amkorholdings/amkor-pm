-- Pay with cash at Western Union into the unit's own bank account (Increase).
-- Every unit gets two Increase account numbers: rent (Operating account) and security deposit (Deposit Trust account).
-- Money arriving on a unit's number becomes a payment on the unit's live lease (Increase webhook + daily catch-up).
-- The older Truliant per-unit account table (unit_payment_accounts) stays for CO-OP shared-branch deposits.

-- ---------------------------------------------------------------------------
-- Per-unit Increase account numbers
-- ---------------------------------------------------------------------------
create table unit_bank_numbers (
  increase_account_number_id text primary key,
  unit_id                    uuid not null references units(id) on delete cascade,
  kind                       text not null check (kind in ('rent','deposit')),
  account_number             text not null unique,
  routing_number             text not null,
  increase_account_id        text not null,
  created_at                 timestamptz not null default now(),
  unique (unit_id, kind)
);

-- Every incoming transfer on the Increase accounts and what the app did with it.
--   posted    a payment on the unit's lease      pending   waiting for the bank to settle it
--   returned  declined or returned               unlinked  number not linked to a unit, or no live lease
--   payout    a Stripe payout or other non-tenant money; recorded only
--   error     something else went wrong
create table increase_inbound (
  id                 uuid primary key default gen_random_uuid(),
  increase_object_id text not null unique,
  object_type        text not null,
  account_id         text,
  account_number_id  text,
  amount             numeric(12,2) not null,
  description        text,
  status             text not null check (status in ('posted','pending','returned','unlinked','payout','error')),
  payment_id         uuid references payments(id) on delete set null,
  error              text,
  received_at        timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index increase_inbound_status_idx on increase_inbound (status, received_at);

alter table unit_bank_numbers enable row level security;
alter table increase_inbound enable row level security;
create policy staff_all on unit_bank_numbers for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_bank_numbers on unit_bank_numbers for select to authenticated
  using (unit_id in (select unit_id from leases where id in (select my_lease_ids())));
create policy staff_all on increase_inbound for all to authenticated using (is_staff()) with check (is_staff());

-- ---------------------------------------------------------------------------
-- Payments: bank transfers and wires, the Increase transfer they came from, and where the money landed
-- ---------------------------------------------------------------------------
alter table payments drop constraint payments_method_check;
alter table payments add constraint payments_method_check check (method in (
  'ach','card','cash','money_order','check','cashapp','zelle','voucher','other',
  'bank_transfer',  -- ACH or instant payment sent to a unit's Increase number (Western Union, online banking)
  'wire'
));
alter table payments
  add column increase_transfer_id text unique,
  add column landed_account text check (landed_account in ('operating','trust'));

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
alter table settings
  add column increase_environment text not null default 'production' check (increase_environment in ('production','sandbox')),
  add column increase_operating_account_id text,
  add column increase_trust_account_id text,
  add column increase_bank_name text not null default 'Increase',   -- the receiving bank name tenants give Western Union
  add column western_union_note text not null default 'Pay with cash at any Western Union location — no fee from Amkor Holdings (Western Union charges its own transfer fee). Tell the agent you want to send money to a bank account in the United States and give them the receiver name, bank name, routing number and the account number for your home shown below. Your payment is credited to your account automatically, usually within 1–3 business days. Keep your receipt.',
  add column shared_branch_note text not null default '',
  add column cash_receipt_instructions text not null default 'After you make a deposit at Nova, Truliant or any CO-OP shared branch, upload a photo of your receipt here so we can post it to your account the same day. Payments made through the Western Union bank-account option post automatically and don''t need a receipt.';

update settings set shared_branch_note = cash_payment_note where id = 1;

select 'migration 0017 applied' as result;
