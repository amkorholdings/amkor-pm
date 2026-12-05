-- Stage 2: prospects/applicants mirrored from the Make applicant datastore (89421), owners + unit ownership,
-- knowledge-base editor (mirror of the shared-kb record), month-to-month rollover with voucher renewal flags,
-- and notification/digest settings.

-- ---------------------------------------------------------------------------
-- Prospects / applicants (one row per Make applicant record; applicant_id is the Make key)
-- ---------------------------------------------------------------------------
create table prospects (
  id                        uuid primary key default gen_random_uuid(),
  applicant_id              text not null unique,            -- Make datastore key (phone digits or email)
  email                     text,
  phone                     text,                            -- normalized 1+10 digits
  first_name                text,
  last_name                 text,
  lead_stage                text,                            -- Make lead_stage / stage
  status                    text,
  lead_score                int,
  conversation_summary      text,
  ai_notes                  text,
  next_action               text,
  human_review_required     boolean not null default false,
  review_reason             text,
  last_contact              timestamptz,
  last_contact_method       text,
  desired_unit              text,
  desired_locations         text,
  monthly_household_income  numeric(12,2),
  monthly_rent_budget       text,
  move_in_desired           text,
  income_verification       text,                            -- NOT_RECEIVED | PENDING | APPROVED | NOT_APPROVED | UNKNOWN
  bank_statements_received  boolean not null default false,
  bank_statements_verified  boolean not null default false,
  documents_complete        boolean not null default false,
  showing_status            text,                            -- NOT_ELIGIBLE | ELIGIBLE | SHOWING_SCHEDULED | SHOWING_DONE
  showing_datetime          timestamptz,
  showing_unit              text,
  verbally_qualified        boolean not null default false,
  has_pet                   boolean not null default false,
  preferred_language        text,
  drip_stage                text,
  drip_step                 int,
  drip_status               text,
  followup_opt_out          boolean not null default false,
  decline_reason            text,
  owner                     text,                            -- which agent owns the record in Make
  data                      jsonb not null default '{}',     -- the full Make record, verbatim
  make_created_at           timestamptz,
  make_updated_at           timestamptz,
  synced_at                 timestamptz not null default now(),
  -- Property-manager side (never overwritten by the sync)
  pm_status                 text check (pm_status in ('approved','declined','on_hold')),
  pm_status_at              timestamptz,
  pm_status_by              text,
  pm_notes                  text,
  reviewed_at               timestamptz,                     -- human_review_required handled
  terms                     jsonb,                           -- agreed move-in terms (unit_id, rent, deposit, move_in_date, pet_fee, pet_rent, term_months, rent_frequency, assistance, prepaid_months)
  terms_agreed_at           timestamptz,
  unit_id                   uuid references units(id) on delete set null,
  tenant_id                 uuid references tenants(id) on delete set null,
  lease_id                  uuid references leases(id) on delete set null,
  created_at                timestamptz not null default now()
);
create index prospects_stage_idx on prospects (lead_stage);
create index prospects_contact_idx on prospects (last_contact desc);
create index prospects_phone_idx on prospects (phone);
create index prospects_email_idx on prospects (email);
create index prospects_review_idx on prospects (human_review_required) where human_review_required;

-- prospect vs applicant: an applicant has moved past verbal qualification into documents/showing/application.
create or replace function prospect_pipeline(p prospects) returns text language sql immutable as $$
  select case
    when p.lease_id is not null or p.lead_stage in ('Moved In') then 'closed'
    when p.pm_status = 'declined' or p.lead_stage in ('Declined','Not Qualified') or p.income_verification = 'NOT_APPROVED' then 'closed'
    when p.pm_status = 'approved'
      or p.income_verification = 'APPROVED'
      or p.bank_statements_received or p.bank_statements_verified
      or p.showing_status in ('SHOWING_SCHEDULED','SHOWING_DONE')
      or p.lead_stage ilike any (array['%application%','%approved%','%lease%','%showing%','%bank statement%'])
      then 'applicant'
    else 'prospect' end
$$;

create or replace function trg_prospect_normalize() returns trigger language plpgsql as $$
begin
  if new.phone is not null then
    new.phone := regexp_replace(new.phone, '\D', '', 'g');
    if length(new.phone) = 10 then new.phone := '1' || new.phone; end if;
    if new.phone = '' then new.phone := null; end if;
  end if;
  if new.email is not null then new.email := lower(trim(new.email)); if new.email = '' then new.email := null; end if; end if;
  -- link an existing tenant by phone/email
  if new.tenant_id is null then
    if new.phone is not null then
      select id into new.tenant_id from tenants where regexp_replace(coalesce(phone,''), '\D', '', 'g') in (new.phone, right(new.phone, 10)) order by created_at desc limit 1;
    end if;
    if new.tenant_id is null and new.email is not null then
      select id into new.tenant_id from tenants where lower(email) = new.email order by created_at desc limit 1;
    end if;
  end if;
  return new;
