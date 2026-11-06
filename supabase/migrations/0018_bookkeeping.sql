-- 0018 Bookkeeping: double-entry books per owner (land trust), bank/card feeds, receipts, tax reports.
--
-- Design:
--   * Every land trust (and Amkor Holdings itself) is an ENTITY with its own books.
--   * One shared chart of accounts. Each expense/income account maps to a Schedule E line.
--   * Every money event is a JOURNAL ENTRY with balanced LINES (debits = credits), tagged
--     with entity and, when it applies, property / unit / lease / vendor.
--   * Bank and credit card activity arrives from Plaid as BANK_TRANSACTIONS, gets matched
--     to receipts and categorized, then posts a journal entry.
--   * Reports (P&L, Schedule E, 1099, deposits, trial balance) are views over journal lines.
--   * Entries stay editable (any month) until the tax year is marked filed; every edit and delete is audited.

-- ---------------------------------------------------------------------------
-- Books per owner. Each land trust is an owner (owners table); properties.owner_id says which
-- trust owns a property. Trusts can roll up to Amkor Holdings, LLC through parent_owner_id.
-- ---------------------------------------------------------------------------
alter table owners
  add column if not exists entity_kind text not null default 'land_trust'
    check (entity_kind in ('llc','land_trust','individual','other')),
  add column if not exists parent_owner_id uuid references owners(id),
  add column if not exists tax_form text not null default 'schedule_e'
    check (tax_form in ('schedule_e','1065','1120s','1041','none'));

-- Tax basis info per property, for depreciation and Schedule E.
alter table properties add column if not exists placed_in_service date;
alter table properties add column if not exists purchase_price numeric(12,2);
alter table properties add column if not exists land_value numeric(12,2);

-- ---------------------------------------------------------------------------
-- Chart of accounts
-- ---------------------------------------------------------------------------
create table gl_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,                      -- "4000"
  name text not null,                             -- "Rent Income"
  account_type text not null
    check (account_type in ('asset','liability','equity','income','expense')),
  subtype text,                                   -- bank, credit_card, undeposited, deposits_held, ar, ap, fixed_asset ...
  schedule_e_line text,                           -- '3','4','5'...'19' or null
  is_1099_reportable boolean not null default false,
  is_active boolean not null default true,
  buildium_name text,                             -- for import mapping
  created_at timestamptz not null default now()
);

-- Normal balance: assets/expenses debit, others credit.
create or replace function gl_normal_sign(t text) returns int
language sql immutable as $$ select case when t in ('asset','expense') then 1 else -1 end $$;

-- ---------------------------------------------------------------------------
-- Vendors (existing table) get 1099 and auto-categorize fields
-- ---------------------------------------------------------------------------
alter table vendors
  add column if not exists legal_name text,
  add column if not exists tin_last4 text,                 -- never store the full TIN
  add column if not exists default_gl_account_id uuid references gl_accounts(id),
  add column if not exists match_patterns text[] not null default '{}';  -- bank text, e.g. {'HOME DEPOT'}

-- ---------------------------------------------------------------------------
-- Bank / credit card accounts (Plaid)
-- ---------------------------------------------------------------------------
create table plaid_items (
  id uuid primary key default gen_random_uuid(),
  plaid_item_id text not null unique,
  access_token text not null,                     -- read by service role only (no policy grants it)
  institution_name text,
  sync_cursor text,
  last_synced_at timestamptz,
  status text not null default 'active',
  created_at timestamptz not null default now()
);

create table bank_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references owners(id),
  gl_account_id uuid not null unique references gl_accounts(id),
  plaid_item_id uuid references plaid_items(id),
  plaid_account_id text unique,
  name text not null,                             -- "Operating - Truist x1234"
  mask text,
  kind text not null check (kind in ('checking','savings','credit_card','deposit_trust')),
  holds_security_deposits boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Journal
