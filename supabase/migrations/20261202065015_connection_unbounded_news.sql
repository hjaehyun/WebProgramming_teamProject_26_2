begin;

-- NULL records that a completed search has no publication lower bound.
-- Keep historical ranges and the request RPC's temporary defaults unchanged;
-- the worker stores the actual bounds once news selection finishes.
alter table public.daily_connections alter column news_from drop not null;

commit;
