-- Increase bank accounts, Stripe fees and autopay, security deposit trust, and app settings.
--
-- Money flow:
--   * Stripe (card and ACH from the tenant portal, including autopay) pays out to the Increase Operating account.
--   * Every unit has two Increase account numbers: a rent number (Operating account) and a deposit number
--     (Deposit Trust account). Money sent to either one (Western Union, bank transfer, instant payment, wire) posts
--     to the unit's active lease on its own.
--   * The security deposit part of every payment ends up in the Deposit Trust account. When a deposit is paid
--     somewhere else (Stripe, or a rent number), the app moves that part from Operating to Deposit Trust with an
--     Increase account transfer. If the payment is later returned, the transfer is reversed.

-- App settings (API keys, account ids, fees). Secret values are encrypted by the app before they are stored.
-- No policies: only server code using the service role can read or write this table.
create table app_settings (
  key text primary key,
  value text not null,
  encrypted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table app_settings enable row level security;

-- Two Increase account numbers per unit: rent and deposit. Accounts from before Increase (Truliant, on the Plaid
-- feed) become 'legacy' so they keep working until they're closed, and linking Increase numbers never replaces them.
alter table deposit_accounts add column kind text not null default 'rent' check (kind in ('rent','deposit','legacy'));
update deposit_accounts set kind = 'legacy';
alter table deposit_accounts drop constraint deposit_accounts_unit_id_key;
alter table deposit_accounts add constraint deposit_accounts_unit_kind_key unique (unit_id, kind);
alter table deposit_accounts add column increase_account_number_id text unique;
alter table deposit_accounts add column increase_account_id text;
alter table deposit_accounts alter column institution set default 'Increase Bank';

-- Security deposits collected before this system went live (in Buildium or by hand). Existing leases are assumed
-- to have their deposit already, so the next rent payment isn't mistaken for the deposit. Staff can change it
-- on the lease page.
alter table leases add column deposit_received_offline numeric(10,2) not null default 0;
update leases set deposit_received_offline = security_deposit;

-- Payments: new methods, the card fee (kept off the tenant ledger), the security deposit part, and where the
-- money landed.
alter table payments drop constraint payments_method_check;
alter table payments add constraint payments_method_check check (method in (
  'card','ach','cash','money_order','cashiers_check','branch_deposit',
  'bank_transfer',   -- ACH or real-time payment sent to a unit's Increase number (Western Union, online banking)
  'wire',
  'check'            -- reserved for checks mailed to an Increase lockbox (not handled yet)
));
alter table payments add column fee_amount numeric(10,2) not null default 0 check (fee_amount >= 0);
alter table payments add column deposit_portion numeric(10,2) not null default 0 check (deposit_portion >= 0);
-- operating or trust: the Increase account the money first reached. Null for Stripe until the payout lands.
alter table payments add column landed_account text check (landed_account in ('operating','trust'));
alter table payments add column stripe_payout_id text;
alter table payments add column increase_object_id text unique;  -- the inbound transfer or check deposit
alter table payments add column failure_reason text;
-- The PaymentIntent's last known status. Only 'processing' bank payments are treated as on their way.
alter table payments add column stripe_status text;
-- Set when a disputed payment is won and put back on the ledger.
alter table payments add column reinstated_entry_id uuid references ledger_entries(id);
alter table payments add column autopay_id uuid;
create index payments_payout on payments (stripe_payout_id);

-- Moves of security deposit money between Operating and Deposit Trust.
-- amount > 0: Operating to Deposit Trust. amount < 0: Deposit Trust back to Operating.
create table trust_transfers (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references payments(id),
  amount numeric(10,2) not null check (amount <> 0),
  idempotency_key text not null unique,
  increase_transfer_id text unique,
  status text not null default 'pending' check (status in ('pending','complete','failed')),
  error text,
  created_at timestamptz not null default now()
);
create index trust_transfers_payment on trust_transfers (payment_id);
alter table trust_transfers enable row level security;
create policy "staff all" on trust_transfers for all using (is_staff()) with check (is_staff());

-- Every incoming transfer or check on the Increase accounts, and what the app did with it.
--   posted    put on the unit's lease as a payment
--   pending   seen, waiting for the bank to settle it
--   returned  declined or returned after posting; the payment was taken back off the ledger
--   unlinked  the account number isn't linked to a unit yet, or the unit has no single active lease
--   payout    a Stripe payout or another transfer that isn't a tenant payment; recorded only
--   error     something else went wrong; the reason is in error
create table increase_inbound (
  id uuid primary key default gen_random_uuid(),
  increase_object_id text not null unique,
  object_type text not null,
  account_id text,
  account_number_id text,
  amount numeric(10,2) not null,
  description text,
  status text not null check (status in ('posted','pending','returned','unlinked','payout','error')),
  payment_id uuid references payments(id),
  error text,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index increase_inbound_status on increase_inbound (status, received_at);
alter table increase_inbound enable row level security;
create policy "staff all" on increase_inbound for all using (is_staff()) with check (is_staff());

-- Autopay: one active enrollment per lease. Charged on day_of_month with the saved payment method.
create table autopay_enrollments (
  id uuid primary key default gen_random_uuid(),
  lease_id uuid not null references leases(id),
  person_id uuid not null references people(id),
  stripe_payment_method_id text not null,
  setup_intent_id text unique,       -- a retried webhook can't bring back a canceled enrollment
  method_type text not null check (method_type in ('card','us_bank_account')),
  card_funding text,                 -- credit, debit, prepaid, unknown. Only credit cards pay the card fee.
  label text not null,               -- e.g. "Visa ending 4242" or "Truist ending 6789"
  day_of_month int not null default 1 check (day_of_month between 1 and 28),
  amount_mode text not null default 'balance' check (amount_mode in ('balance','fixed')),
  fixed_amount numeric(10,2),
  active boolean not null default true,
  last_run_on date,
  last_error text,
  created_at timestamptz not null default now(),
  canceled_at timestamptz
);
create unique index autopay_one_active_per_lease on autopay_enrollments (lease_id) where active;
alter table autopay_enrollments enable row level security;
create policy "staff all" on autopay_enrollments for all using (is_staff()) with check (is_staff());
create policy "tenant reads own autopay" on autopay_enrollments
  for select using (lease_id in (select lease_id from lease_people where person_id = current_person_id()));

alter table payments add constraint payments_autopay_fk foreign key (autopay_id) references autopay_enrollments(id);

-- Security deposit still owed on a lease: the lease's deposit, less what was collected before go-live, less the
-- deposit part of every successful payment.
create or replace function deposit_owed(p_lease_id uuid, p_exclude_payment uuid default null)
returns numeric language sql stable set search_path = public as $$
  select greatest(0,
    l.security_deposit - l.deposit_received_offline
    - coalesce((select sum(deposit_portion) from payments
                where lease_id = l.id and status = 'succeeded'
                  and (p_exclude_payment is null or id <> p_exclude_payment)), 0))
  from leases l where l.id = p_lease_id;
$$;

-- Marks a payment succeeded, works out its security deposit part, and posts it to the ledger, in one transaction.
-- The payment covers any unpaid security deposit first, then everything else. Only money that reaches Increase
-- (Stripe payouts and transfers to a unit's numbers) gets a deposit part, because only that money can be moved to the
-- Deposit Trust account; staff record other deposits on the lease page. A payment marked failed can still be posted:
-- callers only do that when Stripe or the bank reports it succeeded (for example after a timeout).
-- Safe to call twice (webhooks retry): the second call returns the existing ledger entry.
create or replace function post_payment(p_payment_id uuid, p_entry_date date, p_description text)
returns uuid language plpgsql set search_path = public as $$
declare
  p payments;
  entry_id uuid;
  owed numeric;
begin
  select * into p from payments where id = p_payment_id for update;
  if not found then raise exception 'payment % not found', p_payment_id; end if;
  if p.status not in ('pending','failed') then
    return p.ledger_entry_id;
  end if;

  -- One posting at a time per lease, so two payments can't both claim the same unpaid deposit.
  perform 1 from leases where id = p.lease_id for update;
  owed := deposit_owed(p.lease_id, p.id);

  update payments set
    status = 'succeeded',
    failure_reason = null,
    received_date = coalesce(received_date, p_entry_date),
    deposit_portion = case when method in ('card','ach','bank_transfer','wire') then least(amount, owed) else 0 end
  where id = p.id
  returning * into p;

  insert into ledger_entries (lease_id, entry_date, entry_type, description, amount)
  values (p.lease_id, p_entry_date, 'payment', p_description, -p.amount)
  returning id into entry_id;

  update payments set ledger_entry_id = entry_id where id = p.id;
  return entry_id;
end $$;

-- Puts a returned payment back on the ledger (a card dispute that was won). Safe to call twice.
create or replace function reinstate_payment(p_payment_id uuid, p_entry_date date, p_description text)
returns uuid language plpgsql set search_path = public as $$
declare
  p payments;
  entry_id uuid;
begin
  update payments set status = 'succeeded'
  where id = p_payment_id and status = 'returned' and reinstated_entry_id is null
  returning * into p;
  if not found then
    select reinstated_entry_id into entry_id from payments where id = p_payment_id;
    return entry_id;
  end if;

  insert into ledger_entries (lease_id, entry_date, entry_type, description, amount, reverses_entry_id)
  values (p.lease_id, p_entry_date, 'adjustment', p_description, -p.amount, p.reversal_entry_id)
  returning id into entry_id;

  update payments set reinstated_entry_id = entry_id where id = p.id;
  return entry_id;
end $$;

-- Monthly rent charges, posted on the 1st by the daily job when "Post rent charges" is on in Settings.
-- One row per lease per month, so a month can never be charged twice.
create table rent_postings (
  lease_id uuid not null references leases(id),
  period date not null,               -- first day of the month
  ledger_entry_id uuid not null references ledger_entries(id),
  created_at timestamptz not null default now(),
  primary key (lease_id, period)
);
alter table rent_postings enable row level security;
create policy "staff all" on rent_postings for all using (is_staff()) with check (is_staff());

-- Charges a month's rent to every lease that is active on the 1st. Returns how many leases were charged.
-- Leases that start after the 1st are left for a prorated move-in charge entered by staff.
create or replace function post_monthly_rent(p_period date)
returns int language plpgsql set search_path = public as $$
declare
  l record;
  entry_id uuid;
  n int := 0;
begin
  if extract(day from p_period) <> 1 then raise exception 'period must be the first day of a month'; end if;
  for l in
    select id, monthly_rent from leases
    where status = 'active' and start_date <= p_period and (end_date is null or end_date >= p_period)
      and monthly_rent > 0
      and not exists (select 1 from rent_postings r where r.lease_id = leases.id and r.period = p_period)
  loop
    insert into ledger_entries (lease_id, entry_date, entry_type, description, amount)
    values (l.id, p_period, 'charge', 'Rent for ' || to_char(p_period, 'FMMonth YYYY'), l.monthly_rent)
    returning id into entry_id;
    insert into rent_postings (lease_id, period, ledger_entry_id) values (l.id, p_period, entry_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Routing number shown to tenants next to their account numbers.
alter table deposit_accounts add column routing_number text;
