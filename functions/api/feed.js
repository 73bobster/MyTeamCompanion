// GET /api/feed?what=matches&slug=rangers  -> { at, rows: [...] }              a club's season: fixtures and results
// GET /api/feed?what=detail&slug=rangers   -> { at, players: [...], events: [...] }  line-ups, goals, cards, subs
// GET /api/feed?what=tables                -> { at, tables: [...] }            league and European tables
// Read straight from the football-data database, so the app has whatever the loader has written, with no copy job in between.
// Rows have the same shape as this app's pro_matches / pro_match_players / pro_match_events / pro_tables tables (the hourly
// importer still fills those; the app falls back to them if this fails). Uses the same read-only LIVE_DATABASE_URL as /api/live.
// Answers are cached at the edge for 20 seconds, so more open apps do not mean more database reads.
import { setSql, makeSql, sql } from '../../importer/footballdb.mjs';
import { listMatches } from '../../importer/sources/footballdata.mjs';
import { mapDetail } from '../../importer/sources/footballdata-detail.mjs';
import { COMPS, fdTable } from '../../importer/fdtable.mjs';

const TTL = 20;

// July to June: the months of the season that `now` falls in
export function seasonMonths(now = new Date()) {
  const y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return Array.from({ length: 12 }, (_, i) => `${i < 6 ? y : y + 1}-${String(((i + 6) % 12) + 1).padStart(2, '0')}`);
}

const ids = (list) => `{${list.map((m) => m.pageId).filter((x) => /^\d+$/.test(x)).join(',')}}`;
const refOf = (m) => `${m.date}|${m.home}|${m.away}`;   // the importer's source_ref, so saved detail on a phone still matches

export async function matches(slug) {
  const list = await listMatches({ team: slug, months: seasonMonths() });
  const extra = await sql(`select f.id::text as id, f.venue_name, f.referee, f.home_club_id::text as home_id, f.away_club_id::text as away_id, f.events_at, f.lineups_at,
      hl.formation as home_formation, hl.coach as home_manager, al.formation as away_formation, al.coach as away_manager
    from ref.fixtures f left join ref.fixture_lineups hl on hl.fixture_id = f.id and hl.club_id = f.home_club_id
      left join ref.fixture_lineups al on al.fixture_id = f.id and al.club_id = f.away_club_id
    where f.id = any($1::bigint[])`, [ids(list)]);
  const by = new Map(extra.map((r) => [r.id, r]));
  return list.map((m) => {
    const x = by.get(m.pageId) || {};
    return { source: 'footballdata', source_ref: refOf(m), teams: [slug], comp: m.comp, match_date: m.date, kickoff: m.kickoff, home: m.home, away: m.away,
      home_goals: m.homeGoals, away_goals: m.awayGoals, status: m.status, raw_status: m.rawStatus, venue: x.venue_name || null, attendance: null, referee: x.referee || null,
      home_manager: x.home_manager || null, away_manager: x.away_manager || null, home_formation: x.home_formation || null, away_formation: x.away_formation || null,
      detail_fetched_at: x.events_at || x.lineups_at || null };
  });
}

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

export async function detail(slug) {
  const list = (await listMatches({ team: slug, months: seasonMonths() })).filter((m) => m.status === 'finished' || m.status === 'live');
  const all = [ids(list)];
  const [fixtures, lineups, players, events] = await Promise.all([
    sql(`select f.id::text as id, f.home_club_id::text as home_id, f.away_club_id::text as away_id, h.name as home, a.name as away, f.venue_name, f.referee, f.home_goals::text as home_goals, f.away_goals::text as away_goals, f.status_short
      from ref.fixtures f join ref.clubs h on h.id = f.home_club_id join ref.clubs a on a.id = f.away_club_id where f.id = any($1::bigint[])`, all),
    sql('select fixture_id::text as fixture_id, club_id::text as club_id, formation, coach from ref.fixture_lineups where fixture_id = any($1::bigint[])', all),
    sql('select fixture_id::text as fixture_id, club_id::text as club_id, player_name, player_id::text as player_id, shirt::text as shirt, position, starter::text as starter, shots::text as shots, key_passes::text as key_passes, saves::text as saves, tackles::text as tackles from ref.fixture_players where fixture_id = any($1::bigint[])', all),
    sql('select fixture_id::text as fixture_id, seq::text as seq, minute::text as minute, extra_minute::text as extra_minute, club_id::text as club_id, type, detail, player_name, player_id::text as player_id, assist_name, assist_id::text as assist_id from ref.fixture_events where fixture_id = any($1::bigint[])', all),
  ]);
  const group = (rows) => rows.reduce((map, r) => map.set(r.fixture_id, [...(map.get(r.fixture_id) || []), r]), new Map());
  const L = group(lineups), P = group(players), E = group(events), F = new Map(fixtures.map((f) => [f.id, f]));
  const out = { players: [], events: [] };
  for (const m of list) {
    const fixture = F.get(m.pageId);
    if (!fixture) continue;
    const d = mapDetail({ fixture, lineups: L.get(m.pageId) || [], players: P.get(m.pageId) || [], events: E.get(m.pageId) || [] });
    const source_ref = refOf(m);
    for (const s of d.sides) for (const p of s.players) out.players.push({ source_ref, side: s.side, num: p.num, name: p.name, pos: p.pos, starter: p.starter, captain: p.captain,
      on_min: p.onMin, off_min: p.offMin, replaced_by: p.replacedBy, replaced: p.replaced, yellow: p.yellow, red: p.red, player_ref: num(p.ref),
      shots: num(p.shots), key_passes: num(p.keyPasses), saves: num(p.saves), tackles: num(p.tackles) });
    d.events.forEach((e, i) => out.events.push({ source_ref, seq: i + 1, type: e.type, side: e.side, minute: e.minute, period_min: e.base ?? null, player: e.player ?? null, assist: e.assist ?? null,
      on_player: e.on ?? null, detail: e.detail ?? null, player_ref: num(e.ref), assist_ref: num(e.aref) }));
  }
  return out;
}

export async function tables() {
  const done = await Promise.all(COMPS.map(async ([comp, name]) => {
    try { const rows = await fdTable(comp); return rows.length >= 4 ? { comp, name, rows, fetched_at: rows.asOf } : null; } catch (e) { return null; }
  }));
  const found = done.filter(Boolean);
  if (!found.length) throw new Error('no tables available');
  return found;
}

export async function onRequestGet({ env, request, waitUntil }) {
  const json = (o, s = 200, ttl = 0) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': ttl ? 'public, max-age=' + ttl : 'no-store' } });
  if (!env.LIVE_DATABASE_URL) return json({ error: 'not configured' }, 503);
  const url = new URL(request.url), what = url.searchParams.get('what'), slug = url.searchParams.get('slug') || '';
  if (!['matches', 'detail', 'tables'].includes(what) || (what !== 'tables' && !/^[a-z0-9-]{1,60}$/.test(slug))) return json({ error: 'bad request' }, 400);
  const cache = caches.default, key = new Request(`${url.origin}/api/feed?what=${what}&slug=${what === 'tables' ? '' : slug}`, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    setSql(makeSql(env.LIVE_DATABASE_URL));
    const body = what === 'matches' ? { rows: await matches(slug) } : what === 'detail' ? await detail(slug) : { tables: await tables() };
    const res = json({ at: new Date().toISOString(), ...body }, 200, TTL);
    if (waitUntil) waitUntil(cache.put(key, res.clone()));
    return res;
  } catch (e) {
    return json({ error: String((e && e.message) || e) }, 502);
  }
}
