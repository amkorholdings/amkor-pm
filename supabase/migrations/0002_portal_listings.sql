-- AmkorOS Property Manager — tenant portal, Stripe payments, listings & syndication feeds

-- ---------------------------------------------------------------------------
-- Company / listing settings (single row, id = 1)
-- ---------------------------------------------------------------------------
create table settings (
  id                     int primary key default 1 check (id = 1),
  company_name           text not null default 'Amkor Holdings, LLC',
  company_city           text not null default 'Charlotte',
  company_state          text not null default 'NC',
  website                text not null default 'https://amkorholdings.com',
  contact_name           text not null default 'Amkor Holdings Leasing',
  contact_email          text not null default '',
  contact_phone          text not null default '',          -- digits only in feeds
  apply_url              text not null default 'https://rentbutter.com/apply/amkorholdings',
  income_form_url        text not null default '',
  listing_footer         text not null default 'Hablo Español. Find all of our available homes and our phone number by Googling "Amkor Holdings available homes".',
  default_lease_term     text not null default '12 Months', -- Zillow: contactForDetails | monthly | "n Months"
  pets_note              text not null default 'All pets welcome ($500 pet fee + $50/mo pet rent).',
  cash_payment_note      text not null default 'Deposit cash, a money order or a cashier''s check into your unit''s account at any CO-OP shared branch (Nova Credit Union in Hickory, or the Truliant branch at 3351 East Franklin Blvd, Gastonia). Bring your ID and give the teller: Truliant Federal Credit Union, account holder Amkor Holdings, LLC, and your unit''s account number below.',
  updated_at             timestamptz not null default now()
);
insert into settings (id) values (1);

-- ---------------------------------------------------------------------------
-- Listing fields on units
-- ---------------------------------------------------------------------------
alter table units
  add column listed          boolean not null default false,   -- show on /listings and in feeds
  add column available_date  date,
  add column lease_term      text,                             -- overrides settings.default_lease_term
  add column pets_allowed    boolean not null default true,
  add column amenities       text[] not null default '{}',     -- free text, e.g. 'Central heat', 'Washer/dryer hookups'
  add column latitude        numeric(9,6),
  add column longitude       numeric(9,6),
  add column listing_updated_at timestamptz not null default now();

-- Per-unit deposit account for cash / money order / cashier's check payments (shared-branch deposits).
-- Kept in its own table so it is never exposed with listing data; visible to staff and the unit's own tenants only.
create table unit_payment_accounts (
  unit_id      uuid primary key references units(id) on delete cascade,
  institution  text not null default 'Truliant Federal Credit Union',
  account_name text not null default 'Amkor Holdings, LLC',
  account_number text not null,
  notes        text,
  updated_at   timestamptz not null default now()
);

create or replace function trg_unit_listing_touch() returns trigger language plpgsql as $$
begin
  if row(new.listed, new.available_date, new.market_rent, new.deposit, new.description, new.beds, new.baths, new.sqft, new.amenities, new.pets_allowed, new.lease_term, new.status)
     is distinct from
     row(old.listed, old.available_date, old.market_rent, old.deposit, old.description, old.beds, old.baths, old.sqft, old.amenities, old.pets_allowed, old.lease_term, old.status) then
    new.listing_updated_at := clock_timestamp();
  end if;
  return new;
end $$;
create trigger units_listing_touch before update on units for each row execute function trg_unit_listing_touch();

-- Properties get a listing-level address line for the community (feeds want a street)
alter table properties add column amenities text[] not null default '{}';

-- ---------------------------------------------------------------------------
-- Photos (files live in Supabase Storage bucket 'listing-photos', public)
-- ---------------------------------------------------------------------------
create table unit_photos (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid not null references units(id) on delete cascade,
  path        text not null unique,            -- storage object path, e.g. <unit_id>/<uuid>.jpg
  url         text not null,                   -- public URL
  caption     text,
  sort_order  int not null default 0,
  width       int,
  height      int,
  created_at  timestamptz not null default now()
);
create index unit_photos_unit_idx on unit_photos (unit_id, sort_order);

