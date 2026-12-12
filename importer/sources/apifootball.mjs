// API-Football source. Used first by --source auto; the importer falls back to BBC for any club or competition it cannot serve
// (no key, plan without the current season, quota used up, unknown club id, empty answer).
// Needs APIFOOTBALL_KEY. Club ids come from importer/out/api-team-ids.json ([{ name, id }], exported from football-data by the
// workflow) plus the built-in ids below.
import fs from 'node:fs';
import { slugFor, ALIASES } from '../refdata.mjs';

export const id = 'apifootball';

const BASE = 'https://v3.football.api-sports.io';
const BUILT_IN_IDS = { rangers: 257, 'heart-of-midlothian': 254 };
const FINISHED = new Set(['FT', 'AET', 'PEN']);
const LIVE = new Set(['1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT']);
const NOT_STARTED = new Set(['NS', 'TBD']);

export const hasKey = () => !!process.env.APIFOOTBALL_KEY;

export async function apiGet(path) {
  const key = process.env.APIFOOTBALL_KEY;
  if (!key) throw new Error('APIFOOTBALL_KEY is not set');
  const res = await fetch(`${BASE}${path}`, { headers: { 'x-apisports-key': key } });
  let j = {};
  try { j = await res.json(); } catch { /* handled below */ }
  const errs = j.errors && (Array.isArray(j.errors) ? j.errors : Object.values(j.errors));
  if (!res.ok || (errs && errs.length)) throw new Error(`API-Football: HTTP ${res.status} ${(errs || []).join('; ')}`.trim());
  if (!Array.isArray(j.response)) throw new Error('API-Football: unexpected answer');
  return j.response;
}

let ids = null;
export function teamIds(file = process.env.APIFOOTBALL_TEAM_IDS_FILE || 'importer/out/api-team-ids.json') {
  if (ids) return ids;
  ids = { ...BUILT_IN_IDS };
  try {
    for (const c of JSON.parse(fs.readFileSync(file, 'utf8'))) if (c && c.name && c.id) ids[slugFor(c.name)] = +c.id;
  } catch { /* no export: only the built-in clubs */ }
  return ids;
}
export const resetTeamIds = () => { ids = null; };

const SCOT = new Set(['Premiership', 'Championship', 'League One', 'League Two']);
// Competition name the way the app already shows it ("Premier League", "Scottish Premiership - 1st Phase", "UEFA Champions League - League Stage")
export function compName(league) {
  let n = String(league.name || '').trim();
  if (league.country === 'Scotland' && SCOT.has(n)) n = 'Scottish ' + n;
  if (n === 'EFL Cup') n = 'League Cup';
  if (n === 'UEFA Europa Conference League') n = 'UEFA Conference League';
  const round = String(league.round || '').replace(/^Regular Season\s*-\s*\d+$/i, '').trim();
  return round ? `${n} - ${round}` : n;
}

export const appName = (n) => ALIASES[n] || n;

export function statusOf(short) {
  if (FINISHED.has(short)) return 'finished';
  if (NOT_STARTED.has(short)) return 'scheduled';
  if (LIVE.has(short)) return 'live';
  return 'other';
}

export function mapFixture(x, team) {
  const p = (n) => String(n).padStart(2, '0');
  const k = new Date(x.fixture.date);
  // dates and kick-off are UK local time, like the BBC pages
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(k).map((q) => [q.type, q.value]));
  return {
    team,
    comp: compName(x.league),
    date: `${parts.year}-${parts.month}-${parts.day}`,
    kickoff: `${p(parts.hour)}:${p(parts.minute)}`,
    home: appName(x.teams.home.name),
    away: appName(x.teams.away.name),
    homeGoals: x.goals.home,
    awayGoals: x.goals.away,
    status: statusOf(x.fixture.status.short),
    rawStatus: x.fixture.status.long,
    pageId: String(x.fixture.id),
    source: id,
  };
}

export async function listMatches({ team, months }) {
  const tid = teamIds()[team];
  if (!tid) throw new Error(`no API-Football id known for "${team}"`);
  const [first, last] = [months[0], months[months.length - 1]];
  const from = `${first}-01`;
  const to = new Date(Date.UTC(+last.slice(0, 4), +last.slice(5, 7), 0)).toISOString().slice(0, 10);
  const season = +first.slice(0, 4) - (+first.slice(5, 7) < 7 ? 1 : 0);
  const rows = await apiGet(`/fixtures?team=${tid}&season=${season}&from=${from}&to=${to}&timezone=Europe/London`);
  if (!rows.length) throw new Error('API-Football returned no fixtures (plan may not cover this season)');
  // belt and braces: only keep games the club is really in, so a wrong id can never load another club's games
  const mine = rows.filter((x) => x.teams.home.id === tid || x.teams.away.id === tid);
  if (!mine.length) throw new Error(`API-Football id ${tid} did not match "${team}"`);
  return mine.map((x) => mapFixture(x, team));
}
