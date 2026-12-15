-- Tony 2.0, phase 1 (16 Dec): the game engine.
--
-- xp_events: every gain and loss is one row, written once. Its key names the thing that happened
-- ("done:42:2026-12-16", "plan:2026-12-17", "prayer:2026-12-16:Asr"), so the same thing never counts twice,
-- and its reason is the line in his log ("Thursday not planned the night before"). Levels are worked out
-- from the sums (xp_totals).
-- expenses: spending he logs ("spent 45k on taxi"), in so'm.
-- settings.game: when Season 1 began, the highest level reached (it never drops), and the category levels
-- last told.
-- Safe to run again.

create table if not exists public.xp_events (
  id          bigint generated always as identity primary key,
  key         text not null unique,
  -- The local day it counts for.
  day         date not null,
  category    text not null check (category in ('discipline', 'body', 'mind', 'work', 'finance', 'sleep', 'faith')),
  -- Signed: a loss is negative.
  points      integer not null,
  reason      text not null,
  task_id     bigint,
  created_at  timestamptz not null default now()
);
create index if not exists xp_events_day_idx on public.xp_events (day);
create index if not exists xp_events_category_day_idx on public.xp_events (category, day);
create index if not exists xp_events_task_idx on public.xp_events (task_id) where task_id is not null;

create table if not exists public.expenses (
  id          bigint generated always as identity primary key,
  amount      bigint not null check (amount >= 0),
  category    text not null check (category in ('food', 'transport', 'content', 'family', 'other')),
  note        text,
  spent_on    date not null,
  created_at  timestamptz not null default now()
);
create index if not exists expenses_spent_on_idx on public.expenses (spent_on);

alter table public.settings add column if not exists game jsonb;

-- Sums per category between two days (both optional), so a level never needs every row.
create or replace function public.xp_totals(from_day date default null, to_day date default null)
returns table (category text, points bigint)
language sql
stable
set search_path = public
as $$
  select e.category, coalesce(sum(e.points), 0)::bigint
  from public.xp_events e
  where (from_day is null or e.day >= from_day) and (to_day is null or e.day <= to_day)
  group by e.category
$$;

-- New tables: row level security on, the server role granted access, nobody else.
alter table public.xp_events enable row level security;
alter table public.expenses enable row level security;
grant select, insert, update, delete on public.xp_events to service_role;
grant select, insert, update, delete on public.expenses to service_role;
revoke all on public.xp_events from anon, authenticated;
revoke all on public.expenses from anon, authenticated;
-- The settings grants cover the new column; restated so this file stands on its own.
grant select, insert, update, delete on public.settings to service_role;
-- Only the server calls the sums.
revoke execute on function public.xp_totals(date, date) from public, anon, authenticated;
grant execute on function public.xp_totals(date, date) to service_role;
