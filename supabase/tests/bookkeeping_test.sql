-- Bookkeeping: balanced entries, editable until the tax year is filed, audit, reports, depreciation.
begin;
do $$
declare o uuid; p uuid; u uuid; v uuid; e1 uuid; e2 uuid; n int; x numeric; ok boolean;
begin
  insert into owners (name, entity_kind) values ('BK Test Land Trust', 'land_trust') returning id into o;
  insert into properties (name, owner_id) values ('BK Test MHC', o) returning id into p;
  insert into units (property_id, unit_number) values (p, '7') returning id into u;
  insert into vendors (name, is_1099) values ('BK Handyman', true) returning id into v;

  -- Balanced rent receipt posts.
  e1 := post_journal_entry(jsonb_build_object('owner_id', o, 'entry_date', '2025-03-01', 'memo', 'rent',
          'lines', jsonb_build_array(jsonb_build_object('account_code','1000','debit',1499,'property_id',p,'unit_id',u),
                                     jsonb_build_object('account_code','4000','credit',1499,'property_id',p,'unit_id',u))));
  -- Unbalanced is rejected (checked at commit, so force it now).
  ok := false;
  begin
    perform post_journal_entry(jsonb_build_object('owner_id', o, 'entry_date', '2025-03-02',
          'lines', jsonb_build_array(jsonb_build_object('account_code','1000','debit',100), jsonb_build_object('account_code','4000','credit',90))));
    set constraints all immediate;
  exception when others then ok := true;
  end;
  if not ok then raise exception 'unbalanced entry was accepted'; end if;
  set constraints all deferred;

  -- Past months stay editable; edits are audited.
  perform update_journal_entry(e1, '{"entry_date":"2025-03-02","lines":[{"account_code":"1000","debit":1500},{"account_code":"4000","credit":1500}]}', 'test');
  select sum(debit) into x from journal_lines where journal_entry_id = e1;
  if x <> 1500 then raise exception 'edit did not apply'; end if;
  if (select count(*) from journal_audit where journal_entry_id = e1) <> 1 then raise exception 'edit not audited'; end if;
  raise notice 'BOOKKEEPING EDIT PASSED';

  -- 1099 repair paid from checking.
  e2 := post_journal_entry(jsonb_build_object('owner_id', o, 'entry_date', '2026-04-10', 'memo', 'plumbing',
          'lines', jsonb_build_array(jsonb_build_object('account_code','5092','debit',700,'property_id',p,'vendor_id',v),
                                     jsonb_build_object('account_code','1000','credit',700,'vendor_id',v))));
  select total_paid into x from vendor_1099 where vendor_id = v and tax_year = 2026;
  if x <> 700 then raise exception '1099 total wrong: %', x; end if;
  select amount into x from schedule_e where owner_id = o and tax_year = 2026 and schedule_e_line = '14';
  if x <> 700 then raise exception 'schedule E line 14 wrong: %', x; end if;
  raise notice 'BOOKKEEPING REPORTS PASSED';

  -- Filing locks the year.
  insert into filed_tax_years (owner_id, tax_year) values (o, 2025);
  ok := false;
  begin perform delete_journal_entry(e1, 'test'); exception when others then ok := true; end;
  if not ok then raise exception 'filed year was editable'; end if;
  perform delete_journal_entry(e2, 'test');   -- 2026 still open
  if exists (select 1 from journal_entries where id = e2) then raise exception 'delete failed'; end if;
  raise notice 'BOOKKEEPING FILED LOCK PASSED';

  -- Depreciation: $275,000 residential placed in service 7/15/2025.
  insert into fixed_assets (owner_id, description, placed_in_service, cost_basis) values (o, 'Building', '2025-07-15', 275000);
  select depreciation_for_year(a, 2025) into x from fixed_assets a where owner_id = o;
  if x <> 4583.33 then raise exception 'depreciation 2025 wrong: %', x; end if;
  raise notice 'BOOKKEEPING DEPRECIATION PASSED';
end $$;
rollback;
