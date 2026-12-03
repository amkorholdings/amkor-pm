-- Buildium-linked leases (leases.buildium_id) are billed in Buildium; the daily delta import brings those charges here.
-- amkor-pm only posts recurring charges and late fees on its own leases, or Buildium tenants get billed twice.
create or replace function post_recurring_charges(p_as_of date default current_date, p_days_ahead int default 0)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into charges (lease_id, category, description, amount, due_date, recurring_charge_id, source)
  select rc.lease_id, rc.category,
         rc.description || ' — ' || case rc.frequency when 'yearly' then to_char(d.due, 'YYYY') when 'weekly' then to_char(d.due, 'Mon DD') else to_char(d.due, 'Mon YYYY') end,
         rc.amount, d.due, rc.id, 'recurring'
    from recurring_charges rc
    join leases l on l.id = rc.lease_id and l.status in ('active','eviction') and l.buildium_id is null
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

create or replace function assess_late_fees(p_as_of date default current_date)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into charges (lease_id, category, description, amount, due_date, related_charge_id, source)
  select o.lease_id, 'LATE_FEE', 'Late fee — ' || o.description,
         case l.late_fee_type when 'flat' then l.late_fee_amount
                              else round(o.amount * l.late_fee_amount / 100, 2) end,
         p_as_of, o.id, 'late_fee'
    from open_charges o
    join charges ch on ch.id = o.id
    join leases l on l.id = o.lease_id
   where o.category in ('RENT','LOT_RENT')
     and ch.source not like 'import:%'
     and l.status in ('active','eviction')
     and l.buildium_id is null
     and l.late_fee_type <> 'none' and l.late_fee_amount > 0
     and o.due_date + l.grace_days < p_as_of
     and not exists (select 1 from charges f where f.related_charge_id = o.id and f.category = 'LATE_FEE')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
