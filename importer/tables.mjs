// League tables from BBC Sport table pages -> public.pro_tables (one row per competition, replaced each run).
//   node importer/tables.mjs [--sql importer/out/tables.sql] [--force]
// Same polling rule as the match import: only 13:00 to 05:59 UK time unless --force.
import fs from 'node:fs';
import path from 'node:path';
import { htmlToLines } from './sources/bbc.mjs';
import { inPollWindow, ukHour } from './import.mjs';
import { apiGet, appName } from './sources/apifootball.mjs';
import { sql as fdSql, hasDb } from './footballdb.mjs';

export const COMPS = [
  ['premier-league', 'Premier League', 'premier-league'],
  ['championship', 'Championship', 'championship'],
  ['league-one', 'League One', 'league-one'],
  ['league-two', 'League Two', 'league-two'],
  ['scottish-premiership', 'Scottish Premiership', 'scottish-premiership'],
  ['scottish-championship', 'Scottish Championship', 'scottish-championship'],
  ['scottish-league-one', 'Scottish League One', 'scottish-league-one'],
  ['scottish-league-two', 'Scottish League Two', 'scottish-league-two'],
  ['champions-league', 'Champions League', 'champions-league'],
  ['europa-league', 'Europa League', 'europa-league'],
  ['conference-league', 'Conference League', 'europa-conference-league'],
];

// API-Football league ids for the competitions above (used by the explicit --source apifootball path; the default is football-data first, BBC as the fallback).
export const API_LEAGUES = { 'premier-league': 39, championship: 40, 'league-one': 41, 'league-two': 42, 'scottish-premiership': 179, 'scottish-championship': 180,
  'scottish-league-one': 183, 'scottish-league-two': 184, 'champions-league': 2, 'europa-league': 3, 'conference-league': 848 };
const seasonOf = (now = new Date()) => now.getUTCFullYear() - (now.getUTCMonth() < 6 ? 1 : 0);

// standings answer -> the same row shape parseTable gives
export function mapStandings(resp) {
  const groups = resp && resp[0] && resp[0].league && resp[0].league.standings;
  if (!groups || !groups.length) return [];
  const all = groups.flat();
  // one table: use it as it is. Several groups (a split league): keep the first so the app shows one clear table.
  const list = groups.length === 1 ? all : groups[0];
  return list.map((r) => ({ pos: r.rank, team: appName(r.team.name), p: r.all.played, w: r.all.win, d: r.all.draw, l: r.all.lose,
    gf: r.all.goals.for, ga: r.all.goals.against, gd: r.goalsDiff, pts: r.points, form: String(r.form || '').split('').filter((c) => 'WDL'.includes(c)).slice(-6) }));
}
// The league ids above are checked against what the answer says it is, so a wrong id can never load another league's table.
const norm = (n) => String(n || '').toLowerCase().replace(/^uefa\s+/, '').replace(/^scottish\s+/, '').replace(/europa conference league/, 'conference league').trim();
export function checkLeague(comp, resp) {
  const l = resp && resp[0] && resp[0].league;
  const expected = (COMPS.find((c) => c[0] === comp) || [])[1];
  if (!l || !expected) throw new Error('unexpected standings answer');
  const scot = comp.startsWith('scottish');
  if (norm(l.name) !== norm(expected) || (!['champions-league', 'europa-league', 'conference-league'].includes(comp) && (l.country === 'Scotland') !== scot)) {
    throw new Error(`league id mismatch: wanted ${expected}, got ${l.country} ${l.name}`);
  }
}
export async function apiTable(comp, season = seasonOf()) {
  const id = API_LEAGUES[comp];
  if (!id) throw new Error('no API-Football league id');
  const resp = await apiGet(`/standings?league=${id}&season=${season}`);
  checkLeague(comp, resp);
  return mapStandings(resp);
}

// League table from the shared football-data database (loaded from API-Football, or from the BBC when API-Football was unavailable).
// Competitions are found by name and country (the read-only login cannot see ref.external_ids). Refuses a stale table.
const FD_COMPS = { 'premier-league': ['Premier League', 'GB-ENG'], championship: ['Championship', 'GB-ENG'], 'league-one': ['League One', 'GB-ENG'], 'league-two': ['League Two', 'GB-ENG'],
  'scottish-premiership': ['Premiership', 'GB-SCT'], 'scottish-championship': ['Championship', 'GB-SCT'], 'scottish-league-one': ['League One', 'GB-SCT'], 'scottish-league-two': ['League Two', 'GB-SCT'],
  'champions-league': ['UEFA Champions League', 'World'], 'europa-league': ['UEFA Europa League', 'World'], 'conference-league': ['UEFA Europa Conference League', 'World'] };