create or replace function trg_photo_touch_unit() returns trigger language plpgsql as $$
begin
  update units set listing_updated_at = clock_timestamp() where id = coalesce(new.unit_id, old.unit_id);
  return coalesce(new, old);
end $$;
create trigger unit_photos_touch after insert or update or delete on unit_photos for each row execute function trg_photo_touch_unit();

insert into storage.buckets (id, name, public) values ('listing-photos', 'listing-photos', true)
on conflict (id) do nothing;

-- Anyone can view listing photos; only staff can add/remove them.
create policy "listing photos are public" on storage.objects for select using (bucket_id = 'listing-photos');
create policy "staff upload listing photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'listing-photos' and is_staff());
create policy "staff update listing photos" on storage.objects for update to authenticated
  using (bucket_id = 'listing-photos' and is_staff());
create policy "staff delete listing photos" on storage.objects for delete to authenticated
  using (bucket_id = 'listing-photos' and is_staff());

-- ---------------------------------------------------------------------------
-- Stripe checkouts started from the tenant portal
-- ---------------------------------------------------------------------------
create table portal_checkouts (
  id                        uuid primary key default gen_random_uuid(),
  lease_id                  uuid not null references leases(id) on delete cascade,
  tenant_id                 uuid references tenants(id),
  user_id                   uuid,                               -- auth.users id who started it
  method                    text not null check (method in ('card','ach')),
  base_cents                int not null check (base_cents > 0),
  fee_cents                 int not null check (fee_cents >= 0),
  status                    text not null default 'started'
                            check (status in ('started','processing','paid','failed','expired','disputed')),
  stripe_session_id         text unique,
  stripe_payment_intent_id  text unique,
  payment_id                uuid references payments(id) on delete set null,
  failure_reason            text,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index portal_checkouts_lease_idx on portal_checkouts (lease_id, created_at desc);

alter table payments add column portal_checkout_id uuid references portal_checkouts(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Tenant logins: link a new sign-up to a tenant by invite metadata or matching email
-- ---------------------------------------------------------------------------
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tenant uuid; v_role text;
begin
  v_tenant := nullif(new.raw_user_meta_data->>'tenant_id', '')::uuid;
  if v_tenant is null and new.email is not null then
    select id into v_tenant from tenants where lower(email) = lower(new.email) order by created_at limit 1;
  end if;
  v_role := case when not exists (select 1 from profiles) then 'manager'
                 when coalesce(new.raw_user_meta_data->>'role', '') in ('manager','staff','owner') then new.raw_user_meta_data->>'role'
                 else 'tenant' end;
  insert into profiles (id, full_name, role, tenant_id)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email), v_role,
          case when v_role = 'tenant' then v_tenant end);
  return new;
end $$;

-- Tenants may update their own contact info (not their name — staff do that)
create policy tenant_self_update on tenants for update to authenticated
  using (id in (select tenant_id from profiles where id = auth.uid()))
  with check (id in (select tenant_id from profiles where id = auth.uid()));

-- ---------------------------------------------------------------------------
-- Row-level security for the new tables
-- ---------------------------------------------------------------------------
alter table settings enable row level security;
alter table unit_photos enable row level security;
alter table portal_checkouts enable row level security;
alter table unit_payment_accounts enable row level security;

create policy staff_all on unit_payment_accounts for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_unit_account on unit_payment_accounts for select to authenticated
  using (unit_id in (select unit_id from leases where id in (select my_lease_ids())));

create policy staff_all on settings for all to authenticated using (is_staff()) with check (is_staff());
create policy settings_read on settings for select to authenticated using (true);

create policy staff_all on unit_photos for all to authenticated using (is_staff()) with check (is_staff());
create policy photos_read on unit_photos for select to authenticated using (true);

create policy staff_all on portal_checkouts for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_checkouts on portal_checkouts for select to authenticated using (lease_id in (select my_lease_ids()));

-- Public listing pages and feeds are rendered server-side with the service role and select only listing
-- columns, so the anon role gets no direct table access.
