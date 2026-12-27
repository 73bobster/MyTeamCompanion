import test from 'node:test';
import assert from 'node:assert/strict';
import { setSql } from '../footballdb.mjs';
import * as fd from '../sources/footballdata.mjs';
import { mapDetail, fetchMatchPage } from '../sources/footballdata-detail.mjs';
import { fdTable, tablesSql, addMissingResults } from '../tables.mjs';

const fix = (o = {}) => ({ id: '101', kickoff: '2026-12-14T20:00:00Z', status: 'scheduled', status_short: 'NS', round: 'Regular Season - 18', home_goals: null, away_goals: null, kickoff_estimated: null,
  home: 'Rangers', away: 'Heart Of Midlothian', comp: 'Premiership', nation: 'GB-SCT', ...o });

test('mapFixture: UK date and kick-off, app competition and club names, status text', () => {
  const m = fd.mapFixture(fix({ kickoff: '2026-07-14T18:30:00Z' }), 'rangers');   // summer: UK = UTC+1
  assert.deepEqual([m.date, m.kickoff, m.comp, m.home, m.away, m.status, m.rawStatus, m.pageId, m.source], ['2026-07-14', '19:30', 'Scottish Premiership', 'Rangers', 'Heart of Midlothian', 'scheduled', 'Not Started', '101', 'footballdata']);
  const f = fd.mapFixture(fix({ status: 'finished', status_short: 'FT', home_goals: '3', away_goals: '1', kickoff: '2026-12-13T15:00:00Z' }), 'rangers');
  assert.deepEqual([f.status, f.homeGoals, f.awayGoals, f.rawStatus, f.kickoff], ['finished', 3, 1, 'Match Finished', '15:00']);
  assert.equal(fd.mapFixture(fix({ status: 'postponed', status_short: 'PST' }), 'rangers').status, 'other');
  assert.equal(fd.mapFixture(fix({ status: 'finished', status_short: null, home_goals: '0', away_goals: '0' }), 'rangers').rawStatus, 'Full time');   // BBC-sourced row
  assert.equal(fd.mapFixture(fix({ kickoff_estimated: 'true' }), 'rangers').kickoff, null);    // a guessed time is not shown
  assert.equal(fd.mapFixture(fix({ comp: 'FA Cup', round: 'Quarter-finals' }), 'rangers').comp, 'Scottish Cup - Quarter-finals');
  assert.equal(fd.mapFixture(fix({ comp: 'Championship', nation: 'GB-ENG' }), 'leicester').comp, 'Championship');
  assert.equal(fd.mapFixture(fix({ comp: 'UEFA Europa Conference League', nation: 'World', round: 'League Stage - 3' }), 'rangers').comp, 'UEFA Conference League - League Stage - 3');
});

const fakeDb = ({ ageSecs = 3600, rows = [fix()], clubs = [{ id: '7', name: 'Rangers' }, { id: '8', name: 'Heart Of Midlothian' }] } = {}) => {
  const seen = [];
  setSql(async (q, p) => { seen.push([q, p]); if (/from ref\.clubs where level/.test(q)) return clubs; if (/max\(updated_at\)/.test(q)) return [{ secs: String(ageSecs) }]; if (/from ref\.fixtures f join/.test(q)) return rows; throw new Error('unexpected query'); });
  fd.resetClubs();
  return seen;
};

test('listMatches: finds the club by app slug, queries the month window, returns Matches', async () => {
  const seen = fakeDb();
  const out = await fd.listMatches({ team: 'heart-of-midlothian', months: ['2026-12', '2027-01'] });
  assert.equal(out.length, 1); assert.equal(out[0].team, 'heart-of-midlothian'); assert.equal(out[0].date, '2026-12-14');
  const last = seen[seen.length - 1];
  assert.equal(last[1][0], '8'); assert.deepEqual(last[1].slice(1), ['2026-12-01', '2027-02-01']);
});

test('listMatches: unknown club, stale data and empty result all throw so the importer skips that club', async () => {
  fakeDb(); await assert.rejects(fd.listMatches({ team: 'nowhere-rovers', months: ['2026-12'] }), /no club for "nowhere-rovers"/);
  fakeDb({ ageSecs: 60 * 3600 }); await assert.rejects(fd.listMatches({ team: 'rangers', months: ['2026-12'] }), /looks stale.*60h/);
  fakeDb({ rows: [] }); await assert.rejects(fd.listMatches({ team: 'rangers', months: ['2026-12'] }), /no fixtures/);
  fakeDb({ rows: [fix({ kickoff: '2027-03-01T15:00:00Z' })] }); await assert.rejects(fd.listMatches({ team: 'rangers', months: ['2026-12'] }), /no fixtures/);   // outside the asked months
});

