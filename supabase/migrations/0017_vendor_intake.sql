-- Vendor intake: contractors apply through the public /vendor-signup form.
alter table vendors
  add column if not exists services      text,
  add column if not exists service_area  text,
  add column if not exists website       text,
  add column if not exists photo_urls    text[] not null default '{}',
  add column if not exists insured       boolean,
  add column if not exists license_info  text,
  add column if not exists rate_notes    text,
  add column if not exists source        text not null default 'staff',
  add column if not exists review_status text not null default 'approved'
    check (review_status in ('new','approved','declined'));

-- Public bucket for the work photos contractors upload (served to staff, uploaded by the server only).
insert into storage.buckets (id, name, public) values ('vendor-photos', 'vendor-photos', true)
on conflict (id) do nothing;
create policy "vendor photos are public" on storage.objects for select using (bucket_id = 'vendor-photos');
