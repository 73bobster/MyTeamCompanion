-- 009: players who have been sold or loaned out. Their matches and stats are kept; the app labels them.
-- football-data does not say who has left, so this list is kept by hand (source: the club's 2026-27 transfer list).
create table if not exists public.pro_departures (
  slug text not null, name text not null, status text not null check (status in ('sold','loan')), to_club text,
  primary key (slug, name));
alter table public.pro_departures enable row level security;
drop policy if exists pro_departures_read on public.pro_departures;
create policy pro_departures_read on public.pro_departures for select to authenticated, anonymous using (true);
grant select on public.pro_departures to authenticated, anonymous;
insert into public.pro_departures (slug, name, status, to_club) values
  ('rangers','James Tavernier','sold','Maccabi Tel Aviv'), ('rangers','Ben Davies','sold','Bolton Wanderers'),
  ('rangers','Leon King','sold','Ayr United'), ('rangers','Kieran Wright','sold','Heart of Midlothian'),
  ('rangers','Jack Butland','sold','Hull City'), ('rangers','Oliver Antman','sold','Anderlecht'),
  ('rangers','Mohamed Diomande','sold','Çorum'), ('rangers','Clinton Nsiala','sold','Sharjah'),
  ('rangers','Bailey Rice','loan','Kilmarnock'), ('rangers','Danilo','loan','Botafogo'), ('rangers','Paul Nsio','loan','St Mirren'),
  ('rangers','Nedim Bajrami','loan','Al-Taawoun'), ('rangers','Lyall Cameron','loan','Dundee United'),
  ('rangers','Connor Barron','loan','Middlesbrough'), ('rangers','Thelo Aasgaard','loan','Anderlecht'),
  ('rangers','Kyle Glasgow','loan','Alloa Athletic'), ('rangers','Zander Hutton','loan','Queen of the South')
on conflict (slug, name) do update set status = excluded.status, to_club = excluded.to_club;
