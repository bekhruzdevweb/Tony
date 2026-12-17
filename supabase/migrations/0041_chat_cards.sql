-- Tony 2.0, phase 5 (17 Dec): planning in the app's chat with Tony ("so that I only plan inside my app").
-- messages.card: what Telegram cannot show, under one of Tony's messages in the app: today's wrap-up, tomorrow's
-- Big 3 with a time each, last week's look back, the week's priorities, last week's unfinished, the week, and the
-- plan made. Null for an ordinary message. A card he has answered keeps his choices ("sealed").
-- Safe to run again.

alter table public.messages add column if not exists card jsonb;
-- messages.voice_seconds: his message was a voice note this long (the app's chat shows its wave), else null.
alter table public.messages add column if not exists voice_seconds integer;

-- The table's grants (service_role) cover the new column; restated so this file stands on its own.
grant select, insert, update, delete on public.messages to service_role;
