// Pure ranking helpers (no Firebase): points, tie-breaks, shared ranks and lifetime win count.
export const points = o => (o.wins || 0) * 10 + (o.kills || 0);

// One row per player from match score records.
// `wins` = wins inside the period, `lifetime` = the player's total wins as saved on their latest score
// (older score records lack it, so the period wins are used instead). The badge uses `lifetime`.
export function aggregatePlayers(scores) {
  const m = {};
  for (const s of scores) {
    const o = m[s.uid] || (m[s.uid] = { id: s.uid, name: s.ign, kills: 0, wins: 0, n: 0, lifetime: 0, lifeAt: -1 });
    o.kills += s.kills || 0; o.wins += s.win ? 1 : 0; o.n++;
    if (typeof s.totalWins === 'number' && (s.at || 0) >= o.lifeAt) { o.lifetime = s.totalWins; o.lifeAt = s.at || 0; }
    if ((s.at || 0) >= o.lifeAt && s.ign) o.name = s.ign; // latest in-game name
  }
  return Object.values(m).map(o => ({ ...o, lifetime: Math.max(o.lifetime, o.wins) }));
}

// Sort and give ranks. mode 'pts' = points then kills; 'kills' = kills then points.
// Further tie-breaks: more wins, fewer matches (better average), then name. Rows that are equal on both
// main keys share a rank (1, 1, 3 ...), so two players on the same score are not split by name.
export function rankList(list, mode) {
  const a = mode === 'kills' ? o => [o.kills || 0, points(o)] : o => [points(o), o.kills || 0];
  const rows = [...list].sort((x, y) => {
    const p = a(x), q = a(y);
    return q[0] - p[0] || q[1] - p[1] || (y.wins || 0) - (x.wins || 0) || (x.n || 0) - (y.n || 0) || String(x.name).localeCompare(String(y.name));
  });
  rows.forEach((o, i) => {
    const prev = rows[i - 1];
    o.rank = prev && a(prev)[0] === a(o)[0] && a(prev)[1] === a(o)[1] ? prev.rank : i + 1;
  });
  return rows;
}