end $$;
create trigger prospects_normalize before insert or update on prospects for each row execute function trg_prospect_normalize();

-- A record newly flagged for human review lands in the Needs-attention queue (once per reason).
create or replace function trg_prospect_review_attention() returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text; v_key text;
begin
  if new.human_review_required and (tg_op = 'INSERT' or not old.human_review_required or coalesce(old.review_reason,'') <> coalesce(new.review_reason,'')) then
    v_name := nullif(trim(coalesce(new.first_name,'') || ' ' || coalesce(new.last_name,'')), '');
    v_key := coalesce(new.phone, new.email);
    if not exists (select 1 from attention_items a where a.status <> 'done' and a.thread_key = v_key and a.headline = 'Applicant needs review: ' || coalesce(v_name, v_key)) then
      insert into attention_items (agent, headline, detail, thread_key, person_name, tenant_id, priority, link)
      values (coalesce(new.owner, 'Leasing'), 'Applicant needs review: ' || coalesce(v_name, v_key), new.review_reason, v_key, v_name, new.tenant_id, 'normal', '/leasing/prospects/' || new.id);
    end if;
    new.reviewed_at := null;
  end if;
  return new;
end $$;
create trigger prospects_review_attention before insert or update on prospects for each row execute function trg_prospect_review_attention();

-- ---------------------------------------------------------------------------
-- Owners + unit ownership
-- ---------------------------------------------------------------------------
alter table owners
  add column entity_type      text not null default 'individual' check (entity_type in ('individual','llc','trust','other')),
  add column mailing_address  text,
  add column statement_email  text,
  add column payout_method    text not null default 'none' check (payout_method in ('none','stripe_connect','check','manual_ach')),
  add column stripe_account_id text,                        -- Stripe Connect acct_… (never raw bank numbers)
  add column tax_form_on_file boolean not null default false, -- W-9 received (the number itself is never stored here)
  add column active           boolean not null default true;

create table unit_owners (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid not null references units(id) on delete cascade,
  owner_id    uuid not null references owners(id) on delete cascade,
  percent     numeric(6,3) not null check (percent > 0 and percent <= 100),
  start_date  date not null default current_date,
  end_date    date,
  notes       text,
  created_at  timestamptz not null default now()
);
create index unit_owners_unit_idx on unit_owners (unit_id);
create index unit_owners_owner_idx on unit_owners (owner_id);

-- Current ownership must not exceed 100% per unit.
create or replace function trg_unit_owners_check() returns trigger language plpgsql as $$
declare total numeric;
begin
  select coalesce(sum(percent), 0) into total from unit_owners
   where unit_id = new.unit_id and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000') and end_date is null;
  if new.end_date is null and total + new.percent > 100.0005 then
    raise exception 'Ownership of this unit would total % percent, over 100', total + new.percent;
  end if;
  return new;
end $$;
create trigger unit_owners_check before insert or update on unit_owners for each row execute function trg_unit_owners_check();

-- ---------------------------------------------------------------------------
-- Knowledge base (mirror of the Make ops-log `shared-kb` record and the agent prompts)
-- ---------------------------------------------------------------------------
create table kb_entries (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,                          -- shared-kb | leah-prompt | april-prompt | …
  title       text not null,
  agent       text not null default 'all',
  body        text not null default '',
  version     int not null default 1,
  updated_at  timestamptz not null default now(),
  updated_by  text,
  pushed_at   timestamptz,                                   -- last time it was pushed to Make
  push_note   text
);
create table kb_versions (
  id        uuid primary key default gen_random_uuid(),
  entry_id  uuid not null references kb_entries(id) on delete cascade,
  version   int not null,
  body      text not null,
  saved_at  timestamptz not null default now(),
  saved_by  text,
  note      text
);
create index kb_versions_entry_idx on kb_versions (entry_id, version desc);
insert into kb_entries (key, title, agent) values
  ('shared-kb', 'Leasing policies, process and FAQ (shared knowledge base)', 'all');

