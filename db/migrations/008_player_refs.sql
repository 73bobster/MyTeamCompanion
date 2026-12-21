-- 008: football-data player ids on match detail, so the app can match a player by id and not by spelling.
-- player_ref = ref.players.id in football-data = pro_squad.ref_player_id. Null for rows from sources with no id (old rows stay null until re-imported).
alter table public.pro_match_players add column if not exists player_ref bigint;
alter table public.pro_match_events  add column if not exists player_ref bigint;   -- scorer / carded player / player going off
alter table public.pro_match_events  add column if not exists assist_ref bigint;   -- goals: assister; subs: player coming on