-- ---------------------------------------------------------------------------
create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references owners(id),
  entry_date date not null,
  memo text,
  source text not null default 'manual'
    check (source in ('manual','lease_ledger','bank_feed','receipt','buildium_import','opening_balance','depreciation','reversal','agent')),
  source_ref text,                                -- e.g. ledger_entries.id, plaid transaction id
  reverses_entry_id uuid references journal_entries(id),
  status text not null default 'posted' check (status in ('draft','posted')),
  created_by text,                                -- 'eric', 'colin', 'bookkeeping-agent'
  created_at timestamptz not null default now(),
  unique (source, source_ref)
);

create table journal_lines (
  id uuid primary key default gen_random_uuid(),
  journal_entry_id uuid not null references journal_entries(id) on delete cascade,
  gl_account_id uuid not null references gl_accounts(id),
  debit numeric(12,2) not null default 0 check (debit >= 0),
  credit numeric(12,2) not null default 0 check (credit >= 0),
  property_id uuid references properties(id),
  unit_id uuid references units(id),
  lease_id uuid references leases(id),
  tenant_id uuid references tenants(id),
  vendor_id uuid references vendors(id),
  memo text,
  check (debit = 0 or credit = 0),
  check (debit > 0 or credit > 0)
);
create index journal_lines_entry on journal_lines (journal_entry_id);
create index journal_lines_account on journal_lines (gl_account_id);
create index journal_lines_property on journal_lines (property_id);
create index journal_entries_entity_date on journal_entries (owner_id, entry_date);

-- Debits must equal credits for every posted entry. Checked at commit so lines can be
-- inserted one at a time inside a transaction.
create or replace function check_journal_balanced() returns trigger
language plpgsql as $$
declare
  je uuid := coalesce(new.journal_entry_id, old.journal_entry_id);
  d numeric; c numeric; st text;
begin
  select status into st from journal_entries where id = je;
  if st is null or st = 'draft' then return null; end if;
  select coalesce(sum(debit),0), coalesce(sum(credit),0) into d, c
    from journal_lines where journal_entry_id = je;
  if d <> c then
    raise exception 'journal entry % is out of balance: debits % credits %', je, d, c;
  end if;
  if d = 0 then
    raise exception 'journal entry % has no amounts', je;
  end if;
  return null;
end $$;

create constraint trigger journal_lines_balanced
  after insert or update or delete on journal_lines
  deferrable initially deferred
  for each row execute function check_journal_balanced();

create or replace function check_journal_balanced_entry() returns trigger
language plpgsql as $$
declare d numeric; c numeric;
begin
  if new.status <> 'posted' then return null; end if;
  select coalesce(sum(debit),0), coalesce(sum(credit),0) into d, c
    from journal_lines where journal_entry_id = new.id;
  if d <> c or d = 0 then
    raise exception 'journal entry % is out of balance or empty: debits % credits %', new.id, d, c;
  end if;
  return null;
end $$;

create constraint trigger journal_entries_balanced
  after insert or update of status on journal_entries
  deferrable initially deferred
  for each row execute function check_journal_balanced_entry();

-- ---------------------------------------------------------------------------
-- Editing rules: entries can be edited or deleted at any time, including past months,
-- until the tax year is marked FILED for that entity. Filed years are locked.
-- Every edit and delete is kept in journal_audit, so nothing is lost.
-- ---------------------------------------------------------------------------
create table filed_tax_years (
  owner_id uuid not null references owners(id),
  tax_year int not null,
  filed_on date not null default current_date,
  filed_by text,
  notes text,
  primary key (owner_id, tax_year)
);

create table journal_audit (
  id bigserial primary key,
  journal_entry_id uuid not null,
  action text not null check (action in ('edit','delete')),
  before jsonb not null,          -- the entry and its lines as they were
  changed_by text,
  changed_at timestamptz not null default now()
);

create or replace function is_filed(p_entity uuid, p_date date) returns boolean
language sql stable as $$
  select exists (select 1 from filed_tax_years
                 where owner_id = p_entity and tax_year = extract(year from p_date)::int);
