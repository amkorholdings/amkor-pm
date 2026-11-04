-- Stage 2 tests: prospects pipeline + review attention, unit ownership cap, month-to-month rollover.
begin;
do $$
declare v_prop uuid; v_unit uuid; v_unit2 uuid; v_unit3 uuid; v_t uuid; v_l1 uuid; v_l2 uuid; v_l3 uuid; v_o1 uuid; v_o2 uuid; v_p uuid; r jsonb; n int;
begin
  insert into properties (name) values ('S2 Test MHC') returning id into v_prop;
  insert into units (property_id, unit_number, market_rent) values (v_prop, 'A', 800) returning id into v_unit;
  insert into units (property_id, unit_number, market_rent) values (v_prop, 'B', 800) returning id into v_unit2;
  insert into units (property_id, unit_number, market_rent) values (v_prop, 'C', 800) returning id into v_unit3;
  insert into tenants (first_name, last_name, phone, email) values ('Sam', 'Tester', '(828) 555-0101', 'sam@example.com') returning id into v_t;

  -- Prospect sync: phone normalized, tenant matched, review → attention item once.
  insert into prospects (applicant_id, phone, first_name, last_name, lead_stage, human_review_required, review_reason)
  values ('8285550101', '8285550101', 'Sam', 'Tester', 'New Lead', true, 'wants to negotiate rent') returning id into v_p;
  if (select phone from prospects where id = v_p) <> '18285550101' then raise exception 'phone not normalized'; end if;
  if (select tenant_id from prospects where id = v_p) is distinct from v_t then raise exception 'tenant not matched'; end if;
  select count(*) into n from attention_items where thread_key = '18285550101' and headline like 'Applicant needs review:%';
  if n <> 1 then raise exception 'expected 1 attention item, got %', n; end if;
  update prospects set conversation_summary = 'x', human_review_required = true where id = v_p;  -- same reason: no duplicate
  select count(*) into n from attention_items where thread_key = '18285550101' and headline like 'Applicant needs review:%';
  if n <> 1 then raise exception 'duplicate attention item'; end if;
  if prospect_pipeline((select p from prospects p where id = v_p)) <> 'prospect' then raise exception 'pipeline should be prospect'; end if;
  update prospects set income_verification = 'APPROVED' where id = v_p;
  if prospect_pipeline((select p from prospects p where id = v_p)) <> 'applicant' then raise exception 'pipeline should be applicant'; end if;
  raise notice 'PASSED prospects sync / review attention / pipeline';

  -- Ownership cap
  insert into owners (name) values ('Owner One') returning id into v_o1;
  insert into owners (name) values ('Owner Two') returning id into v_o2;
  insert into unit_owners (unit_id, owner_id, percent) values (v_unit, v_o1, 60);
  insert into unit_owners (unit_id, owner_id, percent) values (v_unit, v_o2, 40);
  begin
    insert into unit_owners (unit_id, owner_id, percent) values (v_unit, v_o2, 1);
    raise exception 'ownership over 100 was allowed';
  exception when others then
    if sqlerrm not like 'Ownership of this unit%' then raise; end if;
  end;
  raise notice 'PASSED unit ownership cap';

  -- Rollover: plain lease → month-to-month; voucher lease → renewal flag + task + attention; upcoming voucher end → task.
  insert into leases (unit_id, start_date, end_date, rent_amount) values (v_unit, '2025-11-01', '2026-10-31', 800) returning id into v_l1;
  insert into leases (unit_id, start_date, end_date, rent_amount, assistance) values (v_unit2, '2025-11-01', '2026-10-31', 800, true) returning id into v_l2;
  insert into leases (unit_id, start_date, end_date, rent_amount, assistance) values (v_unit3, '2025-12-01', '2026-12-10', 800, true) returning id into v_l3;
  insert into lease_tenants (lease_id, tenant_id, is_primary) values (v_l1, v_t, true), (v_l2, v_t, true), (v_l3, v_t, true);
  r := rollover_leases('2026-11-03');
  if (r->>'rolled_to_mtm')::int <> 1 or (r->>'renewals_flagged')::int <> 1 or (r->>'renewal_tasks')::int <> 1 then raise exception 'rollover counts %', r; end if;
  if (select end_date from leases where id = v_l1) is not null or (select renewal_flag from leases where id = v_l1) <> 'mtm_rolled' then raise exception 'plain lease not rolled'; end if;
  if (select end_date from leases where id = v_l2) <> '2026-10-31' or (select renewal_flag from leases where id = v_l2) <> 'renew_needed' then raise exception 'voucher lease changed wrongly'; end if;
  if (select count(*) from tasks where lease_id = v_l2 and source = 'rollover') <> 1 then raise exception 'renewal task missing'; end if;
  if (select count(*) from attention_items where headline like 'Lease renewal needed%') <> 1 then raise exception 'renewal attention missing'; end if;
  if (select count(*) from tasks where lease_id = v_l3 and source = 'rollover') <> 1 then raise exception 'upcoming renewal task missing'; end if;
  r := rollover_leases('2026-11-04');   -- idempotent
  if (r->>'rolled_to_mtm')::int <> 0 or (r->>'renewals_flagged')::int <> 0 or (r->>'renewal_tasks')::int <> 0 then raise exception 'rollover not idempotent %', r; end if;
  raise notice 'PASSED month-to-month rollover';
end $$;
rollback;
