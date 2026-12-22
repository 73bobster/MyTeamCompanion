-- 010: tell hand-entered departures from those copied from football-data, so a sync only replaces its own.
alter table public.pro_departures add column if not exists source text not null default 'hand';
