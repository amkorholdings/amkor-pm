-- Daily-digest review links (Eric 12/7/2026): every item in the "files waiting on you" text gets its own link.
-- Eric opens it (no sign-in, expires after 7 days), answers, and the answer is saved on the person's file and sent to the agents.

create table if not exists review_items (
  id            uuid primary key default gen_random_uuid(),
  token         text not null unique,
  kind          text not null default 'applicant',        -- applicant | tenant | task | other
  subject_name  text,
  phone         text,
  phone_key     text,                                       -- last 10 digits, for matching
  email         text,
  prospect_id   uuid references prospects(id) on delete set null,
  tenant_id     uuid references tenants(id) on delete set null,
  headline      text not null,
  detail        text,
  source        text,                                       -- e.g. make-96405, make-89421
  source_key    text,                                       -- dedupe: same open item keeps its link
  status        text not null default 'open',               -- open | answered | closed
  seen_at       timestamptz,
  responded_at  timestamptz,
  expires_at    timestamptz not null default now() + interval '7 days',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists review_items_phone_idx on review_items (phone_key);
create index if not exists review_items_open_src_idx on review_items (source_key) where status = 'open';

create table if not exists review_batches (
  id          uuid primary key default gen_random_uuid(),
  token       text not null unique,
  item_ids    uuid[] not null default '{}',
  expires_at  timestamptz not null default now() + interval '7 days',
  created_at  timestamptz not null default now()
);

create table if not exists review_responses (
  id              uuid primary key default gen_random_uuid(),
  review_item_id  uuid references review_items(id) on delete set null,
  prospect_id     uuid references prospects(id) on delete set null,
  tenant_id       uuid references tenants(id) on delete set null,
  phone           text,
  phone_key       text,
  subject_name    text,
  decision        text,                                     -- approve | decline | more_info | note
  message         text,
  forward_status  text,                                     -- sent | HTTP 4xx | no webhook | failed
  forwarded_at    timestamptz,
  agent_result    text,
  agent_result_at timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists review_responses_phone_idx on review_responses (phone_key, created_at desc);
create index if not exists review_responses_prospect_idx on review_responses (prospect_id);
create index if not exists review_responses_tenant_idx on review_responses (tenant_id);

-- Documents kept on a person's file for the agents: income verification report (one current report per person —
-- a new review replaces the old one), rental application, ID check, other.
create table if not exists person_documents (
  id           uuid primary key default gen_random_uuid(),
  phone        text,
  phone_key    text,
  email        text,
  subject_name text,
  prospect_id  uuid references prospects(id) on delete set null,
  tenant_id    uuid references tenants(id) on delete set null,
  kind         text not null,                               -- income_report | application | id_check | other
  title        text,
  url          text,
  summary      text,
  data         jsonb not null default '{}'::jsonb,
  source       text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists person_documents_one_income_report on person_documents (phone_key) where kind = 'income_report' and phone_key is not null;
create index if not exists person_documents_phone_idx on person_documents (phone_key, kind);
create index if not exists person_documents_prospect_idx on person_documents (prospect_id);
create index if not exists person_documents_tenant_idx on person_documents (tenant_id);

alter table settings add column if not exists review_response_webhook text;

alter table review_items enable row level security;
alter table review_batches enable row level security;
alter table review_responses enable row level security;
alter table person_documents enable row level security;
create policy staff_all on review_items for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on review_batches for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on review_responses for all to authenticated using (is_staff()) with check (is_staff());
create policy staff_all on person_documents for all to authenticated using (is_staff()) with check (is_staff());
