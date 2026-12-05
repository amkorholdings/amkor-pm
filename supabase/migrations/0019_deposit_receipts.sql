-- Shared-branch deposit receipts: read automatically, posted automatically when they check out,
-- and verified later against the bank feed (Plaid).
-- plaid_items, bank_accounts and bank_transactions already exist in the live database (older branch); they are only altered here.

-- A feed-only account (no ledger owner / GL account) is fine for verification.
alter table bank_accounts alter column owner_id drop not null, alter column gl_account_id drop not null;
alter table bank_accounts add column if not exists purpose text default 'other'
  check (purpose in ('operating','shared_branch_deposits','deposit_trust','other'));

-- ---------------------------------------------------------------------------
-- Receipts a tenant uploaded for cash / money order deposits at a CO-OP shared branch
-- ---------------------------------------------------------------------------
create table deposit_receipts (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references tenants(id),
  lease_id                uuid not null references leases(id),
  unit_id                 uuid references units(id),
  document_id             uuid references lease_documents(id),
  claimed_amount          numeric(12,2),
  claimed_date            date,
  extracted               jsonb not null default '{}',
  extracted_amount        numeric(12,2),
  extracted_date          date,
  extracted_account_last4 text,
  extracted_institution   text,
  confidence              numeric(4,3),
  status                  text not null default 'received'
                          check (status in ('received','reading','posted_unverified','verified','mismatch','not_found','rejected','manual')),
  payment_id              uuid references payments(id),
  bank_transaction_id     uuid references bank_transactions(id),
  attention_id            uuid references attention_items(id),
  read_error              text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index deposit_receipts_status_idx on deposit_receipts (status, created_at);
create index deposit_receipts_tenant_idx on deposit_receipts (tenant_id);
-- A bank transaction can verify only one receipt, and a receipt can only ever post one payment.
create unique index deposit_receipts_bank_tx_once on deposit_receipts (bank_transaction_id) where bank_transaction_id is not null;
create unique index deposit_receipts_payment_once on deposit_receipts (payment_id) where payment_id is not null;
create unique index payments_receipt_reference_once on payments (reference) where source = 'receipt';

alter table deposit_receipts enable row level security;
create policy staff_all on deposit_receipts for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_own_receipts on deposit_receipts for select to authenticated
  using (tenant_id in (select tenant_id from profiles where id = auth.uid()));

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
alter table settings
  add column receipt_autopost     boolean       not null default true,
  add column receipt_autopost_max numeric(12,2) not null default 3000,   -- above this, a person reviews instead of auto-posting
  add column plaid_environment    text          not null default 'production' check (plaid_environment in ('sandbox','development','production'));

select 'migration 0019 applied' as result;
