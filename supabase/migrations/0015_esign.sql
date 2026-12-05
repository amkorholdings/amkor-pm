-- Lease e-signing via DocuSeal (cloud, REST API): one DocuSeal template per lease document, one submission per
-- lease document per lease. A completed set activates a draft lease. Signed PDFs live in the private lease-documents bucket.

-- Safety net: 0014 creates these; guard in case 0015 is applied on its own.
create table if not exists lease_documents (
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
insert into storage.buckets (id, name, public) values ('lease-documents', 'lease-documents', false) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Templates (which DocuSeal template is which lease document, and when it applies)
-- ---------------------------------------------------------------------------
create table esign_templates (
  id                     uuid primary key default gen_random_uuid(),
  key                    text not null unique check (key in ('lease','lot_lease','rules','ecomm','pay_methods','maintenance_addendum','pet_addendum','military_addendum','custom')),
  name                   text not null,
  docuseal_template_id   int,
  docuseal_template_name text,
  applies_when           text not null default 'always' check (applies_when in ('always','home_lease','lot_lease','has_pet','military','manual')),
  sort_order             int not null default 0,
  active                 boolean not null default true,
  field_map              jsonb not null default '{}',     -- DocuSeal field name -> our variable name
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
insert into esign_templates (key, name, applies_when, sort_order, active) values
  ('lease',                'Residential lease agreement',     'home_lease', 10, false),
  ('lot_lease',            'Lot lease agreement',             'lot_lease',  20, false),
  ('rules',                'Community rules & regulations',   'always',     30, false),
  ('ecomm',                'Electronic communications consent','always',    40, false),
  ('pay_methods',          'Payment methods addendum',        'always',     50, false),
  ('maintenance_addendum', 'Maintenance addendum',            'always',     60, false),
  ('pet_addendum',         'Pet addendum',                    'has_pet',    70, false),
  ('military_addendum',    'Military addendum',               'manual',     80, false)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Requests (one DocuSeal submission per template per lease)
-- ---------------------------------------------------------------------------
create table esign_requests (
  id                    uuid primary key default gen_random_uuid(),
  lease_id              uuid not null references leases(id) on delete cascade,
  template_id           uuid references esign_templates(id) on delete set null,
  docuseal_submission_id int unique,
  status                text not null default 'draft' check (status in ('draft','sent','viewed','partially_signed','completed','declined','expired','voided')),
  signers               jsonb not null default '[]',      -- [{tenant_id,name,email,phone,role,slug,status,sent_at,completed_at}]
  sent_at               timestamptz,
  completed_at          timestamptz,
  document_url          text,                             -- DocuSeal's url (expires; our copy is storage_path)
  storage_path          text,
  audit_url             text,
  last_event_at         timestamptz,
  error                 text,
  created_at            timestamptz not null default now()
);
create index esign_requests_lease_idx on esign_requests (lease_id);

alter table leases
  add column esign_status text check (esign_status in ('not_sent','sent','partially_signed','completed','manual')) default 'not_sent',
  add column signed_at    timestamptz;

alter table settings
  add column docuseal_webhook_key text not null default '',
  add column esign_message text not null default 'Your lease documents for Amkor Holdings are ready to sign. Please review and sign each document. Once every adult has signed and the move-in invoices are paid in your resident portal, you''ll get your key. Questions? Text (704) 228-2540.';

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table esign_templates enable row level security;
alter table esign_requests enable row level security;
create policy staff_all on esign_templates for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on esign_requests  for all to authenticated using (is_staff()) with check (is_staff());
create policy tenant_select_own on esign_requests for select to authenticated using (lease_id in (select my_lease_ids()));

-- ---------------------------------------------------------------------------
-- Roll request statuses up to the lease; completing the whole set activates a draft lease.
-- ---------------------------------------------------------------------------
create or replace function trg_esign_rollup() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lease uuid := coalesce(new.lease_id, old.lease_id);
  v_total int; v_done int; v_partial int;
  l leases%rowtype; v_names text; v_where text; v_primary uuid;
begin
  select * into l from leases where id = v_lease;
  if not found or l.esign_status = 'manual' then return null; end if;

  select count(*) filter (where status in ('sent','viewed','partially_signed','completed')),
         count(*) filter (where status = 'completed'),
         count(*) filter (where status = 'partially_signed')
    into v_total, v_done, v_partial
    from esign_requests where lease_id = v_lease;
  if v_total = 0 then return null; end if;

  if v_done = v_total then
    if l.esign_status is distinct from 'completed' then
      update leases set esign_status = 'completed', signed_at = now(), status = case when status = 'draft' then 'active' else status end where id = v_lease;
      if l.status = 'draft' then update units set status = 'occupied' where id = l.unit_id; end if;
      select string_agg(trim(t.first_name || ' ' || t.last_name), ', ' order by lt.is_primary desc, t.first_name),
             (array_agg(t.id order by lt.is_primary desc))[1]
        into v_names, v_primary
        from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = v_lease;
      select p.name || ' ' || u.unit_number into v_where from units u join properties p on p.id = u.property_id where u.id = l.unit_id;
      insert into attention_items (agent, headline, detail, tenant_id, priority, link)
      values ('Leasing', 'Lease signed: ' || coalesce(v_names, 'tenant') || ' — ' || coalesce(v_where, ''),
              'All documents signed. Confirm move-in invoices are paid before releasing the key.', v_primary, 'normal', '/leases/' || v_lease);
    end if;
  elsif v_partial > 0 or v_done > 0 then
    update leases set esign_status = 'partially_signed' where id = v_lease and esign_status is distinct from 'partially_signed';
  else
    update leases set esign_status = 'sent' where id = v_lease and esign_status is distinct from 'sent';
  end if;
  return null;
end $$;
create trigger esign_requests_rollup after insert or update of status on esign_requests
  for each row execute function trg_esign_rollup();

select 'migration 0015 applied' as result;
