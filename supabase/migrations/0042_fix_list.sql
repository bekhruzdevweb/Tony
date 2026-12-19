-- 19 Dec ("sometimes I'm telling his mistakes, but he's not listening ... he's not acting like you and trying to
-- fix"): the fix list. A mistake in Tony's code (marked with 👎, or told in words) is kept with the conversation
-- around it, with one line saying what went wrong, open until a fix is shipped.
alter table public.mistakes add column if not exists summary text;
alter table public.mistakes add column if not exists source text not null default 'thumbs';
alter table public.mistakes add column if not exists status text not null default 'open';
alter table public.mistakes add column if not exists fixed_at timestamptz;
alter table public.mistakes drop constraint if exists mistakes_status_check;
alter table public.mistakes add constraint mistakes_status_check check (status in ('open', 'fixed'));

-- Row level security stays on (0024); the server role reads and writes the list, nobody else.
grant select, insert, update, delete on public.mistakes to service_role;
revoke all on public.mistakes from anon, authenticated;
