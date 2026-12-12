// API-Football match detail: one /fixtures?id= call returns events, line-ups, venue and referee.
// Same result shape as bbc-detail.mjs. API-Football has no attendance, so that stays null.
import { apiGet, appName } from './apifootball.mjs';

const POS = { G: 'Goalkeeper', D: 'Defender', M: 'Midfielder', F: 'Forward' };
const minuteOf = (t) => (t && t.elapsed != null ? t.elapsed + (t.extra || 0) : 0);
const surnameOf = (n) => String(n || '').replace(/^[A-Z]\.\s*/, '').trim();

export function mapDetail(x) {
  const notes = [];
  const sideOfTeam = (teamId) => (x.teams.home.id === teamId ? 'home' : x.teams.away.id === teamId ? 'away' : null);
  const sides = ['home', 'away'].map((side) => {
    const t = x.teams[side];
    const l = (x.lineups || []).find((q) => q.team && q.team.id === t.id) || {};
    const mk = (e, starter) => ({
      num: e.player.number ?? null, surname: surnameOf(e.player.name), name: e.player.name, pos: starter ? (POS[e.player.pos] || null) : 'Substitute',
      starter, captain: false, yellow: [], red: [], offMin: null, replacedBy: null, onMin: null, replaced: null, _id: e.player.id,
    });
    return { side, club: appName(t.name), manager: (l.coach && l.coach.name) || null, formation: l.formation || null,
      players: [...(l.startXI || []).map((e) => mk(e, true)), ...(l.substitutes || []).map((e) => mk(e, false))] };
  });
  const find = (s, id, name) => s.players.find((p) => (id != null && p._id === id) || (id == null && p.name === name));
  const events = [];
  for (const e of x.events || []) {
    const side = sideOfTeam(e.team && e.team.id);
    const s = sides.find((q) => q.side === side);
    if (!s) { notes.push(`event for unknown team: ${e.type} ${e.detail}`); continue; }
    const minute = minuteOf(e.time);
    const player = e.player && e.player.name;
    if (e.type === 'Goal') {
      if (/missed/i.test(e.detail)) continue;
      if (/own goal/i.test(e.detail)) {
        // Credit the goal to the opposition of the player who put it in, found from the line-ups (not from which team the feed lists it under)
        const owner = sides.find((q) => find(q, e.player && e.player.id, player));
        const credited = owner ? (owner.side === 'home' ? 'away' : 'home') : side;
        events.push({ type: 'own_goal', side: credited, minute, player, assist: null, detail: null });
      } else {
        events.push({ type: 'goal', side, minute, player, assist: (e.assist && e.assist.name) || null, detail: /penalty/i.test(e.detail) ? 'penalty' : null });
      }
    } else if (e.type === 'Card') {
      const p = find(s, e.player && e.player.id, player);
      if (/yellow/i.test(e.detail)) { events.push({ type: 'yellow', side, minute, player, assist: null, detail: null }); if (p) p.yellow.push(minute); }
      else if (/red/i.test(e.detail)) { events.push({ type: 'red', side, minute, player, assist: null, detail: /second/i.test(e.detail) ? 'second yellow' : null }); if (p) p.red.push(minute); }
    } else if (e.type === 'subst') {
      // player = the one going off, assist = the one coming on
      const off = find(s, e.player && e.player.id, player), on = find(s, e.assist && e.assist.id, e.assist && e.assist.name);
      const onName = (e.assist && e.assist.name) || null;
      events.push({ type: 'sub', side, minute, player, assist: null, on: onName, detail: null });
      if (off) { off.offMin = minute; off.replacedBy = onName; } else notes.push(`substitution: player off not in line-up: ${player}`);
      if (on) { on.onMin = minute; on.replaced = player; } else notes.push(`substitution: player on not in line-up: ${onName}`);
    }
  }
  events.sort((a, b) => a.minute - b.minute);
  sides.forEach((s) => s.players.forEach((p) => { delete p._id; }));
  return { venue: (x.fixture.venue && x.fixture.venue.name) || null, attendance: null, referee: x.fixture.referee || null, sides, events, notes };
}

export async function fetchMatchPage(pageId) {
  const r = await apiGet(`/fixtures?id=${encodeURIComponent(pageId)}`);
  if (!r.length) throw new Error(`API-Football fixture ${pageId}: no data`);
  return mapDetail(r[0]);
}
