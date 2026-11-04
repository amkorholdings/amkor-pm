-- Raw data dumps received from other systems (e.g. the Buildium export), processed by scripts/import-dump.ts
create table import_dumps (
  id           uuid primary key default gen_random_uuid(),
  source       text not null,
  received_at  timestamptz not null default now(),
  processed_at timestamptz,
  summary      jsonb,
  data         jsonb not null
);
alter table import_dumps enable row level security;
create policy staff_read on import_dumps for select to authenticated using (is_staff());
