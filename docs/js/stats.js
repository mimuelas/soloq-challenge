// Pure statistics over the derived view (players from buildView in shared.js).
// No DOM access here: every function takes data and returns plain records, so the
// match, player and history pages can reuse them. Days are calendar days in Spain time.
import { score } from './shared.js';

export const TZ = 'Europe/Madrid';
const DAY_MS = 864e5;

/* ---------- time in Spain ---------- */
const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function madridParts(ms) {
  const o = {};
  for (const x of partsFmt.formatToParts(ms)) if (x.type !== 'literal') o[x.type] = Number(x.value);
  return o;
}
// Offset of Spain time against UTC at a given instant, in ms (+1 h in winter, +2 h in summer).
function tzOffset(ms) {
  const o = madridParts(ms);
  return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) - Math.floor(ms / 1000) * 1000;
}
// Calendar day in Spain as 'YYYY-MM-DD'.
export function madridDay(ms) {
  const o = madridParts(ms);
  return `${o.year}-${String(o.month).padStart(2, '0')}-${String(o.day).padStart(2, '0')}`;
}
// Instant (ms) of 00:00 in Spain on the day that contains `ms`.
export function madridMidnight(ms) {
  const [y, m, d] = madridDay(ms).split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  return utc - tzOffset(utc);
}

/* ---------- per game ---------- */
const minutesOf = g => (Number(g.duration) || 0) / 60;
export const kdaOf = g => ((g.kills || 0) + (g.assists || 0)) / Math.max(1, g.deaths || 0);
export const csPerMin = g => (minutesOf(g) ? (g.cs || 0) / minutesOf(g) : null);
export const goldPerMin = g => (minutesOf(g) && g.gold != null ? g.gold / minutesOf(g) : null);

// Rate per minute over several games; null when no game carries the field.
export function perMinute(games, key) {
  const withKey = games.filter(g => g[key] != null && Number(g.duration) > 0);
  const minutes = withKey.reduce((s, g) => s + minutesOf(g), 0);
  return minutes ? withKey.reduce((s, g) => s + (Number(g[key]) || 0), 0) / minutes : null;
}

/* ---------- per player ---------- */
// Pentakills of a player; null when the data has no `pentas` field at all.
export function pentaCount(games) {
  if (!games.some(g => g.pentas != null)) return null;
  return games.reduce((s, g) => s + (Number(g.pentas) || 0), 0);
}

// One row per role played ('' = role unknown), most played first.
export function roleStats(games) {
  const m = new Map();
  for (const g of games) {
    const k = g.position || '';
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(g);
  }
  return [...m.entries()].map(([position, gs]) => {
    const wins = gs.filter(g => g.win).length;
    const k = gs.reduce((s, g) => s + (g.kills || 0), 0), d = gs.reduce((s, g) => s + (g.deaths || 0), 0);
    const a = gs.reduce((s, g) => s + (g.assists || 0), 0);
    return {
      position, games: gs.length, wins, wr: wins / gs.length, kda: (k + a) / Math.max(1, d),
      csm: perMinute(gs, 'cs'), gpm: perMinute(gs, 'gold'), dpm: perMinute(gs, 'damage'),
    };
  }).sort((x, y) => y.games - x.games || y.wins - x.wins);
}

// LP won since `from` (ms): current rank minus the rank at that moment. The rank at `from` is
// the last reading at or before it; with none, the start rank if the challenge (or the player's
// placement) began after `from`. Null when it cannot be known. `est` = start rank was estimated.
export function lpSince(p, from, challengeStart) {
  if (p.current == null) return null;
  const before = (p.history || []).filter(h => Date.parse(h.t) <= from && score(h) != null);
  if (before.length) return { lp: p.current - score(before[before.length - 1]), est: false };
  if (p.base) {
    const since = p.base.placed ?? challengeStart;
    if (Number.isFinite(since) && since >= from) return { lp: p.current - p.base.score, est: !p.base.exact };
  }
  return null;
}

// Games, wins and losses since `from` (ms), remakes left out.
export function gamesSince(p, from) {
  const gs = p.games.filter(g => g.end >= from);
  const wins = gs.filter(g => g.win).length;
  return { games: gs.length, wins, losses: gs.length - wins };
}

// "Hoy" (since 00:00 in Spain) and "last 24 h" for every player.
export function recentForm(view, now = Date.now()) {
  const midnight = madridMidnight(now), dayAgo = now - DAY_MS;
  return view.order.map(p => ({
    p,
    today: { lp: lpSince(p, midnight, view.start), ...gamesSince(p, midnight) },
    last24: { lp: lpSince(p, dayAgo, view.start), ...gamesSince(p, dayAgo) },
  }));
}

/* ---------- group records ---------- */
const allGames = players => players.flatMap(p => p.games.map(g => ({ p, g })));

// Game with the highest value of f(g); ties go to the earliest game. Null if no game has a value.
export function topGame(players, f) {
  let best = null;
  for (const x of allGames(players)) {
    const value = f(x.g);
    if (value == null || !Number.isFinite(value)) continue;
    if (!best || value > best.value || (value === best.value && x.g.end < best.g.end)) best = { ...x, value };
  }
  return best;
}

