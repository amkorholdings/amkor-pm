-- Billing frequency: some leases (tenant-owned homes on lot rent, prepaid handyman deals) bill yearly, not monthly.
alter table recurring_charges
  add column frequency text not null default 'monthly' check (frequency in ('monthly','quarterly','yearly'));
alter table leases
  add column rent_frequency text not null default 'monthly' check (rent_frequency in ('monthly','quarterly','yearly'));

-- Post every recurring charge whose due date is on or before as_of + days_ahead, honoring its frequency.
-- Due dates step from start_date by 1 month / 3 months / 1 year, on day_of_month.
create or replace function post_recurring_charges(p_as_of date default current_date, p_days_ahead int default 0)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into charges (lease_id, category, description, amount, due_date, recurring_charge_id, source)
  select rc.lease_id, rc.category,
         rc.description || ' — ' || case rc.frequency when 'yearly' then to_char(d.due, 'YYYY') else to_char(d.due, 'Mon YYYY') end,
         rc.amount, d.due, rc.id, 'recurring'
    from recurring_charges rc
    join leases l on l.id = rc.lease_id and l.status in ('active','eviction')
    cross join lateral (
      select make_date(extract(year from m)::int, extract(month from m)::int, rc.day_of_month) as due
        from generate_series(date_trunc('month', rc.start_date),
                             date_trunc('month', p_as_of + p_days_ahead),
                             case rc.frequency when 'yearly' then interval '1 year' when 'quarterly' then interval '3 months' else interval '1 month' end) m
    ) d
   where d.due >= rc.start_date
     and d.due <= p_as_of + p_days_ahead
     and (rc.end_date is null or d.due <= rc.end_date)
     and (l.end_date is null or d.due <= l.end_date or l.status = 'eviction')
     and not exists (select 1 from charges c where c.recurring_charge_id = rc.id and c.due_date = d.due)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lease insert trigger: carry the lease's rent frequency onto its rent rule.
create or replace function trg_lease_rent_rule() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rent_amount > 0 then
    insert into recurring_charges (lease_id, category, description, amount, day_of_month, start_date, end_date, frequency)
    values (new.id, 'RENT', 'Rent', new.rent_amount, new.rent_due_day, new.start_date, new.end_date, new.rent_frequency);
  end if;
  update units set status = 'occupied' where id = new.unit_id and new.status in ('active','eviction');
  return new;
end $$;

-- rent_roll shows the lease's billing cycle so a yearly $6,600 is not read as monthly.
create or replace view rent_roll with (security_invoker = true) as
select p.id as property_id, p.name as property_name,
       u.id as unit_id, u.unit_number, u.status as unit_status, u.beds, u.baths, u.market_rent,
       l.id as lease_id, l.status as lease_status, l.start_date, l.end_date, l.rent_amount,
       (select string_agg(t.first_name || ' ' || t.last_name, ', ' order by lt.is_primary desc, t.last_name)
          from lease_tenants lt join tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as tenant_names,
       b.balance, b.past_due, b.oldest_unpaid_due, b.last_payment_date,
       l.rent_frequency
  from units u
  join properties p on p.id = u.property_id
  left join leases l on l.unit_id = u.id and l.status in ('active','eviction')
  left join lease_balances b on b.lease_id = l.id;
