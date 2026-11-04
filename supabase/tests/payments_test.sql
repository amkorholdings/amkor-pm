-- Payments on Increase: method values, trust position from allocations, tenant access. Raises on failure.
\set ON_ERROR_STOP on
begin;
insert into properties (id, name, city, state) values ('00000000-0000-0000-0000-0000000000a1', 'Trust Test', 'Hickory', 'NC');
insert into units (id, property_id, unit_number, market_rent) values ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', '1', 800);
insert into tenants (id, first_name, last_name) values ('00000000-0000-0000-0000-0000000000a3', 'Trust', 'Tenant');
insert into leases (id, unit_id, start_date, rent_amount) values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a2', '2026-11-01', 800);
insert into lease_tenants values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a3', true);
insert into charges (lease_id, category, description, amount, due_date)
values ('00000000-0000-0000-0000-0000000000a4', 'DEPOSIT', 'Security deposit', 1600, '2026-11-01');
select post_recurring_charges('2026-11-01');

do $$
declare pos record; pay uuid; pay2 uuid;
begin
  -- A Stripe payment before payout: not on Increase yet, so nothing belongs in trust.
  insert into payments (lease_id, amount, payment_date, method, source, stripe_payment_intent_id, landed_account)
  values ('00000000-0000-0000-0000-0000000000a4', 2000, '2026-11-01', 'card', 'portal', 'pi_test_1', 'operating') returning id into pay;
  select * into pos from lease_trust_position('00000000-0000-0000-0000-0000000000a4');
  if pos.target <> 0 then raise 'target before payout %', pos.target; end if;

  -- After payout: the deposit charge (applied first) belongs in trust.
  update payments set stripe_payout_id = 'po_1' where id = pay;
  select * into pos from lease_trust_position('00000000-0000-0000-0000-0000000000a4');
  if pos.target <> 1600 or pos.landed <> 0 or pos.moved <> 0 then raise 'after payout % % %', pos.target, pos.landed, pos.moved; end if;

  -- The move is recorded; then the payment is charged back: target drops to 0 and 1600 must come back out.
  insert into trust_transfers (lease_id, amount, idempotency_key, status) values ('00000000-0000-0000-0000-0000000000a4', 1600, 'k1', 'complete');
  update payments set returned_at = now() where id = pay;
  select * into pos from lease_trust_position('00000000-0000-0000-0000-0000000000a4');
  if pos.target <> 0 or pos.moved <> 1600 then raise 'after return % %', pos.target, pos.moved; end if;

  -- Money sent to the deposit number: landed in trust; only the deposit part is target.
  insert into payments (lease_id, amount, payment_date, method, source, increase_transfer_id, landed_account)
  values ('00000000-0000-0000-0000-0000000000a4', 2000, '2026-11-02', 'bank_transfer', 'increase', 'iat_1', 'trust') returning id into pay2;
  select * into pos from lease_trust_position('00000000-0000-0000-0000-0000000000a4');
  if pos.target <> 1600 or pos.landed <> 2000 then raise 'deposit number % %', pos.target, pos.landed; end if;

  -- Imported or cash payments never count.
  insert into payments (lease_id, amount, payment_date, method, source) values ('00000000-0000-0000-0000-0000000000a4', 100, '2026-10-01', 'cash', 'import');
  select * into pos from lease_trust_position('00000000-0000-0000-0000-0000000000a4');
  if pos.target <> 1500 then raise 'cash paid deposit first, so trust target is % not 1500', pos.target; end if;

  -- One active autopay per lease; a setup intent makes one enrollment, ever.
  insert into autopay_enrollments (lease_id, tenant_id, stripe_payment_method_id, method_type, label, setup_intent_id)
  values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a3', 'pm_1', 'card', 'Visa', 'seti_1');
  begin
    insert into autopay_enrollments (lease_id, tenant_id, stripe_payment_method_id, method_type, label, setup_intent_id)
    values ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a3', 'pm_2', 'card', 'Visa', 'seti_2');
    raise 'second active autopay allowed';
  exception when unique_violation then null; end;

  -- Two bank numbers per unit, one of each kind.
  insert into unit_bank_numbers values ('an_r', '00000000-0000-0000-0000-0000000000a2', 'rent', '111', '123308582', 'acct_op', now());
  insert into unit_bank_numbers values ('an_d', '00000000-0000-0000-0000-0000000000a2', 'deposit', '222', '123308582', 'acct_tr', now());
  begin
    insert into unit_bank_numbers values ('an_x', '00000000-0000-0000-0000-0000000000a2', 'rent', '333', '123308582', 'acct_op', now());
    raise 'second rent number allowed';
  exception when unique_violation then null; end;
  raise notice 'PAYMENTS TRUST PASSED';
end $$;

-- Tenant access: own bank numbers and autopay; no settings secrets; portal_settings works.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000b1', 'trust@example.com');
update profiles set role = 'tenant', tenant_id = '00000000-0000-0000-0000-0000000000a3' where id = '00000000-0000-0000-0000-0000000000b1';
insert into profiles (id, role, tenant_id) select '00000000-0000-0000-0000-0000000000b1', 'tenant', '00000000-0000-0000-0000-0000000000a3'
  where not exists (select 1 from profiles where id = '00000000-0000-0000-0000-0000000000b1');
grant select on all tables in schema public to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
do $$
begin
  if (select count(*) from unit_bank_numbers) <> 2 then raise 'tenant should see 2 bank numbers'; end if;
  if (select count(*) from autopay_enrollments) <> 1 then raise 'tenant should see own autopay'; end if;
  if (select count(*) from settings) <> 0 then raise 'tenant can still read settings'; end if;
  if (select count(*) from app_secrets) <> 0 then raise 'tenant can read secrets'; end if;
  if (select count(*) from trust_transfers) <> 0 then raise 'tenant can read trust transfers'; end if;
  if (select cash_payment_note from portal_settings) not ilike '%Western Union%' then raise 'portal_settings note'; end if;
  raise notice 'PAYMENTS RLS PASSED';
end $$;
reset role;

-- Staff who aren't the manager can't relink numbers or change payment settings; other settings still save.
update profiles set role = 'staff', tenant_id = null where id = '00000000-0000-0000-0000-0000000000b1';
grant insert, update, delete on unit_bank_numbers, settings to authenticated;
set local role authenticated;
do $$
begin
  begin
    update settings set card_fee_percent = 3 where id = 1;
    raise 'staff changed the card fee';
  exception when raise_exception then
    if sqlerrm not like 'Only the manager%' then raise; end if;
  end;
  update settings set cash_payment_note = cash_payment_note where id = 1;
  delete from unit_bank_numbers;
  if (select count(*) from unit_bank_numbers) <> 2 then raise 'staff deleted bank number links'; end if;
  raise notice 'PAYMENTS MANAGER GUARD PASSED';
end $$;
reset role;

-- A former tenant no longer sees the unit's numbers.
update profiles set role = 'tenant', tenant_id = '00000000-0000-0000-0000-0000000000a3' where id = '00000000-0000-0000-0000-0000000000b1';
update leases set status = 'ended' where id = '00000000-0000-0000-0000-0000000000a4';
set local role authenticated;
do $$
begin
  if (select count(*) from unit_bank_numbers) <> 0 then raise 'former tenant still sees bank numbers'; end if;
  raise notice 'PAYMENTS FORMER TENANT PASSED';
end $$;
reset role;
rollback;
