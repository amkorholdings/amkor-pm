-- Payments on Increase: Stripe card and bank in the portal with a credit-card-only surcharge, autopay,
-- per-unit Increase account numbers (rent and security deposit), incoming bank transfers posted to the lease,
-- and security deposit money kept in the Deposit Trust account.
--
-- Money flow:
--   * Stripe (portal and autopay) pays out to the Increase Operating account.
--   * Each unit has two Increase account numbers: rent (Operating) and deposit (Deposit Trust). Money sent to either
--     (Western Union direct to bank, online banking, wire) becomes a payment on the unit's live lease.
--   * The part of each payment that the ledger applies to DEPOSIT charges (allocations, oldest first) belongs in
--     Deposit Trust. The app moves the difference with Increase account transfers, per lease.

-- ---------------------------------------------------------------------------
-- Secrets (Stripe and Increase keys, webhook signing secrets). Encrypted by the app. No policies: only the
-- service role can read or write this table.
-- ---------------------------------------------------------------------------
create table app_secrets (
  key        text primary key,
  value      text not null,
  encrypted  boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table app_secrets enable row level security;

-- ---------------------------------------------------------------------------
-- Settings: fees and Increase accounts.
-- Card networks allow a surcharge on credit cards only, at most 3% and never above the merchant's own card cost.
-- It's 0 until the manager turns it on (card networks need 30 days' notice first).
-- ---------------------------------------------------------------------------
alter table settings
  add column card_fee_percent numeric(5,2) not null default 0 check (card_fee_percent between 0 and 3),
  add column card_cost_percent numeric(5,2) not null default 2.9 check (card_cost_percent between 0 and 10),
  add column card_cost_fixed numeric(6,2) not null default 0.30 check (card_cost_fixed between 0 and 10),
  add column increase_environment text not null default 'production' check (increase_environment in ('production','sandbox')),
  add column increase_operating_account_id text,
  add column increase_trust_account_id text;

update settings set cash_payment_note =
  'Pay with cash at any Western Union. Choose "bank account" as the delivery method and use the receiver name, bank, routing number, and your home''s account number below. Your payment is credited to your account automatically. Western Union charges its own fee, and payments usually arrive in 2 to 5 business days.'
where cash_payment_note ilike '%truliant%' or cash_payment_note ilike '%co-op%';

-- Tenants could read every settings column, including webhook keys. They now get only what the portal shows.
drop policy settings_read on settings;
create view portal_settings as
  select company_name, contact_phone, cash_payment_note from settings where id = 1;
grant select on portal_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Payments: bank transfers and wires, where the money landed, and the Stripe payout that carried it.
-- ---------------------------------------------------------------------------
alter table payments drop constraint payments_method_check;
alter table payments add constraint payments_method_check check (method in (
  'ach','card','cash','money_order','check','cashapp','zelle','voucher','other',
  'bank_transfer',  -- ACH or instant payment sent to a unit's Increase number (Western Union, online banking)
  'wire'
));
alter table payments
  add column increase_transfer_id text unique,   -- the Increase inbound transfer this payment came from
  add column landed_account text check (landed_account in ('operating','trust')),
  add column stripe_payout_id text;              -- set when Stripe pays the money out to Operating
create index payments_payout_idx on payments (stripe_payout_id);

alter table tenants add column stripe_customer_id text unique;

-- ---------------------------------------------------------------------------
-- Portal checkouts: also used by the built-in payment form and autopay.
--   started    created; waiting on the tenant (3-D Secure) or Stripe
--   processing bank payment on its way (3 to 5 business days)
--   checking   the app couldn't tell whether it went through (for example a timeout); Stripe's update settles it
-- ---------------------------------------------------------------------------
alter table portal_checkouts drop constraint portal_checkouts_status_check;
alter table portal_checkouts add constraint portal_checkouts_status_check
  check (status in ('started','processing','checking','paid','failed','expired','disputed','refunded'));
alter table portal_checkouts
  add column stripe_status text,
  add column payment_label text,                 -- "Visa credit card ending 4242"
  add column autopay_id uuid;

