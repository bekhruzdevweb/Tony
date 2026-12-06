-- Phase T (7 Dec): the 12-week year. One cycle of 84 days with up to three goals; Phase U: the Sunday talk about the week.
create table if not exists public.cycles (
  id          bigint generated always as identity primary key,
  start_on    date not null,
  created_at  timestamptz not null default now()
);
create table if not exists public.cycle_goals (
  id          bigint generated always as identity primary key,
  cycle_id    bigint not null references public.cycles (id) on delete cascade,
  title       text not null check (length(btrim(title)) > 0),
  done        boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists cycle_goals_cycle_idx on public.cycle_goals (cycle_id);
-- Only the server reads and writes them: row level security on with no policies, and the grants they need.
alter table public.cycles enable row level security;
alter table public.cycle_goals enable row level security;
grant select, insert, update, delete on public.cycles to service_role;
grant select, insert, update, delete on public.cycle_goals to service_role;
-- The Sunday talk in progress: when it began and the facts Tony has in front of him while it lasts.
alter table public.settings add column if not exists week_review jsonb;
grant select, insert, update, delete on public.settings to service_role;
