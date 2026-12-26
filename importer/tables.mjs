// League tables from the shared football-data database -> public.pro_tables (one row per competition, replaced each run).
//   node importer/tables.mjs [--sql importer/out/tables.sql] [--force]
// Same polling rule as the match import: only 13:00 to 05:59 UK time unless --force.
import fs from 'node:fs';
import path from 'node:path';
import { inPollWindow, ukHour } from './import.mjs';
import { appName } from './sources/footballdata.mjs';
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

// League table from the shared football-data database (kept current by the football-data repo's loader).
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
      extract(epoch from (now() - s.updated_at))::int::text as age, s.club_id::text as club_id,
      to_char(s.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as loaded
    from ref.standings s join ref.clubs c on c.id = s.club_id where s.competition_season_id = $1::bigint and s.group_name = (select min(group_name) from ref.standings where competition_season_id = $1::bigint) order by s.rank`, [head.csid]);
  const maxAge = (Number(process.env.FOOTBALLDATA_MAX_AGE_HOURS) || 36) * 3600;
  if (rows.length && Math.min(...rows.map((r) => Number(r.age))) > maxAge) throw new Error(`football-data table for ${comp} looks stale`);
  const n = (v) => (v === null || v === undefined ? null : Number(v));
  const results = rows.length ? await fdSql(`select f.home_club_id::text as home, f.away_club_id::text as away, f.home_goals::text as hg, f.away_goals::text as ag,
      to_char(f.kickoff at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as kickoff from ref.fixtures f
    where f.competition_season_id = $1::bigint and f.status = 'finished' and f.home_goals is not null and f.away_goals is not null
      and (f.round is null or f.round ~* '^(regular season|league stage|championship (round|group)|relegation (round|group))') order by f.kickoff`, [head.csid]) : [];
  const table = rows.map((r) => ({ id: r.club_id, pos: n(r.rank), team: appName(r.team), p: n(r.p), w: n(r.w), d: n(r.d), l: n(r.l), gf: n(r.gf), ga: n(r.ga), gd: n(r.gd), pts: n(r.pts),
    form: String(r.form || '').split('').filter((ch) => 'WDL'.includes(ch)).slice(-6) }));
  const out = addMissingResults(table, results);
  out.asOf = rows.map((r) => r.loaded).filter(Boolean).sort().pop() || null;   // when the standings were loaded, not when they were copied
  return out;
}

/** The provider's table can be hours behind its results. A club with more finished league games than the table says it has played gets
 *  its newest ones added. \`last\` is the kick-off of the newest game counted, so the app knows which later results to add itself.
 *  An untouched table keeps the provider's order (points deductions, head-to-head rules). */
export function addMissingResults(table, results) {
  let changed = false;
  const out = table.map(({ id, ...row }) => {
    const mine = results.filter((g) => g.home === id || g.away === id);
    const r = { ...row, form: [...row.form], last: mine.length ? mine[mine.length - 1].kickoff : null };
    const missing = mine.length - r.p;
    for (const g of missing > 0 ? mine.slice(-missing) : []) {
      const gf = Number(g.home === id ? g.hg : g.ag), ga = Number(g.home === id ? g.ag : g.hg);
      r.p++; r.gf += gf; r.ga += ga; r.gd = r.gf - r.ga;
      if (gf > ga) { r.w++; r.pts += 3; r.form.push('W'); } else if (gf === ga) { r.d++; r.pts += 1; r.form.push('D'); } else { r.l++; r.form.push('L'); }
      r.form = r.form.slice(-6); changed = true;
    }
    return r;
  });
  if (changed) { out.sort((a, b) => b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || a.pos - b.pos); out.forEach((r, i) => { r.pos = i + 1; }); }
  return out;
}

const q = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

export function tablesSql(tables) {
  const out = ['-- Generated by importer/tables.mjs. Replaces one row per competition.', 'begin;'];
  for (const t of tables) {
    out.push(`insert into public.pro_tables (comp, name, rows, fetched_at) values (${q(t.comp)}, ${q(t.name)}, ${q(JSON.stringify(t.rows))}::jsonb, ${t.rows.asOf ? q(t.rows.asOf) : 'now()'}) on conflict (comp) do update set name = excluded.name, rows = excluded.rows, fetched_at = excluded.fetched_at;`);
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
  if (!fdOk) throw new Error('FOOTBALL_DATABASE_URL is not set: tables come only from the football-data database');
  for (const [comp, name, slug] of COMPS) {
    if (fdOk) {
      try {
        const rows = await fdTable(comp);
        if (rows.length >= 4) { console.log(`${comp}: ${rows.length} teams from football-data, leader ${rows[0].team} ${rows[0].pts} pts`); tables.push({ comp, name, rows }); continue; }
        console.log(`${comp}: football-data has no table yet, skipped`);
      } catch (e) {
        console.log(`${comp}: football-data not available (${e.message}), skipped`);
        if (/connect|HTTP|fetch failed|password|authentication|not set/i.test(e.message)) fdOk = false;   // the database itself is the problem: do not retry for every league
      }
    }
  }
  if (sqlOut && tables.length) { fs.mkdirSync(path.dirname(sqlOut), { recursive: true }); fs.writeFileSync(sqlOut, tablesSql(tables)); console.log(`wrote ${sqlOut} (${tables.length} tables)`); }
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
