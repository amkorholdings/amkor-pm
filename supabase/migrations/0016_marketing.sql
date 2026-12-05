-- Marketing module: manual channel posts (Facebook Marketplace, Craigslist, ...) with renewal tracking,
-- syndication/feed partner applications, and per-source listing metrics.

create table listing_posts (
  id              uuid primary key default gen_random_uuid(),
  unit_id         uuid not null references units(id) on delete cascade,
  channel         text not null check (channel in ('facebook','craigslist','nextdoor','zillow_manual','other')),
  external_url    text,
  posted_at       timestamptz not null default now(),
  posted_by       text,
  renew_every_days int not null default 7,
  next_renew_on   date,
  status          text not null check (status in ('active','expired','removed')) default 'active',
  notes           text,
  created_at      timestamptz not null default now()
);
create index listing_posts_status_renew_idx on listing_posts (status, next_renew_on);
create index listing_posts_unit_idx on listing_posts (unit_id);

create table syndication_partners (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique,
  name          text not null,
  kind          text not null check (kind in ('feed','manual','partner')),
  feed_url      text,
  apply_url     text,
  contact       text,
  status        text not null check (status in ('not_started','applied','testing','approved','live','declined','paused')) default 'not_started',
  applied_on    date,
  approved_on   date,
  account_email text,
  notes         text,
  updated_at    timestamptz not null default now()
);

insert into syndication_partners (key, name, kind, feed_url, apply_url, notes) values
  ('zillow', 'Zillow / Trulia / HotPads', 'feed', '/feeds/zillow.xml', 'https://www.zillowgroup.com/developers/',
   'Rentals Feed Integrations intake form; 4–6 weeks testing; NC may require a paid listing agreement — rentalfeedinquiries@zillowgroup.com'),
  ('apartments', 'Apartments.com network (Apartments.com, ForRent, ApartmentFinder; syndicates to Facebook Marketplace)', 'feed', '/feeds/mits.xml', 'https://www.apartments.com/advertise/', null),
  ('zumper', 'Zumper / PadMapper', 'feed', '/feeds/mits.xml', 'https://www.zumper.com/partners', null),
  ('rent', 'Rent.com / Redfin rentals', 'feed', '/feeds/mits.xml', 'https://www.rent.com/advertise', null),
  ('facebook', 'Facebook Marketplace', 'manual', null, 'https://www.facebook.com/marketplace/create/rental', null),
  ('craigslist', 'Craigslist', 'manual', null, 'https://post.craigslist.org/', null),
  ('affordable', 'AffordableHousing.com (Section 8 listings, free)', 'manual', null, 'https://www.affordablehousing.com/', null);

create table listing_metrics (
  id           uuid primary key default gen_random_uuid(),
  unit_id      uuid not null references units(id) on delete cascade,
  source       text not null,
  metric_date  date not null,
  views        int not null default 0,
  leads        int not null default 0,
  unique (unit_id, source, metric_date)
);

alter table listing_posts enable row level security;
alter table syndication_partners enable row level security;
alter table listing_metrics enable row level security;
create policy staff_all on listing_posts for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on syndication_partners for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on listing_metrics for all to authenticated using (is_staff()) with check (is_staff());

select 'migration 0016 applied' as result;
