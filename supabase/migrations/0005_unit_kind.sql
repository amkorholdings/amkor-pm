-- What kind of rental a unit is; lots are advertised for tenant-owned homes.
alter table units add column kind text not null default 'home' check (kind in ('home','lot','apartment','house','other'));
update units set kind = 'lot' where accessibility ilike '%VACANT LOT%' or unit_number ilike '%lot%';
update units set accessibility = null where accessibility ilike '%VACANT LOT%';
