-- Mirror of the Google "Evictions" calendar (and any other external calendar) so dates show inside amkor-pm.
create table calendar_events (
  id          uuid primary key default gen_random_uuid(),
  source      text not null,                 -- e.g. google:evictions
  external_id text not null,                 -- Google event id
  ical_uid    text,
  title       text not null,
  description text,
  location    text,
  starts_at   timestamptz not null,
  ends_at     timestamptz,
  all_day     boolean not null default false,
  status      text not null default 'confirmed',
  html_link   text,
  updated_at  timestamptz not null default now(),
  unique (source, external_id)
);
create index calendar_events_time_idx on calendar_events (starts_at);
alter table calendar_events enable row level security;
create policy staff_all on calendar_events for all to authenticated using (is_staff()) with check (is_staff());
alter table settings add column evictions_calendar_id text not null default '';