$$;

create or replace function guard_journal_entry() returns trigger
language plpgsql as $$
begin
  if tg_op in ('UPDATE','DELETE') and is_filed(old.owner_id, old.entry_date) then
    raise exception 'tax year % is filed for this entity and can no longer change', extract(year from old.entry_date);
  end if;
  if tg_op in ('INSERT','UPDATE') and is_filed(new.owner_id, new.entry_date) then
    raise exception 'tax year % is filed for this entity; nothing can be added to it', extract(year from new.entry_date);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create trigger journal_entries_guard
  before insert or update or delete on journal_entries
  for each row execute function guard_journal_entry();

create or replace function guard_journal_line() returns trigger
language plpgsql as $$
declare e record;
begin
  select owner_id, entry_date into e from journal_entries
   where id = coalesce(new.journal_entry_id, old.journal_entry_id);
  if e.owner_id is not null and is_filed(e.owner_id, e.entry_date) then
    raise exception 'tax year % is filed for this entity and can no longer change', extract(year from e.entry_date);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create trigger journal_lines_guard
  before insert or update or delete on journal_lines
  for each row execute function guard_journal_line();

create or replace function journal_snapshot(p_entry uuid) returns jsonb
language sql stable as $$
  select to_jsonb(je) || jsonb_build_object('lines',
           coalesce((select jsonb_agg(to_jsonb(jl)) from journal_lines jl where jl.journal_entry_id = je.id), '[]'::jsonb))
  from journal_entries je where je.id = p_entry;
$$;

-- Delete an entry (any unfiled month). The old version is kept in journal_audit.
create or replace function delete_journal_entry(p_entry uuid, p_by text) returns void
language plpgsql as $$
begin
  insert into journal_audit (journal_entry_id, action, before, changed_by)
  values (p_entry, 'delete', journal_snapshot(p_entry), p_by);
  update bank_transactions set journal_entry_id = null, status = 'new' where journal_entry_id = p_entry;
  update journal_entries set reverses_entry_id = null where reverses_entry_id = p_entry;
  delete from journal_entries where id = p_entry;   -- lines cascade
end $$;

-- Replace an entry's date, memo, and lines (any unfiled month). Must still balance.
-- p = { entry_date?, memo?, lines: [...] }  (same line format as post_journal_entry)
create or replace function update_journal_entry(p_entry uuid, p jsonb, p_by text) returns void
language plpgsql as $$
declare l jsonb; acct uuid;
begin
  insert into journal_audit (journal_entry_id, action, before, changed_by)
  values (p_entry, 'edit', journal_snapshot(p_entry), p_by);
  update journal_entries
     set entry_date = coalesce((p->>'entry_date')::date, entry_date),
         memo = coalesce(p->>'memo', memo)
   where id = p_entry;
  if p ? 'lines' then
    delete from journal_lines where journal_entry_id = p_entry;
    for l in select * from jsonb_array_elements(p->'lines') loop
      acct := coalesce((l->>'gl_account_id')::uuid, (select id from gl_accounts where code = l->>'account_code'));
      if acct is null then raise exception 'unknown account %', coalesce(l->>'account_code', l->>'gl_account_id'); end if;
      insert into journal_lines (journal_entry_id, gl_account_id, debit, credit, property_id, unit_id, lease_id, vendor_id, memo)
      values (p_entry, acct, coalesce((l->>'debit')::numeric,0), coalesce((l->>'credit')::numeric,0),
              (l->>'property_id')::uuid, (l->>'unit_id')::uuid, (l->>'lease_id')::uuid, (l->>'vendor_id')::uuid, l->>'memo');
    end loop;
  end if;
end $$;

