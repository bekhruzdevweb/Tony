-- Tony 2.0, 17 Dec: Body and Sleep become one category, Health (his correction: "body and sleep can be one
-- thing ... grouped like health"). The points already earned move with them, so Health starts with both.
-- Old code still writing 'body' or 'sleep' (until the new code is live) is turned into 'health' on the way in,
-- so this can run before or after the deploy. Safe to run again.

alter table public.xp_events drop constraint if exists xp_events_category_check;

update public.xp_events set category = 'health' where category in ('body', 'sleep');

alter table public.xp_events
  add constraint xp_events_category_check
  check (category in ('discipline', 'health', 'mind', 'work', 'finance', 'faith'));

create or replace function public.xp_events_health()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.category in ('body', 'sleep') then
    new.category := 'health';
  end if;
  return new;
end
$$;

drop trigger if exists xp_events_health on public.xp_events;
create trigger xp_events_health
  before insert or update of category on public.xp_events
  for each row execute function public.xp_events_health();

revoke execute on function public.xp_events_health() from public, anon, authenticated;
