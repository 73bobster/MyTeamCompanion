import test from 'node:test';
import assert from 'node:assert/strict';
import { mapFixture, compName, statusOf, listMatches, resetTeamIds } from '../sources/apifootball.mjs';
import { mapDetail } from '../sources/apifootball-detail.mjs';
import { mapStandings, checkLeague } from '../tables.mjs';
import { toSql } from '../import.mjs';

const fx = (over = {}) => ({
  fixture: { id: 99, date: '2026-12-05T15:00:00+00:00', status: { short: 'FT', long: 'Match Finished' } },
  league: { name: 'Premiership', country: 'Scotland', round: 'Regular Season - 18' },
  teams: { home: { id: 257, name: 'Rangers' }, away: { id: 250, name: 'Dundee Utd' } },
  goals: { home: 2, away: 1 }, ...over,
});

test('fixture maps to the importer row shape, with the app\'s club and competition names', () => {
  const m = mapFixture(fx(), 'rangers');
  assert.deepEqual([m.comp, m.date, m.kickoff, m.home, m.away, m.homeGoals, m.awayGoals, m.status, m.pageId, m.source],
    ['Scottish Premiership', '2026-12-05', '15:00', 'Rangers', 'Dundee United', 2, 1, 'finished', '99', 'apifootball']);
  assert.equal(compName({ name: 'UEFA Champions League', country: 'World', round: 'League Stage - 4' }), 'UEFA Champions League - League Stage - 4');
  assert.equal(compName({ name: 'EFL Cup', country: 'England', round: '3rd Round' }), 'League Cup - 3rd Round');
  assert.deepEqual(['FT', 'NS', '2H', 'PST'].map(statusOf), ['finished', 'scheduled', 'live', 'other']);
});

test('summer time kick-off is shown in UK local time', () => {
  const m = mapFixture(fx({ fixture: { id: 1, date: '2026-08-01T14:00:00+00:00', status: { short: 'NS', long: 'Not Started' } } }), 'rangers');
  assert.equal(m.kickoff, '15:00');
});

test('listMatches: no key, empty answer, plan error and wrong club all throw so the caller can use BBC', async () => {
  const realFetch = globalThis.fetch;
  try {
    resetTeamIds();
    delete process.env.APIFOOTBALL_KEY;
    await assert.rejects(listMatches({ team: 'rangers', months: ['2026-12'] }), /KEY/);
    process.env.APIFOOTBALL_KEY = 'x';
    const answer = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 429, json: async () => body });
    globalThis.fetch = answer({ errors: { plan: 'Free plans do not have access to this season' }, response: [] });
    await assert.rejects(listMatches({ team: 'rangers', months: ['2026-12'] }), /Free plans/);
    globalThis.fetch = answer({ errors: [], response: [] });
    await assert.rejects(listMatches({ team: 'rangers', months: ['2026-12'] }), /no fixtures/);
    await assert.rejects(listMatches({ team: 'not-a-club', months: ['2026-12'] }), /no API-Football id/);
    globalThis.fetch = answer({ errors: [], response: [fx({ teams: { home: { id: 1, name: 'A' }, away: { id: 2, name: 'B' } } })] });
    await assert.rejects(listMatches({ team: 'rangers', months: ['2026-12'] }), /did not match/);
    globalThis.fetch = answer({ errors: [], response: [fx()] });
    const r = await listMatches({ team: 'rangers', months: ['2026-12'] });
    assert.equal(r.length, 1);
  } finally { globalThis.fetch = realFetch; delete process.env.APIFOOTBALL_KEY; resetTeamIds(); }
});

