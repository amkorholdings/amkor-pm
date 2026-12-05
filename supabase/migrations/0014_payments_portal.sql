-- Payments & resident portal: saved payment methods, autopay, lease documents, renters insurance,
-- tenant profile extras, and private storage buckets for maintenance photos / lease documents.

-- ---------------------------------------------------------------------------
-- Tenants: Stripe customer + profile extras
-- ---------------------------------------------------------------------------
alter table tenants add column stripe_customer_id text unique;
alter table tenants add column emergency_contact_name text;
alter table tenants add column emergency_contact_phone text;
alter table tenants add column vehicle_info text;

-- tenant_self_update (0002) lets a tenant edit their own row; they must never change the Stripe link.
create or replace function trg_tenant_protect_stripe() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not is_staff()
     and new.stripe_customer_id is distinct from old.stripe_customer_id then
    raise exception 'stripe_customer_id can only be changed by the system';
  end if;
  return new;
end $$;
create trigger tenants_protect_stripe before update on tenants for each row execute function trg_tenant_protect_stripe();

alter table leases add column insurance_expires_on date;
alter table leases add column insurance_verified_at timestamptz;

-- ---------------------------------------------------------------------------
-- Saved payment methods (Stripe)
-- ---------------------------------------------------------------------------
create table payment_methods (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references tenants(id) on delete cascade,
  stripe_customer_id       text not null,
  stripe_payment_method_id text not null unique,
  type                     text not null check (type in ('card','us_bank_account')),
  brand                    text,
  last4                    text,
  bank_name                text,
  exp_month                smallint,
  exp_year                 smallint,
  is_default               boolean not null default false,
  status                   text not null default 'active' check (status in ('active','removed','failed')),
  created_at               timestamptz not null default now()
);
create index payment_methods_tenant_idx on payment_methods (tenant_id, status);

create or replace function trg_payment_method_default() returns trigger language plpgsql as $$
begin
  if new.is_default then
    update payment_methods set is_default = false where tenant_id = new.tenant_id and id <> new.id and is_default;
  end if;
  return new;
end $$;
create trigger payment_methods_default after insert or update of is_default on payment_methods
  for each row when (new.is_default) execute function trg_payment_method_default();

-- ---------------------------------------------------------------------------
-- Autopay
-- ---------------------------------------------------------------------------
create table autopay_enrollments (
  id                uuid primary key default gen_random_uuid(),
  lease_id          uuid not null references leases(id) on delete cascade,
  tenant_id         uuid not null references tenants(id) on delete cascade,
  payment_method_id uuid not null references payment_methods(id),
  mode              text not null default 'balance' check (mode in ('balance','fixed')),
  fixed_amount      numeric(12,2) check (fixed_amount is null or fixed_amount > 0),
  run_day           smallint not null default 1 check (run_day between 1 and 28),
  max_amount        numeric(12,2) not null default 5000 check (max_amount > 0),
  active            boolean not null default true,
  last_run_on       date,
  next_run_on       date,
  paused_reason     text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (mode <> 'fixed' or fixed_amount is not null)
);
create unique index autopay_one_active_per_lease on autopay_enrollments (lease_id) where active;
create index autopay_due_idx on autopay_enrollments (next_run_on) where active;

create table autopay_runs (
  id                       uuid primary key default gen_random_uuid(),
  enrollment_id            uuid not null references autopay_enrollments(id) on delete cascade,
  lease_id                 uuid not null references leases(id) on delete cascade,
  run_date                 date not null,
  base_cents               int not null default 0,
  fee_cents                int not null default 0,
  status                   text not null default 'created' check (status in ('created','processing','succeeded','failed','skipped')),
  stripe_payment_intent_id text unique,
  payment_id               uuid references payments(id) on delete set null,
  error                    text,
  created_at               timestamptz not null default now(),
  unique (enrollment_id, run_date)          -- idempotency: one run per enrollment per day
);
create index autopay_runs_lease_idx on autopay_runs (lease_id, run_date desc);

-- ---------------------------------------------------------------------------
-- Lease documents
-- ---------------------------------------------------------------------------
create table lease_documents (
  id           uuid primary key default gen_random_uuid(),
  lease_id     uuid not null references leases(id) on delete cascade,
  tenant_id    uuid references tenants(id) on delete set null,
  kind         text not null default 'other' check (kind in ('lease','addendum','insurance','notice','move_in','move_out','other')),
  title        text not null,
  storage_path text,
  url          text,
  mime         text,
  size_bytes   int,
  source       text not null default 'staff' check (source in ('docuseal','staff','tenant','system')),
  expires_on   date,
  uploaded_by  text,
  created_at   timestamptz not null default now()
);
create index lease_documents_lease_idx on lease_documents (lease_id);

-- ---------------------------------------------------------------------------
-- Storage (private buckets; files are served through signed URLs)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('lease-documents', 'lease-documents', false) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('maintenance-photos', 'maintenance-photos', false) on conflict (id) do nothing;

create policy "staff all lease documents" on storage.objects for all to authenticated
  using (bucket_id in ('lease-documents','maintenance-photos') and is_staff())
  with check (bucket_id in ('lease-documents','maintenance-photos') and is_staff());
create policy "tenant read own files" on storage.objects for select to authenticated
  using (bucket_id in ('lease-documents','maintenance-photos')
         and (storage.foldername(name))[1] in (select tenant_id::text from profiles where id = auth.uid()));
create policy "tenant upload own files" on storage.objects for insert to authenticated
  with check (bucket_id in ('lease-documents','maintenance-photos')
              and (storage.foldername(name))[1] in (select tenant_id::text from profiles where id = auth.uid()));

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table payment_methods enable row level security;
alter table autopay_enrollments enable row level security;
alter table autopay_runs enable row level security;
alter table lease_documents enable row level security;

create policy staff_all on payment_methods for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on autopay_enrollments for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on autopay_runs for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on lease_documents for all to authenticated using (is_staff()) with check (is_staff());

-- Tenants read their own; writes to methods/autopay happen only in server actions using the service role.
create policy tenant_select_own on payment_methods for select to authenticated
  using (tenant_id in (select tenant_id from profiles where id = auth.uid()));
create policy tenant_select_own on autopay_enrollments for select to authenticated
  using (tenant_id in (select tenant_id from profiles where id = auth.uid()));
create policy tenant_select_own on autopay_runs for select to authenticated
  using (lease_id in (select my_lease_ids()));
create policy tenant_select_own on lease_documents for select to authenticated
  using (tenant_id in (select tenant_id from profiles where id = auth.uid()) or lease_id in (select my_lease_ids()));
create policy tenant_insert_insurance on lease_documents for insert to authenticated
  with check (kind = 'insurance' and source = 'tenant'
              and tenant_id in (select tenant_id from profiles where id = auth.uid())
              and lease_id in (select my_lease_ids()));

select 'migration 0014 applied' as result;
