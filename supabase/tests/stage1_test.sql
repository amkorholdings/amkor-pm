\set ON_ERROR_STOP on
begin;
insert into tenants (id, first_name, last_name) values ('00000000-0000-0000-0000-0000000000b1', 'Maint', 'Tester');
insert into maintenance_requests (title, description, priority, tenant_id) values ('Burst pipe', 'Water everywhere', 'emergency', '00000000-0000-0000-0000-0000000000b1');
insert into maintenance_requests (title, priority) values ('Dripping faucet', 'normal');
do $$ begin
  if (select count(*) from attention_items where headline = 'Maintenance emergency: Burst pipe' and priority = 'high'
        and tenant_id = '00000000-0000-0000-0000-0000000000b1' and person_name = 'Maint Tester' and detail = 'Water everywhere') <> 1 then
    raise 'emergency attention item missing';
  end if;
  if (select count(*) from attention_items where headline like 'Maintenance emergency:%') <> 1 then raise 'non-emergency created attention'; end if;
  raise notice 'MAINTENANCE ATTENTION PASSED';
end $$;
rollback;
