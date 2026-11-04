-- Tenant-paid processing fees for bank (ACH) payments and debit cards, alongside the credit card surcharge.
-- Defaults pass Stripe's ACH price (0.8%, at most $5) to the tenant; debit is $0 until set.
-- Bank and debit fees are skipped for homes in no_extra_fee_states (Oregon: ORS 90.302 only allows passing on credit card fees).
alter table settings
  add column if not exists ach_fee_percent numeric(5,3) not null default 0.8 check (ach_fee_percent between 0 and 10),
  add column if not exists ach_fee_fixed numeric(8,2) not null default 0 check (ach_fee_fixed between 0 and 50),
  add column if not exists ach_fee_cap numeric(8,2) default 5 check (ach_fee_cap is null or ach_fee_cap between 0 and 100),
  add column if not exists debit_fee_fixed numeric(8,2) not null default 0 check (debit_fee_fixed between 0 and 50),
  add column if not exists no_extra_fee_states text[] not null default '{OR}';

create or replace function guard_payment_settings() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_manager() and (
       new.card_fee_percent is distinct from old.card_fee_percent
    or new.card_cost_percent is distinct from old.card_cost_percent
    or new.card_cost_fixed is distinct from old.card_cost_fixed
    or new.ach_fee_percent is distinct from old.ach_fee_percent
    or new.ach_fee_fixed is distinct from old.ach_fee_fixed
    or new.ach_fee_cap is distinct from old.ach_fee_cap
    or new.debit_fee_fixed is distinct from old.debit_fee_fixed
    or new.no_extra_fee_states is distinct from old.no_extra_fee_states
    or new.increase_environment is distinct from old.increase_environment
    or new.increase_operating_account_id is distinct from old.increase_operating_account_id
    or new.increase_trust_account_id is distinct from old.increase_trust_account_id) then
    raise exception 'Only the manager can change payment settings';
  end if;
  return new;
end $$;