const D = { fixture: { home_id: '7', away_id: '8', home: 'Rangers', away: 'Heart Of Midlothian', venue_name: 'Ibrox', referee: 'A Ref' },
  lineups: [{ club_id: '7', formation: '4-3-3', coach: 'Coach R' }, { club_id: '8', formation: '4-4-2', coach: 'Coach H' }],
  players: [
    { club_id: '7', player_name: 'J. Tavernier', shirt: '2', position: 'DEF', starter: 'true' }, { club_id: '7', player_name: 'Sub One', shirt: '14', position: 'MID', starter: 'false' },
    { club_id: '8', player_name: 'Hearts Man', shirt: '9', position: 'ATT', starter: 'true' }, { club_id: '8', player_name: 'Hearts Own', shirt: '5', position: 'DEF', starter: 'true' } ],
  events: [
    { seq: '1', minute: '10', extra_minute: null, club_id: '7', type: 'goal', detail: 'Normal Goal', player_name: 'J. Tavernier', assist_name: 'Sub One' },
    { seq: '2', minute: '30', extra_minute: null, club_id: '8', type: 'penalty', detail: 'Penalty', player_name: 'Hearts Man', assist_name: null },
    { seq: '3', minute: '40', extra_minute: null, club_id: '8', type: 'own_goal', detail: 'Own Goal', player_name: 'Hearts Own', assist_name: null },
    { seq: '4', minute: '45', extra_minute: '2', club_id: '8', type: 'yellow', detail: 'Yellow Card', player_name: 'Hearts Man', assist_name: null },
    { seq: '5', minute: '60', extra_minute: null, club_id: '7', type: 'sub', detail: 'Substitution 1', player_name: 'J. Tavernier', assist_name: 'Sub One' },
    { seq: '6', minute: '70', extra_minute: null, club_id: '8', type: 'missed_penalty', detail: 'Missed Penalty', player_name: 'Hearts Man', assist_name: null } ] };

test('mapDetail: goals, penalty, own goal credited to the other side, cards, subs, line-ups', () => {
  const d = mapDetail(D);
  assert.equal(d.venue, 'Ibrox'); assert.equal(d.referee, 'A Ref'); assert.equal(d.attendance, null);
  assert.deepEqual(d.events.map((e) => [e.minute, e.type, e.side]), [[10, 'goal', 'home'], [30, 'goal', 'away'], [40, 'own_goal', 'home'], [47, 'yellow', 'away'], [60, 'sub', 'home']]);   // missed penalty dropped
  assert.equal(d.events[1].detail, 'penalty'); assert.equal(d.events[0].assist, 'Sub One'); assert.equal(d.events[4].on, 'Sub One');
  const home = d.sides[0], away = d.sides[1];
  assert.deepEqual([home.formation, home.manager, home.club, away.club], ['4-3-3', 'Coach R', 'Rangers', 'Heart of Midlothian']);
  const tav = home.players.find((p) => p.name === 'J. Tavernier'), sub = home.players.find((p) => p.name === 'Sub One');
  assert.deepEqual([tav.pos, tav.offMin, tav.replacedBy, sub.pos, sub.onMin, sub.replaced, sub.starter], ['Defender', 60, 'Sub One', 'Substitute', 60, 'J. Tavernier', false]);
  assert.deepEqual(away.players.find((p) => p.name === 'Hearts Man').yellow, [47]);
  assert.deepEqual(d.notes, []);
});

test('fetchMatchPage: a game with no captured detail throws, so existing detail is kept', async () => {
  setSql(async (q) => (/from ref\.fixtures f join/.test(q) ? [{ ...D.fixture, id: '5', has_events: 'false', has_lineups: 'false' }] : []));
  await assert.rejects(fetchMatchPage('5'), /no match detail captured/);
  await assert.rejects(fetchMatchPage('abc; drop table'), /not valid/);
  setSql(async (q) => (/from ref\.fixtures f join/.test(q) ? [{ ...D.fixture, id: '5', has_events: 'true', has_lineups: 'true' }] : /fixture_lineups/.test(q) ? D.lineups : /fixture_players/.test(q) ? D.players : D.events));
  assert.equal((await fetchMatchPage('5')).events.length, 5);
});

test('fdTable: maps rows to the app table shape; refuses a stale table; asks for the right competition by name and country', async () => {
  const row = (rank, team, pts, form, age = '3600') => ({ rank: String(rank), team, p: '18', w: '12', d: '4', l: '2', gf: '35', ga: '15', gd: '20', pts: String(pts), form, age });
  const asked = [];
  const db = (head, rows) => setSql(async (q, p) => { if (/from ref\.competition_seasons cs/.test(q)) { asked.push(p); return head ? [head] : []; } return /from ref\.fixtures/.test(q) ? [] : rows; });
  db({ csid: '9', season: '2026' }, [row(1, 'Rangers', 40, 'WWWDLWW'), row(2, 'Heart Of Midlothian', 38, 'WDW')]);
  const t = await fdTable('scottish-premiership');
  assert.deepEqual(asked[0], ['Premiership', 'GB-SCT']);
  assert.deepEqual(t[0], { pos: 1, team: 'Rangers', p: 18, w: 12, d: 4, l: 2, gf: 35, ga: 15, gd: 20, pts: 40, form: ['W', 'W', 'D', 'L', 'W', 'W'], last: null });
  assert.equal(t[1].team, 'Heart of Midlothian');
  await fdTable('championship'); assert.deepEqual(asked[1], ['Championship', 'GB-ENG']);
  await fdTable('conference-league'); assert.deepEqual(asked[2], ['UEFA Europa Conference League', 'World']);
  db({ csid: '9', season: '2026' }, [row(1, 'Rangers', 40, '', String(80 * 3600))]); await assert.rejects(fdTable('scottish-premiership'), /stale/);
  db(undefined, []); await assert.rejects(fdTable('scottish-premiership'), /no table/);
  await assert.rejects(fdTable('made-up-league'), /no football-data competition/);
});

