-- Payments hardening (review fixes).

-- 1. Only the manager can change which bank number belongs to which unit, or the payment settings.
create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'manager');
$$;

drop policy if exists staff_all on unit_bank_numbers;
create policy staff_read on unit_bank_numbers for select to authenticated using (is_staff());
create policy manager_write on unit_bank_numbers for all to authenticated using (is_manager()) with check (is_manager());

create or replace function guard_payment_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_manager() and (
       new.card_fee_percent is distinct from old.card_fee_percent
    or new.card_cost_percent is distinct from old.card_cost_percent
    or new.card_cost_fixed is distinct from old.card_cost_fixed
    or new.increase_environment is distinct from old.increase_environment
    or new.increase_operating_account_id is distinct from old.increase_operating_account_id
    or new.increase_trust_account_id is distinct from old.increase_trust_account_id) then
    raise exception 'Only the manager can change payment settings';
  end if;
  return new;
end $$;
drop trigger if exists settings_payment_guard on settings;
create trigger settings_payment_guard before update on settings for each row execute function guard_payment_settings();

-- 2. Only current tenants see a unit's bank numbers; a former tenant's lease no longer reveals them.
drop policy if exists tenant_bank_numbers on unit_bank_numbers;
create policy tenant_bank_numbers on unit_bank_numbers for select to authenticated
  using (unit_id in (select l.unit_id from leases l where l.id in (select my_lease_ids()) and l.status in ('active','eviction')));

-- 3. One autopay attempt per enrollment per day, claimed by the insert itself.
alter table portal_checkouts add column if not exists autopay_run_on date;
create unique index if not exists portal_checkouts_autopay_run on portal_checkouts (autopay_id, autopay_run_on) where autopay_id is not null;

-- 4. A transfer Increase definitely rejected is set aside, so the lease is worked out again instead of stuck.
alter table trust_transfers drop constraint if exists trust_transfers_status_check;
alter table trust_transfers add constraint trust_transfers_status_check check (status in ('pending','complete','failed','superseded'));
