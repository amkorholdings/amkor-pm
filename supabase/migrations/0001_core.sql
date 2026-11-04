-- AmkorOS Property Manager — core schema
-- Properties, units, tenants, leases, charges, payments, credits, ledger.
-- Target: Supabase (Postgres 15+). Money is numeric(12,2); positive amounts only.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- People & access
-- ---------------------------------------------------------------------------
create table owners (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  email       text,
  phone       text,
  notes       text,
  buildium_id text unique,
  created_at  timestamptz not null default now()
);

create table tenants (
  id                 uuid primary key default gen_random_uuid(),
  first_name         text not null,
  last_name          text not null default '',
  email              text,
  phone              text,
  alt_phone          text,
  preferred_language text not null default 'en',      -- agents speak English unless this says otherwise
  notes              text,
  buildium_id        text unique,
  created_at         timestamptz not null default now()
);
create index tenants_name_idx  on tenants (lower(last_name), lower(first_name));
create index tenants_phone_idx on tenants (phone);
create index tenants_email_idx on tenants (lower(email));

-- One row per login (Supabase auth.users). Role decides what they can see.
create table profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  role       text not null default 'tenant' check (role in ('manager','staff','tenant','owner')),
  full_name  text,
  tenant_id  uuid references tenants(id) on delete set null,
  owner_id   uuid references owners(id)  on delete set null,
  created_at timestamptz not null default now()
);