-- Reverse a posted entry in one call (used for corrections).
create or replace function reverse_journal_entry(p_entry uuid, p_date date, p_by text)
returns uuid language plpgsql as $$
declare new_id uuid; e journal_entries%rowtype;
begin
  select * into e from journal_entries where id = p_entry;
  if e.id is null then raise exception 'no such entry'; end if;
  insert into journal_entries (owner_id, entry_date, memo, source, source_ref, reverses_entry_id, created_by)
  values (e.owner_id, p_date, 'Reversal: ' || coalesce(e.memo,''), 'reversal', p_entry::text, p_entry, p_by)
  returning id into new_id;
  insert into journal_lines (journal_entry_id, gl_account_id, debit, credit, property_id, unit_id, lease_id, vendor_id, memo)
  select new_id, gl_account_id, credit, debit, property_id, unit_id, lease_id, vendor_id, memo
    from journal_lines where journal_entry_id = p_entry;
  return new_id;
end $$;

-- Post a whole entry in one atomic call (the API and agents use this).
-- p = { owner_id, entry_date, memo, source, source_ref, created_by,
--       lines: [{ account_code | gl_account_id, debit, credit, property_id, unit_id, lease_id, vendor_id, memo }] }
-- Idempotent on (source, source_ref): posting the same bank transaction twice returns the first entry.
create or replace function post_journal_entry(p jsonb) returns uuid
language plpgsql as $$
declare new_id uuid; l jsonb; acct uuid;
begin
  if p->>'source_ref' is not null then
    select id into new_id from journal_entries
     where source = coalesce(p->>'source','manual') and source_ref = p->>'source_ref';
    if new_id is not null then return new_id; end if;
  end if;
  insert into journal_entries (owner_id, entry_date, memo, source, source_ref, created_by)
  values ((p->>'owner_id')::uuid, (p->>'entry_date')::date, p->>'memo',
          coalesce(p->>'source','manual'), p->>'source_ref', p->>'created_by')
  returning id into new_id;
  for l in select * from jsonb_array_elements(p->'lines') loop
    acct := coalesce((l->>'gl_account_id')::uuid, (select id from gl_accounts where code = l->>'account_code'));
    if acct is null then raise exception 'unknown account %', coalesce(l->>'account_code', l->>'gl_account_id'); end if;
    insert into journal_lines (journal_entry_id, gl_account_id, debit, credit, property_id, unit_id, lease_id, vendor_id, memo)
    values (new_id, acct, coalesce((l->>'debit')::numeric,0), coalesce((l->>'credit')::numeric,0),
            (l->>'property_id')::uuid, (l->>'unit_id')::uuid, (l->>'lease_id')::uuid, (l->>'vendor_id')::uuid, l->>'memo');
  end loop;
  return new_id;
end $$;

-- Batch version for imports: p is a JSON array of entries. One round trip per batch.
create or replace function post_journal_entries(p jsonb) returns int
language plpgsql as $$
declare e jsonb; n int := 0;
begin
  for e in select * from jsonb_array_elements(p) loop
    perform post_journal_entry(e);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Bank feed transactions and receipts
-- ---------------------------------------------------------------------------
create table bank_transactions (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references bank_accounts(id),
  plaid_transaction_id text unique,
  posted_date date not null,
  amount numeric(12,2) not null,                  -- positive = money in, negative = money out
  description text not null,
  merchant_name text,
  plaid_category text,
  pending boolean not null default false,
  status text not null default 'new'
    check (status in ('new','suggested','posted','transfer','excluded')),
  suggested_gl_account_id uuid references gl_accounts(id),
  suggested_property_id uuid references properties(id),
  suggested_vendor_id uuid references vendors(id),
  suggestion_reason text,
  journal_entry_id uuid references journal_entries(id) on delete set null,
  created_at timestamptz not null default now()
);
create index bank_transactions_status on bank_transactions (status, posted_date);

