import test from 'node:test';
import assert from 'node:assert/strict';
import { toSql } from '../import.mjs';

test('sql: a game from the other source is replaced by a full row, and kept when the new row is bare', () => {
  const base = { teams: ['rangers'], comp: 'x', date: '2026-12-05', kickoff: '15:00', home: 'Rangers', away: 'Dundee United', homeGoals: 2, awayGoals: 1, status: 'finished', rawStatus: 'FT', pageId: '99', source: 'footballdata', ref: 'r1' };
  const withDetail = toSql([{ ...base, detail: { venue: 'Ibrox', attendance: null, referee: null, sides: [], events: [], notes: [] } }], 'bbc');
  assert.match(withDetail, /delete from public\.pro_matches where match_date = '2026-12-05' and source <> 'footballdata'/);
  assert.doesNotMatch(withDetail, /where not exists/);
  const bare = toSql([base], 'bbc');
  assert.match(bare, /where not exists \(select 1 from public\.pro_matches where match_date = '2026-12-05' and source <> 'footballdata'/);
  assert.doesNotMatch(bare, /delete from public\.pro_matches/);
  const plain = toSql([{ ...base, source: undefined }], 'bbc');
  assert.match(plain, /'bbc', 'r1'/);
});
