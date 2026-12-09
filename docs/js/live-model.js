// Live game analysis, the maths (no DOM): from docs/data/live/<gameId>.json (scripts/soloq/live_analysis.py)
// to one model per player (season, champion, recent form, tags, strength) and per team (averages,
// composition, duos), the lane duels and the estimated win chance. Pure functions over the file plus
// Data Dragon's champion rows, so the page only paints.
import { score, rankName, POS_ES, TIER_ES } from './shared.js';
import { champInfo, champName } from './ddragon.js';

export const ROLE_ORDER = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const DAY = 86400e3;
const FALLBACK_SCORE = 1300; // Silver/Gold border: an unranked player in a team with nobody ranked

const avg = arr => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : null);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// 1.234.567 → «1,2 M», 45.300 → «45,3 k»
export function fmtPoints(n) {
  if (n == null) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace('.', ',')} M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace('.', ',')} k`;
  return String(n);
}
export const fmtPct = x => (x == null ? '—' : `${Math.round(x * 100)}%`);
export const fmtDec = (x, n = 1) => (x == null ? '—' : x.toFixed(n).replace('.', ','));

/* ---------- one player ---------- */
// Recent soloQ games (newest first, remakes out): results, KDA, streak, positions, games with this champion.
export function formOf(p) {
  const games = [...(p.form?.games || [])].filter(g => !g.remake).sort((a, b) => (b.end || 0) - (a.end || 0));
  const n = games.length;
  const wins = games.filter(g => g.win).length;
  const k = avg(games.map(g => g.k || 0)), d = avg(games.map(g => g.d || 0)), a = avg(games.map(g => g.a || 0));
  let streak = null;
  if (n) {
    let run = 1;
    while (run < n && games[run].win === games[0].win) run++;
    streak = { win: games[0].win, n: run };
  }
  const pos = {};
  for (const g of games) if (g.pos) pos[g.pos] = (pos[g.pos] || 0) + 1;
  const top = Object.entries(pos).sort((x, y) => y[1] - x[1])[0];
  const name = champInfo(p.championId)?.id?.toLowerCase();
  const sameChamp = games.filter(g => (g.championId && g.championId === p.championId)
    || (!g.championId && name && String(g.champion || '').toLowerCase() === name));
  return {
    games, n, wins, wr: n ? wins / n : null,
    k, d, a, kda: n ? (games.reduce((s, g) => s + (g.k || 0) + (g.a || 0), 0) / Math.max(1, games.reduce((s, g) => s + (g.d || 0), 0))) : null,
    streak,
    mainRole: top ? { role: top[0], share: top[1] / n } : null,
    champ: { n: sameChamp.length, wins: sameChamp.filter(g => g.win).length },
    last: n ? games[0].end : null,
    complete: p.key ? true : Array.isArray(p.form?.ids) && (p.form.games || []).length >= p.form.ids.length,
    known: p.key ? true : Array.isArray(p.form?.ids),
    expected: p.key ? n : (p.form?.ids || []).length, // games listed by Riot, downloaded or not yet
    source: p.form?.source || (p.key ? 'challenge' : 'riot'),
  };
}

function seasonOf(r) {
  if (!r) return null;
  const games = (r.wins || 0) + (r.losses || 0);
  return { ...r, games, wr: games ? r.wins / games : null, score: score(r), name: rankName(r) };
}

// The tags under a player's name: [{ text, tone: good | bad | warn | info | ours, title }].
export function tagsOf(m, ctx) {
  const t = [];
  const add = (text, tone, title = '') => t.push({ text, tone, title });
  const champ = champName(champInfo(m.championId)?.id || '') || 'este campeón';
  if (m.key) add('Del reto', 'ours', 'Uno de los seis del SoloQ Challenge');
  const f = m.recent, ms = m.mastery;
  // champion experience
  const share = f.n >= 3 ? f.champ.n / f.n : 0;
  if (f.n >= 6 && share >= 0.7) add(`OTP de ${champ}`, 'good', `${f.champ.n} de sus últimas ${f.n} partidas con ${champ}`);
  else if ((ms && ms.rank === 1 && ms.points >= 50000) || (f.n >= 4 && share >= 0.4)) {
    add(`Main ${champ}`, 'good', ms?.rank === 1 ? `Su campeón con más maestría (${fmtPoints(ms.points)} puntos)` : `${f.champ.n} de sus últimas ${f.n} partidas`);
  }
  if (m.masteryRead) {
    if (!ms || ms.points < 1500) add('Primera vez', 'bad', ms ? `Solo ${ms.points} puntos de maestría con ${champ}` : `Nunca había jugado a ${champ}`);
    else if (ms.points < 10000) add('Poca experiencia', 'warn', `${fmtPoints(ms.points)} puntos de maestría con ${champ}`);
    if (ms?.lastPlayTime && ctx.at - ms.lastPlayTime > 30 * DAY) {
      add(`${Math.round((ctx.at - ms.lastPlayTime) / DAY)} días sin ${champ}`, 'warn', 'Hace mucho que no lo juega');
    }
  }
  // form
  if (f.streak && f.streak.n >= 3) {
    if (f.streak.win) add(`Racha de ${f.streak.n}`, 'good', `${f.streak.n} victorias seguidas en soloQ`);
    else add(`${f.streak.n} derrotas seguidas`, 'bad', '¿Tilt?');
  } else if (m.season?.hotStreak) add('En racha', 'good', 'Riot lo marca en racha: 3 o más victorias seguidas');
  if (f.n >= 5 && f.kda >= 4) add(`KDA ${fmtDec(f.kda)}`, 'good', `KDA de sus últimas ${f.n} partidas`);
  else if (f.n >= 5 && f.d >= 8) add('Muere mucho', 'bad', `${fmtDec(f.d)} muertes por partida en las últimas ${f.n}`);
  if (m.smurf) add('¿Smurf?', 'warn', m.smurf);
  // role
  if (m.role && f.mainRole && f.n >= 5 && f.mainRole.share >= 0.6 && f.mainRole.role !== m.role) {
    add('Fuera de su rol', 'warn', `Suele jugar ${POS_ES[f.mainRole.role]} (${Math.round(f.mainRole.share * 100)}% de sus últimas ${f.n})`);
  }
  if (f.last && ctx.at - f.last > 14 * DAY) add(`Vuelve tras ${Math.round((ctx.at - f.last) / DAY)} días`, 'warn', 'Su última partida de soloQ fue hace mucho');
  // league flags
  if (m.season?.veteran) add('Veterano', 'info', 'Lleva más de 100 partidas en esta división');
  if (m.season?.freshBlood) add('Recién subido', 'info', 'Acaba de llegar a esta división');
  if (m.season?.inactive) add('Inactivo', 'info', 'Riot lo marca inactivo en su liga');
  if (m.rankRead && !m.season && !m.key) add('Sin clasificar', 'info', m.flex ? `En flex: ${rankName(m.flex)}` : 'Sin rango en soloQ esta temporada');
  // people
  for (const d of m.duo) add(`Dúo con ${d.name}`, 'info', `Juntos en ${plural(d.games, 'partida reciente', 'partidas recientes')}`);
  for (const x of m.met) {
    const games = x.with + x.against;
    const who = ctx.playerName(x.key);
    const parts = [x.with ? `${x.with} con ${who} (${x.winsWith} ganadas)` : '', x.against ? `${x.against} contra ${who} (${who} ganó ${x.winsAgainst})` : ''].filter(Boolean);
    add(`${x.against && !x.with ? 'Ya se cruzó con' : 'Ya jugó con'} ${who}`, 'info', `${plural(games, 'partida', 'partidas')} del reto: ${parts.join(' y ')}`);
  }
  return t;
}

// A rough strength in rank points (the linear scale of shared.js: 100 per division) with nudges for
// season winrate, recent form and experience on the champion. Only for comparing within this game.
function strengthOf(m, fallback) {
  const base = m.season?.score ?? (m.flex ? score(m.flex) : null) ?? fallback;
  let s = base;
  const why = [];
  if (m.season?.games >= 20) { const d = (m.season.wr - 0.5) * 300; s += d; if (Math.abs(d) >= 15) why.push(d > 0 ? 'gana mucho esta temporada' : 'pierde mucho esta temporada'); }
  if (m.recent.n >= 5) { const d = (m.recent.wr - 0.5) * 200; s += d; if (Math.abs(d) >= 30) why.push(d > 0 ? 'llega en buena forma' : 'llega en mala forma'); }
  if (m.masteryRead) {
    if (!m.mastery || m.mastery.points < 1500) { s -= 120; why.push('primera vez con el campeón'); }
    else if (m.mastery.points < 10000) s -= 50;
    else if (m.mastery.points >= 100000) { s += 60; why.push('domina el campeón'); }
  }
  if (m.smurf) { s += 150; why.push('posible smurf'); }
  return { value: s, base, why, guessed: m.season?.score == null };
}

export function smurfOf(m) {
  const s = m.season;
  if (!s || m.key) return '';
  if (m.level && m.level <= 60 && s.games >= 10 && s.wr >= 0.6) return `Nivel ${m.level} y ${Math.round(s.wr * 100)}% de victorias en ${s.games} partidas`;
  if (s.games >= 15 && s.games <= 100 && s.wr >= 0.68) return `${Math.round(s.wr * 100)}% de victorias en ${s.games} partidas esta temporada`;
  if (m.recent.n >= 8 && m.recent.wr >= 0.8 && m.recent.kda >= 4) return `${m.recent.wins} de ${m.recent.n} recientes ganadas con KDA ${fmtDec(m.recent.kda)}`;
  return '';
}

/* ---------- the game ---------- */
const logistic = (d, scale) => 1 / (1 + 10 ** (-d / scale));

// ctx: { at (ms, "now" of the game), playerByKey(key) → challenge player or null }
export function buildGame(doc, ctx) {
  const at = ctx.at;
  const parts = (doc.participants || []).map((p, i) => {
    const [game, tag] = String(p.riotId || '').split('#');
    const me = p.key ? ctx.playerByKey(p.key) : null;
    const m = {
      ...p, i, me, game: game || '?', tag: tag || '', name: me?.name || game || '?',
      season: seasonOf(p.rank), recent: formOf(p),
    };
    return m;
  });
  // duos: two players of the same team together in at least two of their recent games
  const pairs = new Map();
  for (const rids of Object.values(doc.premades || {})) {
    for (let a = 0; a < rids.length; a++) for (let b = a + 1; b < rids.length; b++) {
      const k = [rids[a], rids[b]].sort().join('|');
      pairs.set(k, (pairs.get(k) || 0) + 1);
    }
  }
  const byRid = new Map(parts.map(p => [p.riotId, p]));
  for (const m of parts) m.duo = [];
  for (const [k, n] of pairs) {
    if (n < 2) continue;
    const [a, b] = k.split('|').map(r => byRid.get(r));
    if (!a || !b || a.teamId !== b.teamId) continue;
    a.duo.push({ name: b.name, games: n, riotId: b.riotId });
    b.duo.push({ name: a.name, games: n, riotId: a.riotId });
  }
  const tagCtx = { at, playerName: key => ctx.playerByKey(key)?.name || key.split('#')[0] };
  for (const m of parts) {
    m.met = m.met || [];
    m.smurf = smurfOf(m);
    m.tags = tagsOf(m, tagCtx);
  }
  const teamIds = [...new Set(parts.map(p => p.teamId))].sort();
  const teams = teamIds.map(id => {
    const ps = parts.filter(p => p.teamId === id)
      .sort((a, b) => (ROLE_ORDER.indexOf(a.role) + 1 || 9) - (ROLE_ORDER.indexOf(b.role) + 1 || 9));
    const ranked = ps.map(p => p.season?.score).filter(x => x != null);
    const fallback = avg(ranked) ?? FALLBACK_SCORE;
    for (const p of ps) p.strength = strengthOf(p, fallback);
    return { id, parts: ps, ours: ps.filter(p => p.key), bans: (doc.bans || []).filter(b => b.teamId === id && b.championId > 0) };
  });
  for (const t of teams) Object.assign(t, teamSummary(t));
  let win = null;
  if (teams.length === 2) {
    const d = teams[0].strength - teams[1].strength;
    const p = Math.min(0.85, Math.max(0.15, logistic(d, 700)));
    win = { [teams[0].id]: p, [teams[1].id]: 1 - p, diff: d };
  }
  const lanes = teams.length === 2 ? ROLE_ORDER.map(role => {
    const a = teams[0].parts.find(p => p.role === role), b = teams[1].parts.find(p => p.role === role);
    if (!a || !b) return null;
    const d = a.strength.value - b.strength.value;
    return { role, a, b, edge: logistic(d, 600), diff: d };
  }).filter(Boolean) : [];
  return { doc, parts, teams, win, lanes };
}

function teamSummary(t) {
  const ps = t.parts;
  const ranked = ps.filter(p => p.season?.score != null);
  const sAvg = avg(ranked.map(p => p.season.score));
  const sw = ps.reduce((s, p) => s + (p.season?.wins || 0), 0), sg = ps.reduce((s, p) => s + (p.season?.games || 0), 0);
  const fw = ps.reduce((s, p) => s + p.recent.wins, 0), fg = ps.reduce((s, p) => s + p.recent.n, 0);
  const masteries = ps.filter(p => p.masteryRead);
  const first = masteries.filter(p => !p.mastery || p.mastery.points < 1500);
  const mains = ps.filter(p => p.tags.some(x => /^(Main|OTP)/.test(x.text)));
  const hot = ps.filter(p => p.recent.streak?.win && p.recent.streak.n >= 3 || (!p.recent.n && p.season?.hotStreak));
  const tilt = ps.filter(p => p.recent.streak && !p.recent.streak.win && p.recent.streak.n >= 3);
  const smurfs = ps.filter(p => p.smurf);
  // composition from Data Dragon: physical vs magic damage (Riot's 0-10 attack / magic ratings) and classes
  let phys = 0, mag = 0;
  const classes = {};
  for (const p of ps) {
    const c = champInfo(p.championId);
    if (!c) continue;
    const a = c.info?.attack ?? 5, m = c.info?.magic ?? 5;
    phys += a / Math.max(1, a + m); mag += m / Math.max(1, a + m);
    const main = c.tags?.[0];
    if (main) classes[main] = (classes[main] || 0) + 1;
  }
  const duoSet = new Set(ps.filter(p => p.duo.length).map(p => p.riotId));
  return {
    rankAvg: sAvg, rankAvgName: sAvg == null ? 'Sin clasificar' : scoreLabel(sAvg),
    rankedCount: ranked.length,
    seasonWr: sg ? sw / sg : null, seasonGames: sg,
    formWr: fg ? fw / fg : null, formGames: fg,
    masteryAvg: masteries.length ? avg(masteries.map(p => p.mastery?.points || 0)) : null,
    firstTimers: first, mains, hot, tilt, smurfs, duos: duoSet.size,
    physical: phys + mag ? phys / (phys + mag) : null, classes,
    strength: avg(ps.map(p => p.strength.value)),
  };
}

// «Oro II» from the linear scale (Master+ as «Master+»).
export function scoreLabel(s) {
  if (s == null) return '—';
  const r = Math.round(s);
  if (r >= 2800) return 'Master+';
  const tiers = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'];
  const divs = ['IV', 'III', 'II', 'I'];
  return `${TIER_ES[tiers[Math.floor(r / 400)]]} ${divs[Math.floor((r % 400) / 100)]}`;
}
export const CLASS_ES = { Fighter: 'Luchador', Tank: 'Tanque', Mage: 'Mago', Assassin: 'Asesino', Marksman: 'Tirador', Support: 'Apoyo' };
