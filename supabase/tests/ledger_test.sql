-- Ledger behaviour tests. Run after the migration; raises an exception on failure.
\set ON_ERROR_STOP on
begin;

insert into properties (id, name, city, state) values ('00000000-0000-0000-0000-000000000001', 'Cedar St', 'Connelly Springs', 'NC');
insert into units (id, property_id, unit_number, market_rent) values ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', '1', 975);
insert into tenants (id, first_name, last_name) values ('00000000-0000-0000-0000-000000000021', 'Test', 'Tenant');
insert into leases (id, unit_id, start_date, rent_amount, late_fee_type, late_fee_amount, grace_days)
values ('00000000-0000-0000-0000-000000000031', '00000000-0000-0000-0000-000000000011', '2026-07-01', 975, 'flat', 50, 5);
insert into lease_tenants values ('00000000-0000-0000-0000-000000000031', '00000000-0000-0000-0000-000000000021', true);

do $$
declare n int; b record; r int;
begin
  -- Unit flipped to occupied, rent rule created
  if (select status from units where id = '00000000-0000-0000-0000-000000000011') <> 'occupied' then raise 'unit not occupied'; end if;
  if (select count(*) from recurring_charges) <> 1 then raise 'rent rule missing'; end if;

  -- Post Jul..Oct rent; rerun is idempotent
  n := post_recurring_charges('2026-10-15');
  if n <> 4 then raise 'expected 4 rent charges, got %', n; end if;
  n := post_recurring_charges('2026-10-15');
  if n <> 0 then raise 'recurring posting not idempotent (%)', n; end if;

  -- Pay July + August, part of September
  insert into payments (lease_id, amount, payment_date, method) values ('00000000-0000-0000-0000-000000000031', 975, '2026-07-02', 'ach');
  insert into payments (lease_id, amount, payment_date, method) values ('00000000-0000-0000-0000-000000000031', 975, '2026-08-03', 'cash');
  insert into payments (lease_id, amount, payment_date, method, reference) values ('00000000-0000-0000-0000-000000000031', 500, '2026-09-04', 'money_order', '1234');

  -- Handyman credit
  insert into credits (lease_id, category, description, amount) values ('00000000-0000-0000-0000-000000000031', 'RENT', 'Handyman program', 100);

  select * into b from lease_balances where lease_id = '00000000-0000-0000-0000-000000000031';
  -- charges 3900, paid 2450, credit 100 -> 1350
  if b.balance <> 1350 then raise 'balance % <> 1350', b.balance; end if;
  if b.oldest_unpaid_due <> '2026-09-01' then raise 'oldest unpaid %', b.oldest_unpaid_due; end if;

  -- Late fees: Sep and Oct rent are open past grace on Oct 15 -> 2 fees; rerun adds none
  n := assess_late_fees('2026-10-15');
  if n <> 2 then raise 'expected 2 late fees, got %', n; end if;
  n := assess_late_fees('2026-10-16');
  if n <> 0 then raise 'late fees duplicated (%)', n; end if;

  -- Return the cash payment (NSF-style): balance goes up by 975
  update payments set returned_at = '2026-10-16' where method = 'cash';
  select balance into b from lease_balances where lease_id = '00000000-0000-0000-0000-000000000031';
  if b.balance <> 1350 + 100 + 975 then raise 'balance after return %', b.balance; end if;

  -- Running balance on last ledger row equals lease balance
  select count(*) into r from ledger where lease_id = '00000000-0000-0000-0000-000000000031';
  if (select balance from ledger where lease_id = '00000000-0000-0000-0000-000000000031'
      order by entry_date desc, created_at desc, id desc limit 1) <> 2425 then raise 'running balance mismatch'; end if;

  -- Void a payment: allocations rebuilt, nothing over-allocated
  update payments set voided_at = now(), void_reason = 'test' where method = 'money_order';
  if exists (select 1 from charges c where c.amount < (select coalesce(sum(amount),0) from allocations a where a.charge_id = c.id))
    then raise 'over-allocated charge'; end if;
  select balance into b from lease_balances where lease_id = '00000000-0000-0000-0000-000000000031';
  if b.balance <> 2925 then raise 'balance after void %', b.balance; end if;

  -- Overpayment leaves a negative (credit) balance
  insert into payments (lease_id, amount, method) values ('00000000-0000-0000-0000-000000000031', 3000, 'ach');
  select balance into b from lease_balances where lease_id = '00000000-0000-0000-0000-000000000031';
  if b.balance <> -75 then raise 'balance after overpay %', b.balance; end if;
  if exists (select 1 from open_charges where lease_id = '00000000-0000-0000-0000-000000000031') then raise 'open charges remain'; end if;

  raise notice 'ALL LEDGER TESTS PASSED';
