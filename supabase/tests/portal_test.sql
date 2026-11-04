\set ON_ERROR_STOP on
begin;
insert into properties (id, name, city, state, zip, address_line1) values ('00000000-0000-0000-0000-000000000001', 'Cedar St', 'Connelly Springs', 'NC', '28612', '8364 Cedar St');
insert into units (id, property_id, unit_number, market_rent, beds, baths, listed, available_date, description)
values ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', '1', 975, 2, 1, true, '2026-11-01', 'Nice home');
insert into unit_payment_accounts (unit_id, account_number) values ('00000000-0000-0000-0000-000000000011', '123456789');
insert into tenants (id, first_name, last_name, email) values ('00000000-0000-0000-0000-000000000021', 'Test', 'Tenant', 'Tenant@Example.com');
insert into leases (id, unit_id, start_date, rent_amount) values ('00000000-0000-0000-0000-000000000031', '00000000-0000-0000-0000-000000000011', '2026-10-01', 975);
insert into lease_tenants values ('00000000-0000-0000-0000-000000000031', '00000000-0000-0000-0000-000000000021', true);

-- first signup = manager; second matches the tenant by email (case-insensitive); third linked by invite metadata
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'eric@example.com');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a2', 'tenant@example.com');
insert into tenants (id, first_name, last_name) values ('00000000-0000-0000-0000-000000000022', 'Invited', 'Person');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000a3', 'other@example.com', '{"tenant_id":"00000000-0000-0000-0000-000000000022"}');
do $$ begin
  if (select role from profiles where id = '00000000-0000-0000-0000-0000000000a1') <> 'manager' then raise 'first user not manager'; end if;
  if (select tenant_id from profiles where id = '00000000-0000-0000-0000-0000000000a2') <> '00000000-0000-0000-0000-000000000021' then raise 'email auto-link failed'; end if;
  if (select tenant_id from profiles where id = '00000000-0000-0000-0000-0000000000a3') <> '00000000-0000-0000-0000-000000000022' then raise 'invite metadata link failed'; end if;
  raise notice 'SIGNUP LINKING PASSED';
end $$;

-- listing_updated_at bumps on listing edits and photo changes, not on unrelated edits
do $$ declare t0 timestamptz; begin
  select listing_updated_at into t0 from units where id = '00000000-0000-0000-0000-000000000011';
  perform pg_sleep(0.01);
  update units set accessibility = 'ramp' where id = '00000000-0000-0000-0000-000000000011';
  if (select listing_updated_at from units where id = '00000000-0000-0000-0000-000000000011') <> t0 then raise 'touched on accessibility edit'; end if;
  update units set market_rent = 1000 where id = '00000000-0000-0000-0000-000000000011';
  if (select listing_updated_at from units where id = '00000000-0000-0000-0000-000000000011') <= t0 then raise 'not touched on rent edit'; end if;
  select listing_updated_at into t0 from units where id = '00000000-0000-0000-0000-000000000011';
  perform pg_sleep(0.01);
  insert into unit_photos (unit_id, path, url) values ('00000000-0000-0000-0000-000000000011', 'x/1.jpg', 'https://x/1.jpg');
  if (select listing_updated_at from units where id = '00000000-0000-0000-0000-000000000011') <= t0 then raise 'not touched on photo'; end if;
  raise notice 'LISTING TOUCH PASSED';
end $$;

grant usage on schema public to authenticated, anon;
grant select on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ begin
  if (select account_number from unit_payment_accounts) <> '123456789' then raise 'tenant cannot see own unit account'; end if;
  if (select count(*) from settings) <> 0 then raise 'tenant can read all settings'; end if;
  if (select count(*) from portal_settings) <> 1 then raise 'tenant cannot read portal settings'; end if;
  raise notice 'TENANT PORTAL RLS PASSED';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
do $$ begin
  if (select count(*) from unit_payment_accounts) <> 0 then raise 'other tenant sees unit account'; end if;
  raise notice 'OTHER TENANT RLS PASSED';
end $$;
reset role;
set local role anon;
do $$ begin
  if (select count(*) from units) <> 0 then raise 'anon can read units'; end if;
  if (select count(*) from unit_payment_accounts) <> 0 then raise 'anon can read accounts'; end if;
  raise notice 'ANON RLS PASSED';
end $$;
reset role;
rollback;