-- Keys for AmkorOS agents / Make.com. Only the SHA-256 hash is stored.
create table api_keys (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,                 -- e.g. 'Collin', 'Leah', 'Make'
  key_hash     text not null unique,
  scopes       text[] not null default '{read}',  -- 'read', 'write'
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

-- ---------------------------------------------------------------------------
-- Portfolio
-- ---------------------------------------------------------------------------
create table properties (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  property_type text not null default 'mobile_home_community'
                check (property_type in ('mobile_home_community','single_family','multifamily','commercial','other')),
  address_line1 text,
  city          text,
  state         text,
  zip           text,
  owner_id      uuid references owners(id),
  description   text,                          -- shared listing copy
  notes         text,
  buildium_id   text unique,
  created_at    timestamptz not null default now()
);

create table units (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references properties(id) on delete cascade,
  unit_number     text not null,
  address_line1   text,                         -- full street address if different from property
  beds            numeric(3,1),
  baths           numeric(3,1),
  sqft            integer,
  year_built      integer,
  market_rent     numeric(12,2),
  deposit         numeric(12,2),
  status          text not null default 'vacant'
                  check (status in ('vacant','occupied','rehab','off_market','sold')),
  for_sale_price  numeric(12,2),
  lot_rent        numeric(12,2),
  description     text,                         -- unit listing copy
  accessibility   text,
  buildium_id     text unique,
  created_at      timestamptz not null default now(),
  unique (property_id, unit_number)
);

-- ---------------------------------------------------------------------------
-- Leases
-- ---------------------------------------------------------------------------
create table leases (
  id              uuid primary key default gen_random_uuid(),
  unit_id         uuid not null references units(id),
  status          text not null default 'active'
                  check (status in ('draft','active','eviction','ended')),
  start_date      date not null,
  end_date        date,                          -- null = month-to-month
  move_in_date    date,
  move_out_date   date,
  rent_amount     numeric(12,2) not null check (rent_amount >= 0),
  rent_due_day    smallint not null default 1 check (rent_due_day between 1 and 28),
  deposit_amount  numeric(12,2) not null default 0,
  grace_days      smallint not null default 5,
  late_fee_type   text not null default 'flat' check (late_fee_type in ('none','flat','percent')),
  late_fee_amount numeric(12,2) not null default 0,  -- dollars, or percent of the rent charge
  notes           text,
  buildium_id     text unique,
  created_at      timestamptz not null default now()
);
create index leases_unit_idx on leases (unit_id);
-- At most one live lease per unit.
create unique index leases_one_live_per_unit on leases (unit_id) where status in ('active','eviction');

create table lease_tenants (
  lease_id   uuid not null references leases(id) on delete cascade,
  tenant_id  uuid not null references tenants(id) on delete cascade,
  is_primary boolean not null default false,
  primary key (lease_id, tenant_id)
);
create index lease_tenants_tenant_idx on lease_tenants (tenant_id);

-- ---------------------------------------------------------------------------
-- Money
-- ---------------------------------------------------------------------------
create table charge_categories (
  code        text primary key,
  label       text not null,
  apply_order smallint not null default 50     -- lower = paid first when dates tie
);
insert into charge_categories (code, label, apply_order) values
  ('DEPOSIT',   'Security deposit',      10),
  ('RENT',      'Rent',                  20),
  ('LOT_RENT',  'Lot rent',              20),
  ('PET_RENT',  'Pet rent',              30),
  ('PET_FEE',   'Pet fee',               30),
  ('UTILITY',   'Utilities',             40),
  ('LATE_FEE',  'Late fee',              60),
  ('NSF_FEE',   'Returned payment fee',  60),
  ('COURT_FEE', 'Court / filing fees',   70),
  ('MAINT',     'Maintenance / damages', 50),
  ('OTHER',     'Other',                 90);

create table recurring_charges (
  id           uuid primary key default gen_random_uuid(),
  lease_id     uuid not null references leases(id) on delete cascade,
  category     text not null references charge_categories(code),
  description  text not null,
  amount       numeric(12,2) not null check (amount > 0),
  day_of_month smallint not null default 1 check (day_of_month between 1 and 28),
  start_date   date not null,
  end_date     date,
  created_at   timestamptz not null default now()
);

create table charges (
  id                  uuid primary key default gen_random_uuid(),
  lease_id            uuid not null references leases(id) on delete cascade,
  category            text not null references charge_categories(code),
  description         text not null,
  amount              numeric(12,2) not null check (amount > 0),
  due_date            date not null,
  recurring_charge_id uuid references recurring_charges(id) on delete set null,
  related_charge_id   uuid references charges(id),     -- e.g. late fee -> the rent charge it penalizes
  source              text not null default 'manual',   -- manual | recurring | late_fee | import | agent:<name>
  voided_at           timestamptz,
  void_reason         text,
  created_at          timestamptz not null default now()
);
create index charges_lease_idx on charges (lease_id, due_date);
-- Makes recurring posting idempotent: one charge per recurring rule per due date.
create unique index charges_recurring_once on charges (recurring_charge_id, due_date) where recurring_charge_id is not null;
-- One late fee per rent charge.
create unique index charges_late_fee_once on charges (related_charge_id) where category = 'LATE_FEE' and voided_at is null;

create table payments (
  id                       uuid primary key default gen_random_uuid(),
  lease_id                 uuid not null references leases(id) on delete cascade,
  tenant_id                uuid references tenants(id),
  amount                   numeric(12,2) not null check (amount > 0),
  payment_date             date not null default current_date,
  method                   text not null default 'other'
                           check (method in ('ach','card','cash','money_order','check','cashapp','zelle','voucher','other')),
  reference                text,                         -- check #, money order #, deposit slip, etc.
  stripe_payment_intent_id text unique,
  processor_fee            numeric(12,2) not null default 0,  -- paid by the payer; informational
  notes                    text,
  source                   text not null default 'manual',
  returned_at              timestamptz,                  -- NSF / chargeback
  voided_at                timestamptz,                  -- entered in error
  void_reason              text,
  created_at               timestamptz not null default now()
);
create index payments_lease_idx on payments (lease_id, payment_date);

create table credits (
  id          uuid primary key default gen_random_uuid(),
  lease_id    uuid not null references leases(id) on delete cascade,
  category    text not null references charge_categories(code),
  description text not null,                 -- e.g. 'Handyman program — 6 hrs'
  amount      numeric(12,2) not null check (amount > 0),
  credit_date date not null default current_date,
  source      text not null default 'manual',
  voided_at   timestamptz,
  void_reason text,
  created_at  timestamptz not null default now()
);
create index credits_lease_idx on credits (lease_id, credit_date);

-- How payments/credits were applied to charges. Fully rebuilt by reallocate_lease().
create table allocations (
  id         uuid primary key default gen_random_uuid(),
  lease_id   uuid not null references leases(id) on delete cascade,
  charge_id  uuid not null references charges(id) on delete cascade,
  payment_id uuid references payments(id) on delete cascade,
  credit_id  uuid references credits(id)  on delete cascade,
  amount     numeric(12,2) not null check (amount > 0),
  check ((payment_id is null) <> (credit_id is null))
);
create index allocations_charge_idx on allocations (charge_id);
create index allocations_lease_idx  on allocations (lease_id);

create table audit_log (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  actor     text not null,          -- user email, 'agent:Collin', 'system'
  action    text not null,
  entity    text,
  entity_id uuid,
  data      jsonb
);

-- ---------------------------------------------------------------------------
-- Allocation: oldest charge first (category apply_order breaks ties),
-- oldest payment/credit first. Deterministic, so it can always be rebuilt.
-- ---------------------------------------------------------------------------
create or replace function reallocate_lease(p_lease uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  src record;
  chg record;
  remaining numeric(12,2);
  open_amt  numeric(12,2);
  take      numeric(12,2);
begin
  delete from allocations where lease_id = p_lease;

  for src in
    select 'p' as kind, p.id, p.amount, p.payment_date as d, p.created_at
      from payments p where p.lease_id = p_lease and p.voided_at is null and p.returned_at is null
    union all
    select 'c', c.id, c.amount, c.credit_date, c.created_at
      from credits c where c.lease_id = p_lease and c.voided_at is null
    order by d, created_at
  loop
    remaining := src.amount;
    for chg in
      select ch.id, ch.amount
        from charges ch join charge_categories cc on cc.code = ch.category
       where ch.lease_id = p_lease and ch.voided_at is null
       order by ch.due_date, cc.apply_order, ch.created_at
    loop
      exit when remaining <= 0;
      select chg.amount - coalesce(sum(a.amount), 0) into open_amt
        from allocations a where a.charge_id = chg.id;
      continue when open_amt <= 0;
      take := least(open_amt, remaining);
      insert into allocations (lease_id, charge_id, payment_id, credit_id, amount)
      values (p_lease, chg.id,
              case when src.kind = 'p' then src.id end,
              case when src.kind = 'c' then src.id end,
              take);
      remaining := remaining - take;
    end loop;
    -- Anything left over stays as unallocated prepayment (shows as a negative balance).
  end loop;
end $$;

create or replace function trg_reallocate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform reallocate_lease(old.lease_id);
    return old;
  end if;
  perform reallocate_lease(new.lease_id);
  if tg_op = 'UPDATE' and old.lease_id <> new.lease_id then
    perform reallocate_lease(old.lease_id);
  end if;
  return new;
end $$;

create trigger charges_reallocate  after insert or update or delete on charges  for each row execute function trg_reallocate();
create trigger payments_reallocate after insert or update or delete on payments for each row execute function trg_reallocate();
create trigger credits_reallocate  after insert or update or delete on credits  for each row execute function trg_reallocate();

-- ---------------------------------------------------------------------------
-- Ledger & balances
-- ---------------------------------------------------------------------------
create or replace view ledger_entries with (security_invoker = true) as
select ch.lease_id, ch.due_date as entry_date, 'charge'::text as kind, ch.id, ch.category,
       ch.description, ch.amount as debit, 0::numeric(12,2) as credit, ch.created_at
  from charges ch where ch.voided_at is null
union all
select p.lease_id, p.payment_date, 'payment', p.id, null,
       'Payment — ' || p.method || coalesce(' #' || p.reference, ''), 0, p.amount, p.created_at
  from payments p where p.voided_at is null
union all
select p.lease_id, (p.returned_at at time zone 'America/New_York')::date, 'returned_payment', p.id, null,
       'Returned payment — ' || p.method || coalesce(' #' || p.reference, ''), p.amount, 0, p.returned_at
  from payments p where p.voided_at is null and p.returned_at is not null
union all
select c.lease_id, c.credit_date, 'credit', c.id, c.category, c.description, 0, c.amount, c.created_at
  from credits c where c.voided_at is null;

create or replace view ledger with (security_invoker = true) as
select e.*,
       sum(e.debit - e.credit) over (partition by e.lease_id
                                     order by e.entry_date, e.created_at, e.id
                                     rows unbounded preceding) as balance
  from ledger_entries e;

create or replace view open_charges with (security_invoker = true) as
select ch.id, ch.lease_id, ch.category, ch.description, ch.due_date, ch.amount,
       ch.amount - coalesce(sum(a.amount), 0) as open_amount
  from charges ch
  left join allocations a on a.charge_id = ch.id
 where ch.voided_at is null
 group by ch.id
having ch.amount - coalesce(sum(a.amount), 0) > 0;

create or replace view lease_balances with (security_invoker = true) as
select l.id as lease_id, l.unit_id, l.status,
       coalesce((select sum(debit - credit) from ledger_entries e where e.lease_id = l.id), 0) as balance,
       coalesce((select sum(open_amount) from open_charges o where o.lease_id = l.id and o.due_date <= current_date), 0) as past_due,
       (select min(due_date) from open_charges o where o.lease_id = l.id and o.due_date <= current_date) as oldest_unpaid_due,
       coalesce((select sum(open_amount) from open_charges o where o.lease_id = l.id and current_date - o.due_date between 0 and 30), 0)  as aging_0_30,
       coalesce((select sum(open_amount) from open_charges o where o.lease_id = l.id and current_date - o.due_date between 31 and 60), 0) as aging_31_60,
       coalesce((select sum(open_amount) from open_charges o where o.lease_id = l.id and current_date - o.due_date between 61 and 90), 0) as aging_61_90,
       coalesce((select sum(open_amount) from open_charges o where o.lease_id = l.id and current_date - o.due_date > 90), 0)            as aging_90_plus,
       (select max(payment_date) from payments p where p.lease_id = l.id and p.voided_at is null and p.returned_at is null) as last_payment_date
  from leases l;

create or replace view rent_roll with (security_invoker = true) as
select p.id as property_id, p.name as property_name,
       u.id as unit_id, u.unit_number, u.status as unit_status, u.beds, u.baths, u.market_rent,
       l.id as lease_id, l.status as lease_status, l.start_date, l.end_date, l.rent_amount,
       (select string_agg(t.first_name || ' ' || t.last_name, ', ' order by lt.is_primary desc, t.last_name)
          from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as tenant_names,
       b.balance, b.past_due, b.oldest_unpaid_due, b.last_payment_date
  from units u
  join properties p on p.id = u.property_id
  left join leases l on l.unit_id = u.id and l.status in ('active','eviction')
  left join lease_balances b on b.lease_id = l.id;

-- ---------------------------------------------------------------------------
-- Scheduled jobs (called daily by /api/cron/daily)
-- ---------------------------------------------------------------------------
-- Post every recurring charge whose due date is on or before as_of + days_ahead.
create or replace function post_recurring_charges(p_as_of date default current_date, p_days_ahead int default 0)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into charges (lease_id, category, description, amount, due_date, recurring_charge_id, source)
  select rc.lease_id, rc.category,
         rc.description || ' — ' || to_char(d.due, 'Mon YYYY'),
         rc.amount, d.due, rc.id, 'recurring'
    from recurring_charges rc
    join leases l on l.id = rc.lease_id and l.status in ('active','eviction')
    cross join lateral (
      select make_date(extract(year from m)::int, extract(month from m)::int, rc.day_of_month) as due
        from generate_series(date_trunc('month', rc.start_date),
                             date_trunc('month', p_as_of + p_days_ahead), interval '1 month') m
    ) d
   where d.due >= rc.start_date
     and d.due <= p_as_of + p_days_ahead
     and (rc.end_date is null or d.due <= rc.end_date)
     and (l.end_date is null or d.due <= l.end_date or l.status = 'eviction')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Late fee once per rent charge still open after the grace period.
create or replace function assess_late_fees(p_as_of date default current_date)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into charges (lease_id, category, description, amount, due_date, related_charge_id, source)
  select o.lease_id, 'LATE_FEE', 'Late fee — ' || o.description,
         case l.late_fee_type when 'flat' then l.late_fee_amount
                              else round(o.amount * l.late_fee_amount / 100, 2) end,
         p_as_of, o.id, 'late_fee'
    from open_charges o
    join leases l on l.id = o.lease_id
   where o.category in ('RENT','LOT_RENT')
     and l.status in ('active','eviction')
     and l.late_fee_type <> 'none' and l.late_fee_amount > 0
     and o.due_date + l.grace_days < p_as_of
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- When a lease is created with rent, add its monthly rent rule automatically.
create or replace function trg_lease_rent_rule() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rent_amount > 0 then
    insert into recurring_charges (lease_id, category, description, amount, day_of_month, start_date, end_date)
    values (new.id, 'RENT', 'Rent', new.rent_amount, new.rent_due_day, new.start_date, new.end_date);
  end if;
  update units set status = 'occupied' where id = new.unit_id and new.status in ('active','eviction');
  return new;
end $$;
create trigger leases_rent_rule after insert on leases for each row execute function trg_lease_rent_rule();

-- ---------------------------------------------------------------------------
-- Row-level security
-- Staff (manager/staff) see everything. Tenants see only their own leases.
-- Agents use the service-role key server-side, which bypasses RLS.
-- ---------------------------------------------------------------------------
create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('manager','staff'));
$$;

create or replace function my_lease_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select lt.lease_id from lease_tenants lt
    join profiles pr on pr.tenant_id = lt.tenant_id
   where pr.id = auth.uid();
$$;

do $$
declare t text;
begin
  foreach t in array array['owners','tenants','profiles','api_keys','properties','units','leases','lease_tenants',
                           'charge_categories','recurring_charges','charges','payments','credits','allocations','audit_log']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy staff_all on %I for all to authenticated using (is_staff()) with check (is_staff())', t);
  end loop;
end $$;

create policy own_profile    on profiles      for select to authenticated using (id = auth.uid());
create policy categories_read on charge_categories for select to authenticated using (true);
create policy tenant_self    on tenants       for select to authenticated using (id in (select tenant_id from profiles where id = auth.uid()));
create policy tenant_leases  on leases        for select to authenticated using (id in (select my_lease_ids()));
create policy tenant_lt      on lease_tenants for select to authenticated using (lease_id in (select my_lease_ids()));
create policy tenant_units   on units         for select to authenticated using (id in (select unit_id from leases where id in (select my_lease_ids())));
create policy tenant_props   on properties    for select to authenticated using (id in (select u.property_id from units u join leases l on l.unit_id = u.id where l.id in (select my_lease_ids())));
create policy tenant_charges on charges       for select to authenticated using (lease_id in (select my_lease_ids()));
create policy tenant_pay     on payments      for select to authenticated using (lease_id in (select my_lease_ids()));
create policy tenant_credits on credits       for select to authenticated using (lease_id in (select my_lease_ids()));
create policy tenant_alloc   on allocations   for select to authenticated using (lease_id in (select my_lease_ids()));

-- New sign-ups get a profile. The first user to sign up becomes the manager.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email),
          case when exists (select 1 from profiles) then 'tenant' else 'manager' end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();