// Most games one player played on a single day in Spain; ties go to the earliest day.
export function busiestDay(players) {
  let best = null;
  for (const p of players) {
    const days = new Map();
    for (const g of p.games) {
      const d = madridDay(g.end);
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(g);
    }
    for (const [day, gs] of days) {
      const wins = gs.filter(g => g.win).length;
      if (!best || gs.length > best.games || (gs.length === best.games && day < best.day)) {
        best = { p, day, at: gs[0].end, games: gs.length, wins, losses: gs.length - wins };
      }
    }
  }
  return best;
}

// Champion the group played most, with who played it and how often (most first).
export function groupChampion(players) {
  const m = new Map();
  for (const { p, g } of allGames(players)) {
    if (!g.champion) continue;
    const c = m.get(g.champion) || { champion: g.champion, games: 0, wins: 0, by: new Map() };
    c.games++; if (g.win) c.wins++;
    c.by.set(p, (c.by.get(p) || 0) + 1);
    m.set(g.champion, c);
  }
  const best = [...m.values()].sort((a, b) => b.games - a.games || b.wins - a.wins || a.champion.localeCompare(b.champion))[0];
  if (!best) return null;
  const by = [...best.by.entries()].map(([p, games]) => ({ p, games })).sort((a, b) => b.games - a.games || a.p.idx - b.p.idx);
  return { champion: best.champion, games: best.games, wins: best.wins, by };
}

// Single-game records for the home awards. Each entry: { id, p, g, value }.
export function gameRecords(players) {
  const out = [];
  const push = (id, rec) => { if (rec) out.push({ id, ...rec }); };
  push('damage', topGame(players, g => g.damage));
  push('gold', topGame(players, g => g.gold));
  push('csm', topGame(players, csPerMin));
  push('longest', topGame(players, g => (g.duration > 0 ? g.duration : null)));
  return out;
}

/* ---------- head to head ---------- */
// Pairs of challenge players who met in a game, on the same team or against each other.
// Same team = same `team` id; when Riot leaves it out, same result (only one side wins).
export function headToHead(players) {
  const byMatch = new Map();
  for (const { p, g } of allGames(players)) {
    if (!byMatch.has(g.id)) byMatch.set(g.id, []);
    byMatch.get(g.id).push({ p, g });
  }
  const pairs = new Map();
  for (const [id, xs] of byMatch) {
    if (xs.length < 2) continue;
    xs.sort((a, b) => a.p.idx - b.p.idx);
    for (let i = 0; i < xs.length; i++) {
      for (let j = i + 1; j < xs.length; j++) {
        const A = xs[i], B = xs[j];
        const key = `${A.p.idx}-${B.p.idx}`;
        const rec = pairs.get(key) || { a: A.p, b: B.p, with: { games: 0, wins: 0 }, vs: { games: 0, aWins: 0, bWins: 0 }, matches: [], last: 0 };
        const same = A.g.team != null && B.g.team != null ? A.g.team === B.g.team : A.g.win === B.g.win;
        if (same) { rec.with.games++; if (A.g.win) rec.with.wins++; }
        else { rec.vs.games++; if (A.g.win) rec.vs.aWins++; else if (B.g.win) rec.vs.bWins++; }
        rec.matches.push({ id, end: A.g.end, same, aWin: !!A.g.win, aChamp: A.g.champion, bChamp: B.g.champion });
        rec.last = Math.max(rec.last, A.g.end);
        pairs.set(key, rec);
      }
    }
  }
  return [...pairs.values()]
    .map(r => ({ ...r, matches: r.matches.sort((x, y) => y.end - x.end) }))
    .sort((x, y) => (y.with.games + y.vs.games) - (x.with.games + x.vs.games) || y.last - x.last);
}

/* ---------- games per day ---------- */
// One entry per calendar day (Spain) from the start of the challenge to today (or its end),
// with the games of each player. Remakes are left out.
export function gamesPerDay(view, now = Date.now()) {
  if (!Number.isFinite(view.start) || !Number.isFinite(view.end)) return [];
  const until = Math.min(now, view.end);
  if (until < view.start) return [];
  const days = [];
  const index = new Map();
  for (let t = madridMidnight(view.start); t <= until; t = madridMidnight(t + DAY_MS + 3 * 3600e3)) {
    const day = madridDay(t);
    if (index.has(day)) break;
    index.set(day, days.length);
    days.push({ day, at: t, total: 0, wins: 0, per: view.order.map(p => ({ p, games: 0, wins: 0 })) });
  }
  const pos = new Map(view.order.map((p, i) => [p, i]));
  for (const p of view.order) {
    for (const g of p.games) {
      const i = index.get(madridDay(g.end));
      if (i == null) continue;
      const d = days[i], cell = d.per[pos.get(p)];
      d.total++; cell.games++;
      if (g.win) { d.wins++; cell.wins++; }
    }
  }
  return days;
}