test('match detail: goals, assists, cards, substitutions, own goals credited from the line-ups', () => {
  const pl = (id, name, number, pos) => ({ player: { id, name, number, pos } });
  const d = mapDetail({
    fixture: { venue: { name: 'Ibrox' }, referee: 'W. Collum' },
    teams: { home: { id: 1, name: 'Rangers' }, away: { id: 2, name: 'Dundee Utd' } },
    lineups: [
      { team: { id: 1 }, coach: { name: 'Coach A' }, formation: '4-3-3', startXI: [pl(10, 'J. Smith', 9, 'F'), pl(11, 'K. Lee', 4, 'D')], substitutes: [pl(12, 'M. Roy', 20, 'M')] },
      { team: { id: 2 }, coach: { name: 'Coach B' }, formation: '4-4-2', startXI: [pl(20, 'T. Brown', 5, 'D')], substitutes: [] },
    ],
    events: [
      { time: { elapsed: 12 }, team: { id: 1 }, player: { id: 10, name: 'J. Smith' }, assist: { id: 11, name: 'K. Lee' }, type: 'Goal', detail: 'Normal Goal' },
      { time: { elapsed: 30 }, team: { id: 2 }, player: { id: 20, name: 'T. Brown' }, assist: { id: null, name: null }, type: 'Goal', detail: 'Own Goal' },
      { time: { elapsed: 45, extra: 2 }, team: { id: 2 }, player: { id: 20, name: 'T. Brown' }, assist: {}, type: 'Card', detail: 'Yellow Card' },
      { time: { elapsed: 60 }, team: { id: 1 }, player: { id: 11, name: 'K. Lee' }, assist: { id: 12, name: 'M. Roy' }, type: 'subst', detail: 'Substitution 1' },
      { time: { elapsed: 70 }, team: { id: 1 }, player: { id: 10, name: 'J. Smith' }, assist: {}, type: 'Goal', detail: 'Missed Penalty' },
    ],
  });
  assert.equal(d.venue, 'Ibrox'); assert.equal(d.referee, 'W. Collum'); assert.equal(d.attendance, null);
  assert.equal(d.sides[0].formation, '4-3-3'); assert.equal(d.sides[0].manager, 'Coach A');
  assert.deepEqual(d.events.map((e) => [e.minute, e.type, e.side, e.player]), [[12, 'goal', 'home', 'J. Smith'], [30, 'own_goal', 'home', 'T. Brown'], [47, 'yellow', 'away', 'T. Brown'], [60, 'sub', 'home', 'K. Lee']]);
  assert.equal(d.events[0].assist, 'K. Lee');
  const roy = d.sides[0].players.find((p) => p.name === 'M. Roy');
  assert.deepEqual([roy.starter, roy.onMin, roy.replaced], [false, 60, 'K. Lee']);
  assert.deepEqual(d.sides[1].players[0].yellow, [47]);
  assert.equal(d.notes.length, 0);
});

test('standings map to the table row shape and a wrong league id is refused', () => {
  const resp = [{ league: { name: 'League One', country: 'England', standings: [[
    { rank: 1, team: { name: 'Leicester' }, points: 40, goalsDiff: 12, form: 'WWDLW', all: { played: 18, win: 12, draw: 4, lose: 2, goals: { for: 30, against: 18 } } }]] } }];
  assert.deepEqual(mapStandings(resp)[0], { pos: 1, team: 'Leicester City', p: 18, w: 12, d: 4, l: 2, gf: 30, ga: 18, gd: 12, pts: 40, form: ['W', 'W', 'D', 'L', 'W'] });
  checkLeague('league-one', resp);
  assert.throws(() => checkLeague('league-two', resp), /mismatch/);
  assert.throws(() => checkLeague('scottish-league-one', resp), /mismatch/);
});

test('sql: a game from the other source is replaced by a full row, and kept when the new row is bare', () => {
  const base = { teams: ['rangers'], comp: 'x', date: '2026-12-05', kickoff: '15:00', home: 'Rangers', away: 'Dundee United', homeGoals: 2, awayGoals: 1, status: 'finished', rawStatus: 'FT', pageId: '99', source: 'apifootball', ref: 'r1' };
  const withDetail = toSql([{ ...base, detail: { venue: 'Ibrox', attendance: null, referee: null, sides: [], events: [], notes: [] } }], 'bbc');
  assert.match(withDetail, /delete from public\.pro_matches where match_date = '2026-12-05' and source <> 'apifootball'/);
  assert.doesNotMatch(withDetail, /where not exists/);
  const bare = toSql([base], 'bbc');
  assert.match(bare, /where not exists \(select 1 from public\.pro_matches where match_date = '2026-12-05' and source <> 'apifootball'/);
  assert.doesNotMatch(bare, /delete from public\.pro_matches/);
  const plain = toSql([{ ...base, source: undefined }], 'bbc');
  assert.match(plain, /'bbc', 'r1'/);
});
