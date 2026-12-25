-- 011: per-player match figures copied from football-data. Nullable: unknown stays null.
alter table public.pro_match_players add column if not exists shots int;
alter table public.pro_match_players add column if not exists key_passes int;
alter table public.pro_match_players add column if not exists saves int;
alter table public.pro_match_players add column if not exists tackles int;