create table receipts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references owners(id),
  source text not null default 'email' check (source in ('email','upload','agent','whatsapp','messenger','gchat')),
  communication_id uuid references communications(id) on delete set null,
  sender text,                                    -- who sent it (email address or contractor name)
  email_message_id text unique,                   -- Gmail message id, prevents double import
  from_address text,
  subject text,
  vendor_name text,
  vendor_id uuid references vendors(id),
  receipt_date date,
  total numeric(12,2),
  tax numeric(12,2),
  file_path text,                                 -- Supabase storage: receipts/<yyyy>/<id>.pdf
  property_id uuid references properties(id),
  unit_id uuid references units(id),
  gl_account_id uuid references gl_accounts(id),
  bank_transaction_id uuid references bank_transactions(id) on delete set null,
  status text not null default 'unmatched' check (status in ('unmatched','matched','posted','ignored')),
  notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Depreciation (27.5-year residential, 39-year commercial, straight line, mid-month)
-- ---------------------------------------------------------------------------
create table fixed_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references owners(id),
  property_id uuid references properties(id),
  description text not null,                      -- "Building", "Roof replacement 2026"
  placed_in_service date not null,
  cost_basis numeric(12,2) not null,
  recovery_years numeric(4,1) not null default 27.5,
  method text not null default 'SL-MM',
  created_at timestamptz not null default now()
);

-- Straight-line mid-month depreciation for one asset in one tax year.
create or replace function depreciation_for_year(a fixed_assets, yr int) returns numeric
language plpgsql immutable as $$
declare
  months_total numeric := a.recovery_years * 12;
  start_y int := extract(year from a.placed_in_service);
  start_m int := extract(month from a.placed_in_service);
  months_before numeric; months_this numeric; monthly numeric := a.cost_basis / months_total;
begin
  if yr < start_y then return 0; end if;
  months_before := case when yr = start_y then 0 else (12 - start_m + 0.5) + 12 * (yr - start_y - 1) end;
  months_this := case when yr = start_y then 12 - start_m + 0.5 else 12 end;
  months_this := greatest(0, least(months_this, months_total - months_before));
  return round(monthly * months_this, 2);
end $$;


-- ---------------------------------------------------------------------------
-- Reporting views
-- ---------------------------------------------------------------------------

-- Every posted line with its context. All reports read from this.
create view gl_detail with (security_invoker = true) as
select
  je.owner_id, en.name as owner_name, je.id as journal_entry_id, je.entry_date,
  extract(year from je.entry_date)::int as tax_year, je.memo as entry_memo, je.source,
  jl.id as line_id, ga.code as account_code, ga.name as account_name, ga.account_type,
  ga.schedule_e_line, ga.is_1099_reportable, jl.debit, jl.credit,
  (jl.debit - jl.credit) * gl_normal_sign(ga.account_type) as natural_amount,
  jl.property_id, p.name as property_name, jl.unit_id, jl.lease_id, jl.vendor_id,
  v.name as vendor_name, jl.memo as line_memo
from journal_lines jl
join journal_entries je on je.id = jl.journal_entry_id and je.status = 'posted'
join owners en on en.id = je.owner_id
join gl_accounts ga on ga.id = jl.gl_account_id
left join properties p on p.id = jl.property_id
left join vendors v on v.id = jl.vendor_id;

-- Trial balance by entity and year-end (filter tax_year <= N in the query).
create view trial_balance with (security_invoker = true) as
select owner_id, owner_name, account_code, account_name, account_type,
       sum(debit) as debits, sum(credit) as credits, sum(natural_amount) as balance
from gl_detail
group by 1,2,3,4,5;

-- Income and expenses by entity, property, year: the P&L and Schedule E source.
create view pnl_by_property with (security_invoker = true) as
select owner_id, owner_name, tax_year, property_id, property_name,
       account_code, account_name, account_type, schedule_e_line,
       sum(natural_amount) as amount
from gl_detail
where account_type in ('income','expense')
group by 1,2,3,4,5,6,7,8,9;