end $$;

-- RLS: a tenant login sees only their own lease
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'eric@example.com');   -- first user -> manager
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a2', 'tenant@example.com');
update profiles set tenant_id = '00000000-0000-0000-0000-000000000021' where id = '00000000-0000-0000-0000-0000000000a2';
insert into units (id, property_id, unit_number) values ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000001', '2');
insert into leases (unit_id, start_date, rent_amount) values ('00000000-0000-0000-0000-000000000012', '2026-07-01', 900);
select post_recurring_charges('2026-10-15');

grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  if (select count(*) from leases) <> 1 then raise 'tenant sees % leases', (select count(*) from leases); end if;
  if (select count(distinct lease_id) from ledger) <> 1 then raise 'tenant sees other ledgers'; end if;
  if (select count(*) from tenants) <> 1 then raise 'tenant sees other tenants'; end if;
  raise notice 'TENANT RLS PASSED';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  if (select count(*) from leases) <> 2 then raise 'manager sees % leases', (select count(*) from leases); end if;
  raise notice 'MANAGER RLS PASSED';
end $$;
reset role;
rollback;

-- Yearly billing: a yearly rule posts once a year, never monthly.
begin;
insert into properties (id, name, address_line1, city, state, zip) values ('00000000-0000-0000-0000-0000000000a1', 'Yearly test', '1 Test', 'Hickory', 'NC', '28601');
insert into units (id, property_id, unit_number) values ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', 'Y1');
insert into leases (id, unit_id, start_date, rent_amount, rent_frequency) values ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a2', '2026-09-01', 6600, 'yearly');
do $$
declare v_rc uuid; n int;
begin
  select id into v_rc from recurring_charges where lease_id = '00000000-0000-0000-0000-0000000000a3';
  perform post_recurring_charges(date '2027-08-31', 0);
  select count(*) into n from charges where recurring_charge_id = v_rc;
  if n <> 1 then raise exception 'yearly rule posted % charges before its 2nd anniversary, expected 1', n; end if;
  perform post_recurring_charges(date '2027-09-01', 0);
  select count(*) into n from charges where recurring_charge_id = v_rc;
  if n <> 2 then raise exception 'yearly rule posted % charges by 2nd anniversary, expected 2', n; end if;
  raise notice 'YEARLY BILLING PASSED';
end $$;
rollback;

-- Weekly billing: posts every 7 days from the start date.
begin;
insert into properties (id, name) values ('00000000-0000-0000-0000-0000000000b1', 'Weekly test');
insert into units (id, property_id, unit_number) values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b1', 'W1');
insert into leases (id, unit_id, start_date, rent_amount) values ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b2', '2026-01-01', 0);
insert into recurring_charges (lease_id, category, description, amount, day_of_month, start_date, frequency)
values ('00000000-0000-0000-0000-0000000000b3', 'RENT', 'Rent', 212.50, 1, '2026-11-06', 'weekly');
do $$
declare n int;
begin
  perform post_recurring_charges(date '2026-11-05', 0);
  select count(*) into n from charges where lease_id = '00000000-0000-0000-0000-0000000000b3'; if n <> 0 then raise exception 'weekly posted early (%)', n; end if;
  perform post_recurring_charges(date '2026-11-27', 0);
  select count(*) into n from charges where lease_id = '00000000-0000-0000-0000-0000000000b3'; if n <> 4 then raise exception 'weekly posted % by 11/27, expected 4 (11/6,13,20,27)', n; end if;
  raise notice 'WEEKLY BILLING PASSED';
end $$;
rollback;