export async function fdTable(comp) {
  const k = FD_COMPS[comp];
  if (!k) throw new Error('no football-data competition for ' + comp);
  const head = (await fdSql(`select cs.id::text as csid, cs.season::text as season from ref.competition_seasons cs join ref.competitions c on c.id = cs.competition_id
    where c.name = $1 and c.nation_code = $2 and exists (select 1 from ref.standings s where s.competition_season_id = cs.id) order by cs.season desc limit 1`, k))[0];
  if (!head) throw new Error('football-data has no table for ' + comp);
  const rows = await fdSql(`select s.rank::text as rank, c.name as team, s.played::text as p, s.won::text as w, s.drawn::text as d, s.lost::text as l, s.goals_for::text as gf, s.goals_against::text as ga, s.goal_diff::text as gd, s.points::text as pts, s.form,
      extract(epoch from (now() - s.updated_at))::int::text as age
    from ref.standings s join ref.clubs c on c.id = s.club_id where s.competition_season_id = $1::bigint and s.group_name = (select min(group_name) from ref.standings where competition_season_id = $1::bigint) order by s.rank`, [head.csid]);
  const maxAge = (Number(process.env.FOOTBALLDATA_MAX_AGE_HOURS) || 36) * 3600;
  if (rows.length && Math.min(...rows.map((r) => Number(r.age))) > maxAge) throw new Error(`football-data table for ${comp} looks stale`);
  const n = (v) => (v === null || v === undefined ? null : Number(v));
  return rows.map((r) => ({ pos: n(r.rank), team: appName(r.team), p: n(r.p), w: n(r.w), d: n(r.d), l: n(r.l), gf: n(r.gf), ga: n(r.ga), gd: n(r.gd), pts: n(r.pts),
    form: String(r.form || '').split('').filter((ch) => 'WDL'.includes(ch)).slice(-6) }));
}

const num = (s) => (/^[-−+]?\d+$/.test(s) ? parseInt(s.replace('−', '-'), 10) : null);

// The page text is: header block, then per team: position, name, 8 numbers (P W D L F A GD Pts), then form tokens (W/D/L + "Result ...").
export function parseTable(lines) {
  const start = lines.findIndex((l) => /^Form, Last \d+ games/i.test(l));
  if (start < 0) return [];
  const rows = [];
  let i = start + 1;
  while (i < lines.length) {
    const pos = num(lines[i]);
    const name = lines[i + 1];
    if (pos == null || !name || num(name) != null) break;
    const n = [];
    for (let k = 0; k < 8; k++) n.push(num(lines[i + 2 + k] ?? ''));
    if (n.some((v) => v == null)) break;
    i += 10;
    const form = [];
    while (i < lines.length && (/^(W|D|L)$/.test(lines[i]) || /^(Result |No Result)/.test(lines[i]))) {
      if (/^(W|D|L)$/.test(lines[i])) form.push(lines[i]);
      i++;
    }
    rows.push({ pos, team: name, p: n[0], w: n[1], d: n[2], l: n[3], gf: n[4], ga: n[5], gd: n[6], pts: n[7], form: form.slice(-6) });
  }
  return rows;
}

const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
export function tablesSql(tables) {
  const out = ['-- Generated by importer/tables.mjs. Replaces one row per competition.', 'begin;'];
  for (const t of tables) {
    out.push(`insert into public.pro_tables (comp, name, rows, fetched_at) values (${q(t.comp)}, ${q(t.name)}, ${q(JSON.stringify(t.rows))}::jsonb, now()) on conflict (comp) do update set name = excluded.name, rows = excluded.rows, fetched_at = now();`);
  }
  out.push('commit;');
  return out.join('\n') + '\n';
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const sqlOut = args.includes('--sql') ? args[args.indexOf('--sql') + 1] : null;
  if (!force && !inPollWindow()) { console.log(`Outside the polling window (it is ${ukHour()}:xx UK). Tables not fetched.`); return; }
  const tables = [];
  let fdOk = hasDb();
  console.log(fdOk ? 'tables: trying football-data first, BBC for anything it cannot serve' : 'tables: no FOOTBALL_DATABASE_URL, using BBC');
  for (const [comp, name, slug] of COMPS) {
    if (fdOk) {
      try {
        const rows = await fdTable(comp);
        if (rows.length >= 4) { console.log(`${comp}: ${rows.length} teams from football-data, leader ${rows[0].team} ${rows[0].pts} pts`); tables.push({ comp, name, rows }); continue; }
        console.log(`${comp}: football-data had no table, using BBC`);
      } catch (e) {
        console.log(`${comp}: football-data not available (${e.message}), using BBC`);
        if (/connect|HTTP|fetch failed|password|authentication|not set/i.test(e.message)) fdOk = false;   // the database itself is the problem: do not retry for every league
      }
    }
    try {
      const r = await fetch(`https://www.bbc.co.uk/sport/football/${slug}/table`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; myteamcompanion/0.1)' } });
      if (!r.ok) { console.log(`${comp}: HTTP ${r.status}, skipped`); continue; }
      const rows = parseTable(htmlToLines(await r.text()));
      if (rows.length < 4) { console.log(`${comp}: no table found, skipped`); continue; }
      console.log(`${comp}: ${rows.length} teams, leader ${rows[0].team} ${rows[0].pts} pts`);
      tables.push({ comp, name, rows });
    } catch (e) { console.log(`${comp}: ${e.message}, skipped`); }
    await new Promise((res) => setTimeout(res, 1200));
  }
  if (sqlOut && tables.length) { fs.mkdirSync(path.dirname(sqlOut), { recursive: true }); fs.writeFileSync(sqlOut, tablesSql(tables)); console.log(`wrote ${sqlOut} (${tables.length} tables)`); }
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