-- Schedule E (Form 1040) lines per property per year. Line 3 rents, 4 royalties, 5-19 expenses.
create view schedule_e with (security_invoker = true) as
select owner_id, owner_name, tax_year, property_id, property_name, schedule_e_line,
       sum(amount) as amount
from pnl_by_property
where schedule_e_line is not null
group by 1,2,3,4,5,6;

-- 1099-NEC: cash paid to 1099 vendors through 1099-reportable accounts. Credit card
-- payments are excluded (the card processor issues 1099-K instead).
create view vendor_1099 with (security_invoker = true) as
select d.owner_id, d.owner_name, d.tax_year, v.id as vendor_id, v.name as vendor_name,
       v.legal_name, v.tin_last4, v.w9_on_file, sum(d.natural_amount) as total_paid,
       sum(d.natural_amount) >= 600 as needs_1099
from gl_detail d
join vendors v on v.id = d.vendor_id
where v.is_1099 and d.is_1099_reportable
  and not exists (
    select 1 from journal_lines jl2
    join bank_accounts ba on ba.gl_account_id = jl2.gl_account_id and ba.kind = 'credit_card'
    where jl2.journal_entry_id = d.journal_entry_id)
group by 1,2,3,4,5,6,7,8;

-- Security deposits: what each lease's ledger says is held vs. what the GL liability says,
-- and how much cash sits in accounts flagged as holding deposits.
create view security_deposit_report with (security_invoker = true) as
select en.id as owner_id, en.name as owner_name,
  (select coalesce(sum(jl.credit - jl.debit),0)
     from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id and je.status='posted'
     join gl_accounts ga on ga.id = jl.gl_account_id and ga.subtype = 'deposits_held'
    where je.owner_id = en.id) as deposits_liability,
  (select coalesce(sum(jl.debit - jl.credit),0)
     from journal_lines jl join journal_entries je on je.id = jl.journal_entry_id and je.status='posted'
     join bank_accounts ba on ba.gl_account_id = jl.gl_account_id and ba.holds_security_deposits
    where je.owner_id = en.id) as deposit_account_cash
from owners en;

create view deposits_by_lease with (security_invoker = true) as
select p.owner_id, p.name as property_name, u.unit_number, l.id as lease_id, l.status,
       sum(jl.credit - jl.debit) as deposit_held
from journal_lines jl
join journal_entries je on je.id = jl.journal_entry_id and je.status = 'posted'
join gl_accounts ga on ga.id = jl.gl_account_id and ga.subtype = 'deposits_held'
join leases l on l.id = jl.lease_id
join units u on u.id = l.unit_id
join properties p on p.id = u.property_id
group by 1,2,3,4,5
having sum(jl.credit - jl.debit) <> 0;