-- ---------------------------------------------------------------------------
-- Leases: assistance households and month-to-month rollover
-- ---------------------------------------------------------------------------
alter table leases
  add column assistance        boolean not null default false,  -- housing voucher / agency pays part of the rent
  add column assistance_agency text,
  add column renewal_flag      text check (renewal_flag in ('mtm_rolled','renew_needed','renewed')),
  add column rolled_to_mtm_at  timestamptz,
  add column term_months       int;

-- Once a fixed term ends: month-to-month automatically, except voucher households, which need a renewal.
create or replace function rollover_leases(p_as_of date default current_date) returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n_mtm int := 0; n_renew int := 0; n_warn int := 0; v_name text; v_unit text;
begin
  for r in select l.* from leases l where l.status in ('active') and l.end_date is not null loop
    select t.first_name || ' ' || t.last_name into v_name from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = r.id order by lt.is_primary desc limit 1;
    select p.name || ' ' || u.unit_number into v_unit from units u join properties p on p.id = u.property_id where u.id = r.unit_id;
    if r.end_date < p_as_of then
      if r.assistance then
        if r.renewal_flag is distinct from 'renew_needed' then
          update leases set renewal_flag = 'renew_needed' where id = r.id;
          insert into tasks (title, detail, due_date, priority, lease_id, tenant_id, unit_id, source)
          select 'Renew lease — voucher household: ' || coalesce(v_name, v_unit), 'Term ended ' || r.end_date || '. Assistance households are renewed (new lease for the housing authority), not rolled to month-to-month.', p_as_of, 'high', r.id, lt.tenant_id, r.unit_id, 'rollover'
            from lease_tenants lt where lt.lease_id = r.id order by lt.is_primary desc limit 1;
          insert into attention_items (agent, headline, detail, person_name, tenant_id, priority, link)
          select 'Leasing', 'Lease renewal needed (voucher): ' || coalesce(v_name, v_unit), 'Term ended ' || r.end_date || ' — send the renewal lease and notify the housing authority.', v_name, lt.tenant_id, 'high', '/leases/' || r.id
            from lease_tenants lt where lt.lease_id = r.id order by lt.is_primary desc limit 1;
          n_renew := n_renew + 1;
        end if;
      else
        update leases set end_date = null, renewal_flag = 'mtm_rolled', rolled_to_mtm_at = now() where id = r.id;
        insert into audit_log (actor, action, entity, entity_id, data) values ('system', 'lease.rollover_mtm', 'leases', r.id, jsonb_build_object('ended', r.end_date));
        n_mtm := n_mtm + 1;
      end if;
    elsif r.assistance and r.end_date <= p_as_of + 45 and not exists (select 1 from tasks where lease_id = r.id and source = 'rollover' and status = 'open') then
      insert into tasks (title, detail, due_date, priority, lease_id, tenant_id, unit_id, source)
      select 'Start renewal — voucher household: ' || coalesce(v_name, v_unit), 'Lease ends ' || r.end_date || '. Prepare the renewal lease and the housing-authority paperwork.', r.end_date - 30, 'normal', r.id, lt.tenant_id, r.unit_id, 'rollover'
        from lease_tenants lt where lt.lease_id = r.id order by lt.is_primary desc limit 1;
      n_warn := n_warn + 1;
    end if;
  end loop;
  return jsonb_build_object('rolled_to_mtm', n_mtm, 'renewals_flagged', n_renew, 'renewal_tasks', n_warn);
end $$;

-- ---------------------------------------------------------------------------
-- Settings: notifications, Make webhooks
-- ---------------------------------------------------------------------------
alter table settings
  add column notify_mode          text not null default 'digest' check (notify_mode in ('digest','immediate','off')),
  add column digest_webhook       text not null default '',   -- Make webhook that texts/emails Eric the daily digest
  add column make_prospect_webhook text not null default '',  -- Make webhook that writes PM decisions back to datastore 89421
  add column make_kb_webhook      text not null default '';   -- Make webhook that writes kb_entries.body back to the shared-kb record

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table prospects enable row level security;
alter table unit_owners enable row level security;
alter table kb_entries enable row level security;
alter table kb_versions enable row level security;
create policy staff_all on prospects for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on unit_owners for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on kb_entries for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on kb_versions for all to authenticated using (is_staff()) with check (is_staff());
create policy owner_select_own on unit_owners for select to authenticated
  using (owner_id in (select owner_id from profiles where id = auth.uid()));


-- Prepaid rent held on file (cash-only / eviction-history applicants) — paid after the deposit, before rent.
insert into charge_categories (code, label, apply_order) values ('PREPAID', 'Prepaid rent (held on file)', 15) on conflict (code) do nothing;

select 'migration 0013 applied' as result;
