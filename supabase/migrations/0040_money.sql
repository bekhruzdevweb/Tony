-- Tony 2.0, 17 Dec: Money with what comes in ("I would like to track not just my expenses").
-- income: money he earns ("+4.5m salary", "+300k lesson Aziz"), in so'm, by source. The sources (salary, groups,
-- lessons, content, other) are checked in code, so a new one needs no database change.
-- settings.budget: the month's budget and each spending category's limit, from the Money page.
-- Safe to run again.

create table if not exists public.income (
  id           bigint generated always as identity primary key,
  amount       bigint not null check (amount > 0),
  source       text not null,
  note         text,
  received_on  date not null,
  created_at   timestamptz not null default now()
);
create index if not exists income_received_on_idx on public.income (received_on);

alter table public.settings add column if not exists budget jsonb;

-- New table: row level security on, the server role granted access, nobody else.
alter table public.income enable row level security;
grant select, insert, update, delete on public.income to service_role;
revoke all on public.income from anon, authenticated;
-- The settings grants cover the new column; restated so this file stands on its own.
grant select, insert, update, delete on public.settings to service_role;