-- ---------------------------------------------------------------------------
-- Autopay: one active enrollment per lease, charged on day_of_month with the saved card or bank account.
-- ---------------------------------------------------------------------------
create table autopay_enrollments (
  id                       uuid primary key default gen_random_uuid(),
  lease_id                 uuid not null references leases(id) on delete cascade,
  tenant_id                uuid not null references tenants(id),
  stripe_payment_method_id text not null,
  setup_intent_id          text unique,          -- a retried webhook can't bring back a canceled enrollment
  method_type              text not null check (method_type in ('card','us_bank_account')),
  card_funding             text,                 -- credit, debit, prepaid, unknown. Only credit pays the surcharge.
  label                    text not null,
  day_of_month             smallint not null default 1 check (day_of_month between 1 and 28),
  active                   boolean not null default true,
  last_run_on              date,
  last_error               text,
  created_at               timestamptz not null default now(),
  canceled_at              timestamptz
);
create unique index autopay_one_active_per_lease on autopay_enrollments (lease_id) where active;
alter table portal_checkouts add constraint portal_checkouts_autopay_fk foreign key (autopay_id) references autopay_enrollments(id);

-- ---------------------------------------------------------------------------
-- Increase account numbers: two per unit. Replaces unit_payment_accounts (Truliant) for units that have them.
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

-- Moves of security deposit money between Operating and Deposit Trust, per lease.
-- amount > 0: Operating to Deposit Trust. amount < 0: back to Operating.
create table trust_transfers (
  id                   uuid primary key default gen_random_uuid(),
  lease_id             uuid not null references leases(id),
  amount               numeric(12,2) not null check (amount <> 0),
  idempotency_key      text not null unique,
  increase_transfer_id text unique,
  status               text not null default 'pending' check (status in ('pending','complete','failed')),
  error                text,
  created_at           timestamptz not null default now()
);
create index trust_transfers_lease_idx on trust_transfers (lease_id);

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

alter table autopay_enrollments enable row level security;
alter table unit_bank_numbers enable row level security;
alter table trust_transfers enable row level security;
alter table increase_inbound enable row level security;
create policy staff_all on autopay_enrollments for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_autopay on autopay_enrollments for select to authenticated using (lease_id in (select my_lease_ids()));
create policy staff_all on unit_bank_numbers for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_bank_numbers on unit_bank_numbers for select to authenticated
  using (unit_id in (select unit_id from leases where id in (select my_lease_ids())));
create policy staff_all on trust_transfers for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on increase_inbound for all to authenticated using (is_staff()) with check (is_staff());

-- ---------------------------------------------------------------------------
-- Where a lease's security deposit money should be, and where it is.
--   target  what the ledger applied to DEPOSIT charges from payments whose money is on Increase
--           (an Increase transfer, or a Stripe payment that has been paid out)
--   landed  payments that arrived straight in Deposit Trust (sent to the deposit number)
--   moved   completed transfers into (+) or out of (-) Deposit Trust
-- Deposit Trust should hold target; it holds landed + moved. The app moves the difference.
-- Payments from before Increase (Buildium, cash, Truliant) never count, so their deposits are left alone.
-- ---------------------------------------------------------------------------
create or replace function lease_trust_position(p_lease uuid)
returns table (target numeric, landed numeric, moved numeric)
language sql stable set search_path = public as $$
  select
    coalesce((select sum(a.amount)
                from allocations a
                join charges ch on ch.id = a.charge_id
                join payments p on p.id = a.payment_id
               where a.lease_id = p_lease and ch.category = 'DEPOSIT'
                 and p.voided_at is null and p.returned_at is null
                 and (p.increase_transfer_id is not null or p.stripe_payout_id is not null)), 0),
    coalesce((select sum(p.amount) from payments p
               where p.lease_id = p_lease and p.landed_account = 'trust'
                 and p.voided_at is null and p.returned_at is null), 0),
    coalesce((select sum(t.amount) from trust_transfers t where t.lease_id = p_lease and t.status = 'complete'), 0);
$$;

select 'migration 0014 applied' as result;
