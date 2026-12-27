// football-data source: fixtures and results for a club from the shared football-data database (kept current by the football-data repo's loader, which has its own BBC fallback).
// A club it cannot serve is skipped by the importer and keeps what it already has
// (no connection, club not loaded, or data looks stale because the loader has not run recently).
// Same Match shape as the other sources. pageId is the football-data fixture id, used by footballdata-detail.mjs.
import { sql, hasDb } from '../footballdb.mjs';
import { slugFor, ALIASES } from '../names.mjs';

export const id = 'footballdata';
export { hasDb };

const MAX_AGE_HOURS = () => Number(globalThis.process?.env?.FOOTBALLDATA_MAX_AGE_HOURS) || 36;
export const appName = (n) => ALIASES[n] || n;

// competition name the way the app already shows it ("Premier League", "Scottish Premiership", "UEFA Champions League - League Stage")
const SCOT = new Set(['Premiership', 'Championship', 'League One', 'League Two']);
export function compName({ name, nation, round }) {
  let n = String(name || '').trim();
  if (nation === 'GB-SCT') {
    if (SCOT.has(n)) n = 'Scottish ' + n;
    else if (n === 'FA Cup') n = 'Scottish Cup';
    else if (n === 'League Cup') n = 'Scottish League Cup';
  }
  if (n === 'EFL Cup') n = 'League Cup';
  if (n === 'UEFA Europa Conference League') n = 'UEFA Conference League';
  const r = String(round || '').replace(/^Regular Season\s*-\s*\d+$/i, '').trim();
  return r ? `${n} - ${r}` : n;
}

const LONG = { FT: 'Match Finished', AET: 'Match Finished After Extra Time', PEN: 'Match Finished After Penalty', NS: 'Not Started', TBD: 'Time To Be Defined', PST: 'Match Postponed',
  CANC: 'Match Cancelled', ABD: 'Match Abandoned', SUSP: 'Match Suspended', AWD: 'Technical Loss', WO: 'WalkOver', HT: 'Halftime', '1H': 'First Half', '2H': 'Second Half', ET: 'Extra Time', P: 'Penalty In Progress', LIVE: 'In Progress' };
const STATUS = { finished: 'finished', scheduled: 'scheduled', live: 'live' };
const FALLBACK_LONG = { finished: 'Full time', scheduled: 'Not Started', live: 'In Progress', postponed: 'Match Postponed', cancelled: 'Match Cancelled', other: 'Other' };

/** One ref.fixtures row (joined with club and competition names) -> the importer's Match. Dates and kick-off are UK local time, UK time. */
export function mapFixture(r, team) {
  const p = (n) => String(n).padStart(2, '0');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(r.kickoff)).map((q) => [q.type, q.value]));
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  return {
    team,
    comp: compName({ name: r.comp, nation: r.nation, round: r.round }),
    date: `${parts.year}-${parts.month}-${parts.day}`,
    kickoff: r.kickoff_estimated === 'true' ? null : `${p(parts.hour)}:${p(parts.minute)}`,   // a time the loader had to guess is not shown
    home: appName(r.home), away: appName(r.away),
    homeGoals: num(r.home_goals), awayGoals: num(r.away_goals),
    status: STATUS[r.status] || 'other',
    rawStatus: LONG[r.status_short] || FALLBACK_LONG[r.status] || r.status,
    pageId: String(r.id),
    source: id,
  };
}

let clubs = null;
export const resetClubs = () => { clubs = null; };
async function clubIdFor(team) {
  if (!clubs) {
    clubs = new Map();
    for (const c of await sql("select id::text as id, name from ref.clubs where level = 'pro' order by id")) { const s = slugFor(c.name); if (!clubs.has(s)) clubs.set(s, c.id); }
  }
  const cid = clubs.get(team);
  if (!cid) throw new Error(`football-data has no club for "${team}"`);
  return cid;
}

export async function listMatches({ team, months }) {
  const cid = await clubIdFor(team);
  const [first, last] = [months[0], months[months.length - 1]];
  const from = `${first}-01`;
  const to = new Date(Date.UTC(+last.slice(0, 4), +last.slice(5, 7), 1)).toISOString().slice(0, 10);   // first day after the last month
  const age = (await sql('select extract(epoch from (now() - max(updated_at)))::int as secs from ref.fixtures where home_club_id = $1::bigint or away_club_id = $1::bigint', [cid]))[0];
  if (age && age.secs !== null && Number(age.secs) > MAX_AGE_HOURS() * 3600) throw new Error(`football-data looks stale for "${team}" (last update ${Math.round(Number(age.secs) / 3600)}h ago)`);
  const rows = await sql(`select f.id::text as id, to_char(f.kickoff at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as kickoff, coalesce(chk.eff_status, f.status) as status, coalesce(chk.eff_short, f.status_short) as status_short, f.round, f.home_goals::text as home_goals, f.away_goals::text as away_goals,
      (f.extra->>'kickoff_estimated') as kickoff_estimated, h.name as home, a.name as away, c.name as comp, c.nation_code as nation
    from ref.fixtures f join ref.clubs h on h.id = f.home_club_id join ref.clubs a on a.id = f.away_club_id
    left join ref.v_fixture_check chk on chk.fixture_id = f.id
    join ref.competition_seasons cs on cs.id = f.competition_season_id join ref.competitions c on c.id = cs.competition_id
    where (f.home_club_id = $1::bigint or f.away_club_id = $1::bigint) and f.kickoff >= ($2::date - 1) and f.kickoff < ($3::date + 1) order by f.kickoff`, [cid, from, to]);
  const mine = rows.map((r) => mapFixture(r, team)).filter((m) => m.date >= from && m.date < to);
  if (!mine.length) throw new Error(`football-data has no fixtures for "${team}" in ${first} to ${last}`);
  return mine;
}
