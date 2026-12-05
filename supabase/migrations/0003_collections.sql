-- Collections tracking on leases: stage + notes, kept while a lease is past due.
alter table leases
  add column collection_stage text not null default 'none'
    check (collection_stage in ('none','reminder_sent','contacted','promise_to_pay','payment_plan','notice_served','filed','writ')),
  add column collection_note  text,
  add column promise_date     date,
  add column last_contact_at  timestamptz;

create table collection_log (
  id         uuid primary key default gen_random_uuid(),
  lease_id   uuid not null references leases(id) on delete cascade,
  at         timestamptz not null default now(),
  actor      text not null,
  stage      text,
  note       text
);
create index collection_log_lease_idx on collection_log (lease_id, at desc);
alter table collection_log enable row level security;
create policy staff_all on collection_log for all to authenticated using (is_staff()) with check (is_staff());

-- Collections view: every live lease with a past-due balance, with tenant contact info.
create or replace view collections with (security_invoker = true) as
select b.lease_id, b.unit_id, b.status as lease_status, b.balance, b.past_due, b.oldest_unpaid_due,
       b.aging_0_30, b.aging_31_60, b.aging_61_90, b.aging_90_plus, b.last_payment_date,
       current_date - b.oldest_unpaid_due as days_late,
       l.rent_amount, l.collection_stage, l.collection_note, l.promise_date, l.last_contact_at,
       p.name as property_name, u.unit_number,
       (select string_agg(t.first_name || ' ' || t.last_name, ', ' order by lt.is_primary desc) from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as tenant_names,
       (select string_agg(coalesce(t.phone, ''), ', ' order by lt.is_primary desc) from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as phones,
       (select string_agg(coalesce(t.email, ''), ', ' order by lt.is_primary desc) from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as emails,
       (select string_agg(distinct t.preferred_language, ',') from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as languages
  from lease_balances b
  join leases l on l.id = b.lease_id
  join units u on u.id = l.unit_id
  join properties p on p.id = u.property_id
 where b.status in ('active','eviction') and b.past_due > 0;

-- When a lease becomes current, clear its collection stage automatically.
create or replace function trg_clear_collections() returns trigger language plpgsql security definer set search_path = public as $$
declare v_lease uuid; v_past numeric;
begin
  v_lease := coalesce(new.lease_id, old.lease_id);
  select past_due into v_past from lease_balances where lease_id = v_lease;
  if coalesce(v_past, 0) <= 0 then
    update leases set collection_stage = 'none', collection_note = null, promise_date = null
     where id = v_lease and collection_stage <> 'none' and status <> 'eviction';
  end if;
  return coalesce(new, old);
end $$;
create trigger payments_clear_collections after insert or update on payments for each row execute function trg_clear_collections();
create trigger credits_clear_collections  after insert or update on credits  for each row execute function trg_clear_collections();
