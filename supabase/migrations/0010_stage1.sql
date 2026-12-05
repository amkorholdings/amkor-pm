-- Stage 1 restructure: past tenants (archive), maintenance (requests, vendors, notes) and tasks.

alter table tenants add column archived_at timestamptz;
create index tenants_archived_idx on tenants (archived_at);

-- ---------------------------------------------------------------------------
-- Maintenance
-- ---------------------------------------------------------------------------
create table vendors (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  trade      text,
  phone      text,
  email      text,
  address    text,
  notes      text,
  w9_on_file boolean default false,
  is_1099    boolean default true,
  active     boolean default true,
  created_at timestamptz default now()
);

create table maintenance_requests (
  id            uuid primary key default gen_random_uuid(),
  unit_id       uuid references units(id),
  property_id   uuid references properties(id),
  tenant_id     uuid references tenants(id),
  title         text not null,
  description   text,
  category      text check (category in ('plumbing','electrical','hvac','appliance','structural','pest','yard','other')) default 'other',
  priority      text check (priority in ('emergency','high','normal','low')) default 'normal',
  status        text check (status in ('new','assigned','in_progress','waiting_parts','done','cancelled')) default 'new',
  vendor_id     uuid references vendors(id),
  assigned_to   uuid references profiles(id),
  reported_via  text,                                   -- sms | call | email | portal | staff
  reported_at   timestamptz default now(),
  scheduled_for date,
  completed_at  timestamptz,
  cost          numeric(12,2),
  paid_by       text check (paid_by in ('owner','tenant')) default 'owner',
  notes         text,
  created_at    timestamptz default now(),
  updated_at    timestamptz default now()
);
create index maintenance_status_idx on maintenance_requests (status, priority);
create index maintenance_unit_idx on maintenance_requests (unit_id);
create index maintenance_tenant_idx on maintenance_requests (tenant_id);

create table maintenance_notes (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references maintenance_requests(id) on delete cascade,
  author     text,
  body       text,
  created_at timestamptz default now()
);
create index maintenance_notes_req_idx on maintenance_notes (request_id, created_at);

create or replace function trg_maintenance_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger maintenance_touch before update on maintenance_requests for each row execute function trg_maintenance_touch();

-- An emergency request flags the manager queue in Communications.
create or replace function trg_maintenance_emergency() returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if new.priority = 'emergency' then
    if new.tenant_id is not null then
      select trim(first_name || ' ' || last_name) into v_name from tenants where id = new.tenant_id;
    end if;
    insert into attention_items (agent, headline, detail, person_name, tenant_id, priority)
    values ('Maintenance', 'Maintenance emergency: ' || new.title, new.description, v_name, new.tenant_id, 'high');
  end if;
  return new;
end $$;
create trigger maintenance_emergency after insert on maintenance_requests for each row execute function trg_maintenance_emergency();

-- ---------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------
create table tasks (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  detail       text,
  due_date     date,
  status       text not null check (status in ('open','done')) default 'open',
  priority     text not null check (priority in ('high','normal','low')) default 'normal',
  assigned_to  uuid references profiles(id),
  tenant_id    uuid references tenants(id),
  lease_id     uuid references leases(id),
  unit_id      uuid references units(id),
  source       text default 'manual',
  created_by   uuid,
  completed_at timestamptz,
  created_at   timestamptz default now()
);
create index tasks_open_idx on tasks (status, due_date);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table vendors enable row level security;
alter table maintenance_requests enable row level security;
alter table maintenance_notes enable row level security;
alter table tasks enable row level security;
create policy staff_all on vendors for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on maintenance_requests for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on maintenance_notes for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on tasks for all to authenticated using (is_staff()) with check (is_staff());

create policy tenant_select_own on maintenance_requests for select to authenticated
  using (tenant_id in (select tenant_id from profiles where id = auth.uid()));
create policy tenant_insert_own on maintenance_requests for insert to authenticated
  with check (tenant_id in (select tenant_id from profiles where id = auth.uid()));
