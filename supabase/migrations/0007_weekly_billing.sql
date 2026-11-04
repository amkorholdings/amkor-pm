-- Weekly billing (e.g. Homestead 509-A pays $212.50 every Friday). Weekly rules step 7 days from start_date; day_of_month is ignored.
alter table recurring_charges drop constraint if exists recurring_charges_frequency_check;
alter table recurring_charges add constraint recurring_charges_frequency_check check (frequency in ('weekly','monthly','quarterly','yearly'));
alter table leases drop constraint if exists leases_rent_frequency_check;
alter table leases add constraint leases_rent_frequency_check check (rent_frequency in ('weekly','monthly','quarterly','yearly'));

create or replace function post_recurring_charges(p_as_of date default current_date, p_days_ahead int default 0)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into charges (lease_id, category, description, amount, due_date, recurring_charge_id, source)
  select rc.lease_id, rc.category,
         rc.description || ' — ' || case rc.frequency when 'yearly' then to_char(d.due, 'YYYY') when 'weekly' then to_char(d.due, 'Mon DD') else to_char(d.due, 'Mon YYYY') end,
         rc.amount, d.due, rc.id, 'recurring'
    from recurring_charges rc
    join leases l on l.id = rc.lease_id and l.status in ('active','eviction')
    cross join lateral (
      select case when rc.frequency = 'weekly' then m::date
                  else make_date(extract(year from m)::int, extract(month from m)::int, rc.day_of_month) end as due
        from generate_series(case when rc.frequency = 'weekly' then rc.start_date::timestamp else date_trunc('month', rc.start_date) end,
                             (p_as_of + p_days_ahead)::timestamp,
                             case rc.frequency when 'weekly' then interval '7 days' when 'yearly' then interval '1 year' when 'quarterly' then interval '3 months' else interval '1 month' end) m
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