-- ---------------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['gl_accounts','bank_accounts','journal_entries',
                           'journal_lines','filed_tax_years','journal_audit','bank_transactions','receipts','fixed_assets'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy staff_all on %I for all to authenticated using (is_staff()) with check (is_staff())', t);
  end loop;
end $$;
-- plaid_items holds access tokens: RLS on, no policies, so only the service role reads it.
alter table plaid_items enable row level security;

-- ---------------------------------------------------------------------------
-- Seed: chart of accounts mapped to Schedule E (2025 form line numbers)
-- ---------------------------------------------------------------------------
insert into gl_accounts (code, name, account_type, subtype, schedule_e_line, is_1099_reportable, buildium_name) values
  ('1000','Operating Bank','asset','bank',null,false,'Amkor Holdings, LLC - Operating Account'),
  ('1010','Security Deposit Bank','asset','bank',null,false,'Amkor Holdings - Deposits'),
  ('1050','Undeposited Funds','asset','undeposited',null,false,'Undeposited Funds'),
  ('1100','Tenant Receivables','asset','ar',null,false,'Accounts Receivable'),
  ('1110','Housing Agency Receivables','asset','ar',null,false,'Agency Receivables'),
  ('1500','Buildings','asset','fixed_asset',null,false,null),
  ('1510','Improvements','asset','fixed_asset',null,false,null),
  ('1520','Land','asset','fixed_asset',null,false,null),
  ('1590','Accumulated Depreciation','asset','contra_asset',null,false,null),
  ('2000','Accounts Payable','liability','ap',null,false,null),
  ('2100','Credit Cards','liability','credit_card',null,false,null),
  ('2200','Security Deposits Held','liability','deposits_held',null,false,'Security Deposit Liability'),
  ('2210','Prepaid Rent','liability','prepaid',null,false,'Prepayments'),
  ('2300','Mortgages Payable','liability','loan',null,false,null),
  ('3000','Opening Balance Equity','equity',null,null,false,'Opening Balance Equity'),
  ('3050','Retained Earnings','equity',null,null,false,'Retained Earnings'),
  ('3100','Owner Contributions','equity',null,null,false,null),
  ('3200','Owner Distributions','equity',null,null,false,null),
  ('4000','Rent Income','income',null,'3',false,'Rent Income'),
  ('4010','Housing Assistance (HAP) Income','income',null,'3',false,'Affordable Housing Income'),
  ('4100','Late Fee Income','income',null,'3',false,'Late Fee Income'),
  ('4110','NSF Fee Income','income',null,'3',false,'NSF Fee Income'),
  ('4120','Convenience Fee Income','income',null,'3',false,'Convenience Fee'),
  ('4200','Utility Reimbursement Income','income',null,'3',false,'Utility Income'),
  ('4210','Water Fee Income','income',null,'3',false,'Water Fees'),
  ('4300','Repairs & Damages Charged to Tenants','income',null,'3',false,'Repairs Income'),
  ('4310','Cleaning & Maintenance Charged to Tenants','income',null,'3',false,'Cleaning and Maint Income'),
  ('4320','Pet Fee Income','income',null,'3',false,'Pet Fee'),
  ('4400','Court Cost Recovery','income',null,'3',false,'Court fees'),
  ('4900','Other Income','income',null,'3',false,'Other Income'),
  ('5000','Advertising','expense',null,'5',false,null),
  ('5010','Auto & Travel','expense',null,'6',false,null),
  ('5020','Cleaning & Maintenance','expense',null,'7',true,'Cleaning and Maintenance'),
  ('5030','Commissions','expense',null,'8',true,null),
  ('5040','Insurance','expense',null,'9',false,null),
  ('5050','Legal & Professional Fees','expense',null,'10',true,null),
  ('5055','Court & Eviction Costs','expense',null,'10',false,null),
  ('5060','Management Fees','expense',null,'11',true,null),
  ('5070','Mortgage Interest','expense',null,'12',false,null),
  ('5080','Other Interest','expense',null,'13',false,null),
  ('5090','Repairs','expense',null,'14',true,'Repairs'),
  ('5100','Supplies','expense',null,'15',false,null),
  ('5110','Property Taxes','expense',null,'16',false,null),
  ('5120','Utilities','expense',null,'17',false,'Utilities'),
  ('5130','Depreciation','expense',null,'18',false,null),
  ('5190','Other Expenses (software, bank fees, licenses)','expense',null,'19',false,null);

-- Private storage bucket for receipt files (Supabase only; skipped where storage isn't installed).
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false)
    on conflict (id) do nothing;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- More write-off categories (the usual rental deductions), each mapped to Schedule E.
-- Big-ticket items that last more than a year (roof, HVAC, flooring for a whole unit) go to
-- the capital accounts instead and are depreciated; the CPA decides the borderline ones.
-- ---------------------------------------------------------------------------
insert into gl_accounts (code, name, account_type, subtype, schedule_e_line, is_1099_reportable) values
  ('1530','Appliances & Equipment (capital)','asset','fixed_asset',null,false),
  ('1540','Manufactured Homes (capital)','asset','fixed_asset',null,false),
  ('3300','Personal / Not Business','equity',null,null,false),
  ('5001','Listing & Marketing','expense',null,'5',false),
  ('5011','Mileage (business use of vehicle)','expense',null,'6',false),
  ('5012','Travel to Properties (lodging, airfare)','expense',null,'6',false),
  ('5021','Landscaping & Lawn Care','expense',null,'7',true),
  ('5022','Pest Control','expense',null,'7',true),
  ('5023','Turnover Cleaning','expense',null,'7',true),
  ('5041','Liability / Umbrella Insurance','expense',null,'9',false),
  ('5051','Accounting & Tax Preparation','expense',null,'10',true),
  ('5052','Attorney Fees','expense',null,'10',true),
  ('5091','Contractor Labor','expense',null,'14',true),
  ('5092','Plumbing Repairs','expense',null,'14',true),
  ('5093','Electrical Repairs','expense',null,'14',true),
  ('5094','HVAC Repairs','expense',null,'14',true),
  ('5095','Appliance Repairs','expense',null,'14',true),
  ('5096','Repair Materials (Home Depot, Lowe''s)','expense',null,'14',false),
  ('5101','Tools & Small Equipment','expense',null,'15',false),
  ('5102','Cleaning Supplies','expense',null,'15',false),
  ('5103','Office Supplies & Postage','expense',null,'15',false),
  ('5121','Electric','expense',null,'17',false),
  ('5122','Water & Sewer','expense',null,'17',false),
  ('5123','Gas / Propane','expense',null,'17',false),
  ('5124','Trash Service','expense',null,'17',false),
  ('5125','Internet & Phone','expense',null,'17',false),
  ('5191','Bank & Card Fees','expense',null,'19',false),
  ('5192','Software & Subscriptions','expense',null,'19',false),
  ('5193','Business Phone (Quo)','expense',null,'19',false),
  ('5194','Tenant Screening','expense',null,'19',false),
  ('5195','Licenses & Permits','expense',null,'19',false),
  ('5196','Lot Rent / HOA Dues','expense',null,'19',false),
  ('5197','Education & Training','expense',null,'19',false),
  ('5198','Meals (business, 50%)','expense',null,'19',false);

-- Card payment from checking, transfers, owner draws: not expenses.
update gl_accounts set name = 'Owner Draws (not deductible)' where code = '3200';

-- ---------------------------------------------------------------------------
-- Brook (bookkeeping agent) asks Eric through the existing Needs-attention queue
-- (attention_items, agent = 'Brook'). These columns let an item carry an approve/deny
-- decision; "Always do this" turns the decision into a vendor rule.
-- ---------------------------------------------------------------------------
alter table attention_items
  add column if not exists kind text,                                  -- categorize | receipt | new_category | question | fyi
  add column if not exists bank_transaction_id uuid references bank_transactions(id) on delete cascade,
  add column if not exists receipt_id uuid references receipts(id) on delete cascade,
  add column if not exists recommended_gl_account_id uuid references gl_accounts(id),
  add column if not exists recommended_unit_id uuid references units(id),
  add column if not exists recommended_vendor_name text,
  add column if not exists decided_gl_account_id uuid references gl_accounts(id),
  add column if not exists decision text check (decision in ('approved','denied','edited','answered')),
  add column if not exists make_rule boolean not null default false;
create unique index if not exists attention_one_open_tx on attention_items (bank_transaction_id) where status = 'open' and bank_transaction_id is not null;
create unique index if not exists attention_one_open_receipt on attention_items (receipt_id) where status = 'open' and receipt_id is not null;

-- ---------------------------------------------------------------------------
-- Contractor messaging channels (WhatsApp first; Messenger and Google Chat next).
-- ---------------------------------------------------------------------------
alter table communications drop constraint if exists communications_channel_check;
alter table communications add constraint communications_channel_check
  check (channel in ('sms','call','voicemail','email','webchat','note','whatsapp','messenger','gchat'));
alter table vendors add column if not exists whatsapp text;   -- digits, e.g. 18285550101
