-- Communications hub: every text, call, email and web chat from Quo, Retell and Gmail (via Make) in one timeline,
-- plus the "needs a human" queue and the instructions Eric sends back to the agents.

create table communications (
  id            uuid primary key default gen_random_uuid(),
  provider      text not null,                       -- quo | retell | gmail | make | manual
  provider_id   text,                                -- provider's message/call/email id (dedupe)
  channel       text not null check (channel in ('sms','call','voicemail','email','webchat','note')),
  direction     text not null check (direction in ('inbound','outbound','internal')),
  agent         text,                                -- Leah, April, Collin, Veronica, Emily, Eric, ...
  occurred_at   timestamptz not null default now(),
  from_address  text,
  to_address    text,
  subject       text,
  body          text,                                -- SMS / email text / note
  transcript    text,                                -- full call transcript (kept verbatim)
  summary       text,                                -- AI summary
  recording_url text,
  source_url    text,                                -- link back to Quo / Gmail / Retell
  duration_sec  int,
  thread_key    text,                                -- groups a conversation across channels: usually the phone or email
  person_name   text,
  phone         text,                                -- normalized digits, e.g. 17042282540
  email         text,
  tenant_id     uuid references tenants(id) on delete set null,
  lease_id      uuid references leases(id) on delete set null,
  unit_id       uuid references units(id) on delete set null,
  metadata      jsonb not null default '{}',
  created_at    timestamptz not null default now(),
  unique (provider, provider_id)
);
create index communications_time_idx on communications (occurred_at desc);
create index communications_thread_idx on communications (thread_key, occurred_at desc);
create index communications_tenant_idx on communications (tenant_id, occurred_at desc);
create index communications_phone_idx on communications (phone);
create index communications_email_idx on communications (email);

-- Things that need Eric or another manager (what used to be a text message).
create table attention_items (
  id               uuid primary key default gen_random_uuid(),
  communication_id uuid references communications(id) on delete set null,
  agent            text,
  headline         text not null,
  detail           text,
  thread_key       text,
  person_name      text,
  tenant_id        uuid references tenants(id) on delete set null,
  priority         text not null default 'normal' check (priority in ('low','normal','high')),
  status           text not null default 'open' check (status in ('open','snoozed','done')),
  assigned_to      uuid references profiles(id) on delete set null,
  snoozed_until    timestamptz,
  resolved_at      timestamptz,
  resolved_by      uuid references profiles(id) on delete set null,
  resolution       text,
  link             text,                              -- the old "Reply to Claude" link, if any
  created_at       timestamptz not null default now()
);
create index attention_open_idx on attention_items (status, created_at desc);

-- Instructions sent back to the agents from the Communications tab (replaces replying to notification texts).
create table agent_updates (
  id            uuid primary key default gen_random_uuid(),
  created_by    uuid references profiles(id) on delete set null,
  author_name   text,
  agent         text not null default 'all',          -- all | Leah | April | Collin | Veronica | Emily
  thread_key    text,                                 -- when the instruction is about one person
  attention_id  uuid references attention_items(id) on delete set null,
  body          text not null,
  status        text not null default 'pending' check (status in ('pending','delivered','failed')),
  delivered_at  timestamptz,
  delivery_note text,
  created_at    timestamptz not null default now()
);
create index agent_updates_status_idx on agent_updates (status, created_at);

alter table settings add column agent_update_webhook text not null default '';  -- Make webhook that receives agent updates
alter table settings add column quo_webhook_key text not null default '';       -- shared secret in the Quo/Retell webhook URLs
alter table settings add column retell_webhook_key text not null default '';

alter table communications enable row level security;
alter table attention_items enable row level security;
alter table agent_updates enable row level security;
create policy staff_all on communications for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on attention_items for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on agent_updates for all to authenticated using (is_staff()) with check (is_staff());

-- Link a communication to a tenant by phone or email at insert time.
create or replace function trg_comm_match_tenant() returns trigger language plpgsql security definer set search_path = public as $$
declare v_tenant uuid; v_lease uuid; v_unit uuid;
begin
  if new.phone is not null then new.phone := regexp_replace(new.phone, '\D', '', 'g'); if length(new.phone) = 10 then new.phone := '1' || new.phone; end if; end if;
  if new.email is not null then new.email := lower(new.email); end if;
  if new.thread_key is null then new.thread_key := coalesce(new.phone, new.email); end if;
  if new.tenant_id is null and new.phone is not null then
    select id into v_tenant from tenants where regexp_replace(coalesce(phone,''), '\D', '', 'g') in (new.phone, right(new.phone, 10)) order by created_at desc limit 1;
  end if;
  if new.tenant_id is null and v_tenant is null and new.email is not null then
    select id into v_tenant from tenants where lower(email) = new.email order by created_at desc limit 1;
  end if;
  if v_tenant is not null then new.tenant_id := v_tenant; end if;
  if new.tenant_id is not null and new.lease_id is null then
    select l.id, l.unit_id into v_lease, v_unit from lease_tenants lt join leases l on l.id = lt.lease_id
     where lt.tenant_id = new.tenant_id order by (l.status in ('active','eviction')) desc, l.start_date desc limit 1;
    new.lease_id := v_lease; new.unit_id := coalesce(new.unit_id, v_unit);
  end if;
  if new.person_name is null and new.tenant_id is not null then
    select first_name || ' ' || last_name into new.person_name from tenants where id = new.tenant_id;
  end if;
  return new;
end $$;
create trigger communications_match before insert on communications for each row execute function trg_comm_match_tenant();
