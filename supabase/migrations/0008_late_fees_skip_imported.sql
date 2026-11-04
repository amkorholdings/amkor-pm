-- Late fees only on charges amkor-pm posted itself. Balances imported from Buildium were already past due under
-- Buildium's own late-fee rules at cutover, so re-assessing 5% on them here double-charges tenants.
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
     and l.late_fee_type <> 'none' and l.late_fee_amount > 0
     and o.due_date + l.grace_days < p_as_of
     and not exists (select 1 from charges f where f.related_charge_id = o.id and f.category = 'LATE_FEE')
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