test('mapDetail carries football-data player ids to players and events (match by id, not spelling)', () => {
  const d = mapDetail({
    fixture: { home_id: '7', away_id: '8', home: 'Rangers', away: 'Hearts' },
    lineups: [],
    players: [
      { club_id: '7', player_name: 'M. Kim', player_id: '1534', shirt: '10', position: 'ATT', starter: 'true' },
      { club_id: '7', player_name: 'B. Bouanani', player_id: '2001', shirt: '26', position: 'MID', starter: 'true' },
      { club_id: '7', player_name: 'R. Naderi', player_id: '2002', shirt: '20', position: 'MID', starter: 'false' }],
    events: [
      { seq: '1', minute: '55', extra_minute: null, club_id: '7', type: 'goal', player_name: 'M. Kim', player_id: '1534', assist_name: 'B. Bouanani', assist_id: '2001' },
      { seq: '2', minute: '70', extra_minute: null, club_id: '7', type: 'sub', player_name: 'M. Kim', player_id: '1534', assist_name: 'R. Naderi', assist_id: '2002' },
      { seq: '3', minute: '80', extra_minute: null, club_id: '7', type: 'goal', player_name: 'X', player_id: null, assist_name: null, assist_id: null }] });
  assert.deepEqual(d.sides[0].players.map((p) => p.ref), ['1534', '2001', '2002']);
  const g = d.events.find((e) => e.type === 'goal');
  assert.deepEqual([g.ref, g.aref], ['1534', '2001']);
  const s = d.events.find((e) => e.type === 'sub');
  assert.deepEqual([s.ref, s.aref], ['1534', '2002']);
  assert.equal(d.events.find((e) => e.minute === 80).ref, null);
});

test('tablesSql builds the upsert and escapes apostrophes', () => {
  const out = tablesSql([{ comp: 'scottish-league-two', name: 'Scottish League Two', rows: [{ team: "Queen's Park" }] }]);
  assert.match(out, /insert into public\.pro_tables/);
  assert.ok(out.includes("Queen''s Park"));
});

test('mapDetail puts cards on the line-up row by player id when the names differ', async () => {
  const { mapDetail } = await import('../sources/footballdata-detail.mjs');
  const d = mapDetail({ fixture: { home_id: '1', away_id: '2', home: 'Hibernian', away: 'Rangers' }, lineups: [],
    players: [{ club_id: '2', player_name: 'J. Penrice', player_id: '1334', shirt: '29', position: 'DEF', starter: 'true' }],
    events: [{ seq: '1', minute: '77', club_id: '2', type: 'red', player_name: 'James Penrice', player_id: '1334' }] });
  assert.deepEqual(d.sides[1].players[0].red, [77]);
});

test('mapDetail leaves out shoot-out kicks and nameless extra goals', async () => {
  const { mapDetail } = await import('../sources/footballdata-detail.mjs');
  const g = (seq, minute, type, player_name) => ({ seq: String(seq), minute: String(minute), club_id: '1', type, player_name });
  const d = mapDetail({ fixture: { home_id: '1', away_id: '2', home: 'A', away: 'B', home_goals: '1', away_goals: '0', status_short: 'PEN' }, lineups: [], players: [],
    events: [g(1, 21, 'goal', 'X'), g(2, 40, 'goal', null), g(3, 91, 'penalty', 'Y'), g(4, 92, 'penalty', 'Z')] });
  assert.deepEqual(d.events.map((e) => e.player), ['X']);
});

test('addMissingResults: results the provider table does not count yet are added once, and the table re-ranked', () => {
  const row = (id, pos, team, p, pts) => ({ id, pos, team, p, w: 0, d: 0, l: 0, gf: 0, ga: 0, gd: 0, pts, form: [] });
  const game = (home, away, hg, ag, day) => ({ home, away, hg: String(hg), ag: String(ag), kickoff: `2026-12-${day}T15:00:00Z` });
  const t = addMissingResults([row('1', 1, 'A', 1, 3), row('2', 2, 'B', 1, 0)], [game('1', '2', 1, 0, '19'), game('2', '1', 4, 0, '26')]);
  assert.deepEqual(t.map((r) => [r.team, r.pos, r.p, r.pts, r.gd]), [['B', 1, 2, 3, 4], ['A', 2, 2, 3, -4]]);
  assert.equal(t[0].last, '2026-12-26T15:00:00Z');
  const same = addMissingResults([row('1', 1, 'A', 1, 0), row('2', 2, 'B', 1, 3)], [game('1', '2', 1, 0, '19')]);
  assert.deepEqual(same.map((r) => r.team), ['A', 'B']);   // nothing missing: provider order is kept
});
