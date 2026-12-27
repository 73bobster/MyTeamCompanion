// Run: node --test importer/test
import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, monthRange, inPollWindow, ukHour, toSql } from '../import.mjs';
import { mapDetail } from '../sources/footballdata-detail.mjs';

const m = (team, home, away, extra = {}) => ({ team, comp: 'Scottish Premiership', date: '2026-10-28', kickoff: '19:45', home, away, homeGoals: 2, awayGoals: 2, status: 'finished', rawStatus: 'Full time', ...extra });

test('a derby on both clubs pages merges into one row', () => {
  const rows = merge([m('rangers', 'Heart of Midlothian', 'Rangers'), m('heart-of-midlothian', 'Heart of Midlothian', 'Rangers'), m('rangers', 'Rangers', 'Aberdeen', { date: '2026-10-31' })]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find((r) => r.home === 'Heart of Midlothian').teams, ['rangers', 'heart-of-midlothian']);
});

test('month range, polling window and sql quoting', () => {
  assert.deepEqual(monthRange('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01']);
  assert.equal(inPollWindow(new Date('2026-11-02T12:59:00Z')), false); // 12:59 UK (GMT)
  assert.equal(inPollWindow(new Date('2026-11-03T00:43:00Z')), true); // after midnight still polls
  assert.equal(inPollWindow(new Date('2026-11-03T06:00:00Z')), false);
  assert.equal(inPollWindow(new Date('2026-11-02T13:00:00Z')), true);
  assert.equal(inPollWindow(new Date('2026-11-02T23:59:00Z')), true);
  assert.equal(inPollWindow(new Date('2026-07-02T12:30:00Z')), true); // 13:30 UK (BST)
  assert.equal(ukHour(new Date('2026-07-02T22:30:00Z')), 23);
  const sql = toSql(merge([{ team: 't', comp: "Ladies' Cup", date: '2026-10-31', kickoff: null, home: "O'Neil", away: 'B', homeGoals: 1, awayGoals: 0, status: 'finished', rawStatus: 'Full time' }]), 'bbc');
  assert.match(sql, /'Ladies'' Cup'/);
  assert.match(sql, /on conflict \(source, source_ref\)/);
});


test('detail rows are written as a replace-per-match transaction', () => {
  const d = mapDetail({ fixture: { home_id: '7', away_id: '8', home: 'Rangers', away: 'Heart Of Midlothian', venue_name: 'Ibrox', referee: 'A Ref' },
    lineups: [{ club_id: '7', formation: '4-3-3', coach: 'R' }, { club_id: '8', formation: '4-4-2', coach: 'H' }],
    players: [{ club_id: '7', player_name: 'J. Tavernier', shirt: '2', position: 'DEF', starter: 'true' }, { club_id: '7', player_name: 'Sub One', shirt: '14', position: 'MID', starter: 'false' },
      { club_id: '8', player_name: 'Hearts Man', shirt: '9', position: 'ATT', starter: 'true' }],
    events: [{ seq: '1', minute: '10', extra_minute: null, club_id: '7', type: 'goal', detail: 'Normal Goal', player_name: 'J. Tavernier', assist_name: 'Sub One' },
      { seq: '2', minute: '45', extra_minute: '2', club_id: '8', type: 'yellow', detail: 'Yellow Card', player_name: 'Hearts Man', assist_name: null },
      { seq: '3', minute: '60', extra_minute: null, club_id: '7', type: 'sub', detail: 'Substitution 1', player_name: 'J. Tavernier', assist_name: 'Sub One' }] });
  const row = m('t', 'Rangers', 'Heart of Midlothian', { ref: '2026-10-28|R|H', teams: ['t'], pageId: '1', source: 'footballdata', detail: d });
  const sql = toSql([row], 'footballdata');
  assert.match(sql, /^-- Generated[\s\S]*\nbegin;/);
  assert.match(sql, /commit;\n$/);
  assert.match(sql, /delete from public\.pro_match_players/);
  assert.equal((sql.match(/insert into public\.pro_match_players/g) || []).length, 3);
  assert.equal((sql.match(/insert into public\.pro_match_events/g) || []).length, 3);
});

test('toSql writes player_ref / assist_ref, and null when there is no id (never anything unsafe)', () => {
  const row = { team: 't', comp: 'C', date: '2026-12-20', kickoff: null, home: 'A', away: 'B', homeGoals: 1, awayGoals: 0, status: 'finished', rawStatus: 'Full time', ref: 'r', teams: ['t'], source: 'footballdata',
    detail: { sides: [{ side: 'home', players: [{ num: 10, name: 'M. Kim', surname: 'Kim', pos: 'Forward', starter: true, captain: false, yellow: [], red: [], ref: '1534' }] }],
      events: [{ type: 'goal', side: 'home', minute: 55, player: 'M. Kim', ref: '1534', assist: 'B', aref: "1; drop table x" }] } };
  const sql = toSql([row], 'footballdata');
  assert.match(sql, /player_ref\) values \(.*, 1534\) on conflict/);
  assert.match(sql, /player_ref, assist_ref\) values \(.*, 1534, null\);/);
});

test('a moved game replaces the row stored under its old date', () => {
  const row = { comp: 'C', date: '2027-01-13', kickoff: '20:00', home: 'St Johnstone', away: 'Rangers', status: 'scheduled', rawStatus: 'Not Started', ref: '2027-01-13|St Johnstone|Rangers', teams: ['rangers'], pageId: '5202', source: 'footballdata' };
  assert.match(toSql([row], 'footballdata'), /delete from public\.pro_matches where source = 'footballdata' and page_id = '5202' and source_ref <> '2027-01-13\|St Johnstone\|Rangers';/);
});
