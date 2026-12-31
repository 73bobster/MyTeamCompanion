// football-data match detail: events, line-ups, venue and referee for one fixture, read from the shared football-data database.
// No attendance (stays null). Only games the football-data loader has
// captured have detail; for any other game this throws and the game keeps whatever detail it already has.
import { sql } from '../footballdb.mjs';
import { appName } from './footballdata.mjs';

const POS = { GK: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', ATT: 'Forward' };
const surnameOf = (n) => String(n || '').replace(/^[A-Z]\.\s*/, '').trim();

/** rows from the four football-data queries -> the importer's detail shape. Pure. */
export function mapDetail({ fixture, lineups, players, events }) {
  const notes = [];
  const sideOfClub = (cid) => (String(cid) === String(fixture.home_id) ? 'home' : String(cid) === String(fixture.away_id) ? 'away' : null);
  const sides = ['home', 'away'].map((side) => {
    const cid = side === 'home' ? fixture.home_id : fixture.away_id;
    const l = lineups.find((x) => String(x.club_id) === String(cid)) || {};
    return { side, club: appName(side === 'home' ? fixture.home : fixture.away), manager: l.coach || null, formation: l.formation || null,
      players: players.filter((p) => String(p.club_id) === String(cid)).sort((a, b) => (a.starter === 'true' ? 0 : 1) - (b.starter === 'true' ? 0 : 1) || Number(a.shirt || 99) - Number(b.shirt || 99)).map((p) => ({
        num: p.shirt == null ? null : Number(p.shirt), surname: surnameOf(p.player_name), name: p.player_name, ref: p.player_id || null, pos: p.starter === 'true' ? (POS[p.position] || null) : 'Substitute',
        starter: p.starter === 'true', shots: p.shots ?? null, keyPasses: p.key_passes ?? null, saves: p.saves ?? null, tackles: p.tackles ?? null, captain: false, yellow: [], red: [], offMin: null, replacedBy: null, onMin: null, replaced: null })) };
  });
  // by football-data player id first: events spell names in full ("James Penrice"), line-ups often do not ("J. Penrice")
  const find = (s, name, ref) => (ref && s.players.find((p) => p.ref && String(p.ref) === String(ref))) || s.players.find((p) => p.name === name);
  const out = [];
  const sorted = [...events].sort((a, b) => Number(a.seq) - Number(b.seq));
  for (const e of sorted) {
    if ((e.type === 'yellow' || e.type === 'red') && !String(e.player_name || '').trim()) continue;   // the feed sometimes sends a card with no player: drop it
    const side = sideOfClub(e.club_id);
    const s = sides.find((q) => q.side === side);
    if (!s) { notes.push(`event for unknown club: ${e.type}`); continue; }
    const minute = (Number(e.minute) || 0) + (Number(e.extra_minute) || 0);
    const player = e.player_name || null;
    const before = out.length;
    const ref = e.player_id || null, aref = e.assist_id || null;
    if (e.type === 'goal' || e.type === 'penalty') {
      out.push({ type: 'goal', side, minute, player, ref, assist: e.assist_name || null, aref, detail: e.type === 'penalty' ? 'penalty' : null });
    } else if (e.type === 'own_goal') {
      // credit the goal to the opposition of the player who put it in, found from the line-ups (not from which club the feed lists it under)
      const owner = sides.find((q) => find(q, player, ref));
      out.push({ type: 'own_goal', side: owner ? (owner.side === 'home' ? 'away' : 'home') : side, minute, player, ref, assist: null, detail: null });
    } else if (e.type === 'yellow') {
      out.push({ type: 'yellow', side, minute, player, ref, assist: null, detail: null }); const p = find(s, player, ref); if (p) p.yellow.push(minute);
    } else if (e.type === 'red') {
      out.push({ type: 'red', side, minute, player, ref, assist: null, detail: /second/i.test(e.detail || '') ? 'second yellow' : null }); const p = find(s, player, ref); if (p) p.red.push(minute);
    } else if (e.type === 'sub') {
      // player = the one going off, assist = the one coming on
      const off = find(s, player, ref), on = find(s, e.assist_name, aref), onName = e.assist_name || null;
      out.push({ type: 'sub', side, minute, player, ref, assist: null, on: onName, aref: (on && on.ref) || aref, detail: null });
      if (off) { off.offMin = minute; off.replacedBy = onName; } else notes.push(`substitution: player off not in line-up: ${player}`);
      if (on) { on.onMin = minute; on.replaced = player; } else notes.push(`substitution: player on not in line-up: ${onName}`);
    }
    if (out.length > before) out[before].base = Number(e.minute) || 0;   // the minute before stoppage time is added
  }
  // the feed can list more goals than the score: nameless entries, and penalty shoot-out kicks. Neither is a goal for a player.
  const score = fixture.home_goals == null || fixture.away_goals == null ? null : Number(fixture.home_goals) + Number(fixture.away_goals);
  const isGoal = (e) => e.type === 'goal' || e.type === 'own_goal';
  const extraGoals = () => score !== null && out.filter(isGoal).length > score;
  for (let i = out.length - 1; i >= 0; i--) if (extraGoals() && isGoal(out[i]) && !out[i].player) out.splice(i, 1);
  if (fixture.status_short === 'PEN') for (let i = out.length - 1; i >= 0; i--) if (extraGoals() && out[i].type === 'goal' && out[i].detail === 'penalty') out.splice(i, 1);
  out.sort((a, b) => a.minute - b.minute);
  return { venue: fixture.venue_name || null, attendance: null, referee: fixture.referee || null, sides, events: out, notes };
}

export async function fetchMatchPage(pageId) {
  if (!/^\d+$/.test(String(pageId))) throw new Error(`football-data fixture id "${pageId}" is not valid`);
  const [fixture] = await sql(`select f.id::text as id, f.home_club_id::text as home_id, f.away_club_id::text as away_id, h.name as home, a.name as away, f.venue_name, f.referee, f.home_goals::text as home_goals, f.away_goals::text as away_goals, f.status_short, (f.events_at is not null)::text as has_events, (f.lineups_at is not null)::text as has_lineups
    from ref.fixtures f join ref.clubs h on h.id = f.home_club_id join ref.clubs a on a.id = f.away_club_id where f.id = $1::bigint`, [pageId]);
  if (!fixture) throw new Error(`football-data fixture ${pageId}: not found`);
  if (fixture.has_events !== 'true' && fixture.has_lineups !== 'true') throw new Error(`football-data fixture ${pageId}: no match detail captured yet`);
  const [lineups, players, events] = await Promise.all([
    sql('select club_id::text as club_id, formation, coach from ref.fixture_lineups where fixture_id = $1::bigint', [pageId]),
    sql('select club_id::text as club_id, player_name, player_id::text as player_id, shirt::text as shirt, position, starter::text as starter, shots::text as shots, key_passes::text as key_passes, saves::text as saves, tackles::text as tackles from ref.fixture_players where fixture_id = $1::bigint', [pageId]),
    sql('select seq::text as seq, minute::text as minute, extra_minute::text as extra_minute, club_id::text as club_id, type, detail, player_name, player_id::text as player_id, assist_name, assist_id::text as assist_id from ref.fixture_events where fixture_id = $1::bigint', [pageId]),
  ]);
  return mapDetail({ fixture, lineups, players, events });
}
