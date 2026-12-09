// Compare page (#/comparar): the six side by side, from stats.json only (no Riot calls).
//   1. Labels: a funny title for whoever leads (or trails) a stat, with the number behind it.
//   2. Table: per-game averages of the key stats for each player, best and worst of each row marked.
//   3. Face to face: two players, every stat one against the other, and the games they shared.
//   4. Chart: one stat game by game for the six, with dates and smoothing (each game, mean of 5 or 10, running).
//   5. Roles, every champion, games per hour of the day and streaks.
// The chart choices and the duel go in the link (#/comparar?stat=dpm&media=1&fechas=3d&a=…&b=…).
import { esc, store, DEMO, loadingHtml, fmtInt, playerLink, avatar, playerHref, historyHref, POS_ES, MIN_GAMES, NO_MATCH_DATA } from './shared.js';
import { loadStats } from './matches.js';
import { lineChart } from './charts.js';
import { champName, champImg } from './ddragon.js';
import { madridDay, TZ } from './stats.js';

const ROUTE = 'comparar';
const dec = (x, n = 1) => (x == null ? '—' : Number(x).toFixed(n).replace('.', ','));
const pct = x => (x == null ? '—' : `${Math.round(x * 100)}%`);
const int = x => (x == null ? '—' : fmtInt.format(Math.round(x)));
const signed = x => (x == null ? '—' : `${x > 0 ? '+' : x < 0 ? '−' : '±'}${int(Math.abs(x))}`);
const perGame = k => g => (g[k] == null || !g.games ? null : g[k] / g.games);
const fmtShort = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'Europe/Madrid' });

/* ---------- the table: stats.json → players[key].global (averages per game unless noted) ---------- */
// better: 1 higher is better, -1 lower is better, 0 neutral (no best/worst marks).
export const ROWS = [
  { k: 'games', l: 'Partidas', f: int, better: 0 },
  { k: 'wr', l: 'Winrate', f: pct, better: 1 },
  { k: 'kda', l: 'KDA', f: v => dec(v, 2), better: 1 },
  { k: 'kills', l: 'Kills', f: v => dec(v), better: 1 },
  { k: 'deaths', l: 'Muertes', f: v => dec(v), better: -1 },
  { k: 'assists', l: 'Asistencias', f: v => dec(v), better: 1 },
  { k: 'kp', l: 'Participación en kills', f: pct, better: 1 },
  { k: 'dpm', l: 'Daño/min', f: int, better: 1 },
  { k: 'damageShare', l: 'Cuota de daño', f: pct, better: 1 },
  { k: 'cspm', l: 'CS/min', f: v => dec(v), better: 1 },
  { k: 'gpm', l: 'Oro/min', f: int, better: 1 },
  { k: 'vpm', l: 'Visión/min', f: v => dec(v, 2), better: 1 },
  { k: 'goldDiff15', l: 'Oro ±15 contra su rival', f: signed, better: 1 },
  { k: 'soloKills', l: 'Kills en solitario', get: perGame('soloKills'), f: v => dec(v, 2), better: 1 },
  { k: 'deathsBefore10', l: 'Muertes antes del 10', f: v => dec(v, 2), better: -1 },
  { k: 'timeDead', l: 'Tiempo muerto', f: v => (v == null ? '—' : `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`), better: -1 },
  { k: 'objectiveShare', l: 'Objetivos épicos', f: pct, better: 1 },
  { k: 'score', l: 'Nota media', f: v => dec(v), better: 1 },
  { k: 'mvp', l: 'MVPs', f: int, better: 1 },
];
// Every cell of the table opens that player's games in the history, sorted by the stat when the
// history can sort by it (the rest open the list newest first).
const ROW_SORT = { kda: 'kda', kills: 'kills', deaths: 'muertes', dpm: 'dano', goldDiff15: 'oro15', score: 'nota', mvp: 'nota', wr: '', games: '' };
const cellHref = (row, key) => `#/partidas?jugador=${encodeURIComponent(key)}${ROW_SORT[row.k] ? `&orden=${ROW_SORT[row.k]}` : ''}`;
const valueOf = (row, g) => (g ? (row.get ? row.get(g) : g[row.k]) ?? null : null);

/* ---------- the labels ---------- */
// One label per stat: who leads it (dir 1) or trails it (dir -1), among players with MIN_GAMES.
// why(v) explains the number in plain words.
export const LABELS = [
  { id: 'farmer', emoji: '🌾', name: 'El granjero', k: 'cspm', dir: 1, why: v => `${dec(v)} CS por minuto` },
  { id: 'blender', emoji: '💥', name: 'La picadora', k: 'dpm', dir: 1, why: v => `${int(v)} de daño por minuto a campeones` },
  { id: 'kdaPlayer', emoji: '🧮', name: 'KDA player', k: 'kda', dir: 1, why: v => `KDA de ${dec(v, 2)}: no se muere ni queriendo` },
  { id: 'kamikaze', emoji: '💀', name: 'El kamikaze', k: 'deaths', dir: 1, why: v => `${dec(v)} muertes por partida` },
  { id: 'blind', emoji: '🙈', name: 'El ciego', k: 'vpm', dir: -1, why: v => `${dec(v, 2)} de visión por minuto` },
  { id: 'duelist', emoji: '⚔️', name: 'El duelista', get: perGame('soloKills'), dir: 1, why: v => `${dec(v, 2)} kills en solitario por partida` },
  { id: 'bully', emoji: '😤', name: 'Abusón de línea', k: 'goldDiff15', dir: 1, why: v => `${signed(v)} de oro a su rival al minuto 15` },
  { id: 'donor', emoji: '🎁', name: 'El que regala la línea', k: 'goldDiff15', dir: -1, need: v => v < 0, why: v => `${signed(v)} de oro a su rival al minuto 15` },
  { id: 'killer', emoji: '🔪', name: 'El matador', k: 'kills', dir: 1, why: v => `${dec(v)} kills por partida` },
  { id: 'squire', emoji: '🛡️', name: 'El escudero', k: 'assists', dir: 1, why: v => `${dec(v)} asistencias por partida` },
  { id: 'grinder', emoji: '🕹️', name: 'El viciado', k: 'games', dir: 1, why: v => `${int(v)} partidas en el reto` },
  { id: 'ghost', emoji: '👻', name: 'El fantasma', k: 'timeDead', dir: 1, why: v => `${Math.round(v / 60)} min muerto por partida` },
  { id: 'early', emoji: '🩸', name: 'El que se muere pronto', k: 'deathsBefore10', dir: 1, why: v => `${dec(v, 2)} muertes antes del minuto 10 por partida` },
  { id: 'dragon', emoji: '🐉', name: 'El dragonero', k: 'objectiveShare', dir: 1, why: v => `está en el ${pct(v)} de los objetivos de su equipo` },
  { id: 'nanny', emoji: '🍼', name: 'La niñera', k: 'healShield', dir: 1, why: v => `${int(v)} de curas y escudos a aliados por partida` },
  { id: 'sniper', emoji: '🎯', name: 'Francotirador', k: 'skillshotsHit', dir: 1, why: v => `${dec(v)} habilidades acertadas por partida` },
  { id: 'eel', emoji: '🐍', name: 'El escurridizo', k: 'skillshotsDodged', dir: 1, why: v => `${dec(v)} habilidades esquivadas por partida` },
  { id: 'thrower', emoji: '🗑️', name: 'El tirador de partidas', get: perGame('throws'), dir: 1, why: v => `pierde el ${pct(v)} de sus partidas yendo por delante al 15` },
  { id: 'comeback', emoji: '🔄', name: 'El rey de las remontadas', get: perGame('comebacks'), dir: 1, why: v => `gana el ${pct(v)} de sus partidas yendo por detrás al 15` },
  { id: 'punchbag', emoji: '🥊', name: 'El saco de boxeo', k: 'damageTakenShare', dir: 1, why: v => `se come el ${pct(v)} del daño que recibe su equipo` },
  { id: 'everywhere', emoji: '🤝', name: 'El que está en todas', k: 'kp', dir: 1, why: v => `sale en el ${pct(v)} de las kills de su equipo` },
  { id: 'lonewolf', emoji: '🐺', name: 'El lobo solitario', k: 'kp', dir: -1, why: v => `solo sale en el ${pct(v)} de las kills de su equipo` },
  { id: 'lucky', emoji: '🍀', name: 'El que no pierde', k: 'wr', dir: 1, why: v => `gana el ${pct(v)} de sus partidas` },
  { id: 'jinx', emoji: '🐈‍⬛', name: 'El gafe', k: 'wr', dir: -1, why: v => `gana solo el ${pct(v)} de sus partidas` },
  { id: 'star', emoji: '⭐', name: 'El MVP de serie', get: perGame('mvp'), dir: 1, why: v => `MVP de la partida en el ${pct(v)} de las que juega` },
  { id: 'sadstar', emoji: '🥲', name: 'El mejor de los que pierden', get: perGame('ace'), dir: 1, why: v => `ACE (el mejor del equipo que pierde) en el ${pct(v)} de sus partidas` },
  { id: 'multi', emoji: '🎆', name: 'El de los multikills', get: g => (g.games ? ((g.doubles || 0) + (g.triples || 0) + (g.quadras || 0) + (g.pentas || 0)) / g.games : null), dir: 1, why: v => `${dec(v, 2)} multikills por partida` },
  { id: 'opener', emoji: '🥇', name: 'El madrugador', get: perGame('firstBloods'), dir: 1, why: v => `primera sangre en el ${pct(v)} de sus partidas` },
  { id: 'jailer', emoji: '⛓️', name: 'El carcelero', k: 'cc', dir: 1, why: v => `${dec(v)} s de control a rivales por partida` },
  { id: 'wrecker', emoji: '🏚️', name: 'El demoledor', k: 'towers', dir: 1, why: v => `${dec(v)} torres por partida` },
  { id: 'wardhunter', emoji: '🔦', name: 'El cazawards', k: 'wardsKilled', dir: 1, why: v => `${dec(v)} wards rivales rotos por partida` },
  { id: 'pinks', emoji: '💗', name: 'El de las pinks', k: 'controlWards', dir: 1, why: v => `${dec(v)} pinks por partida` },
  { id: 'stingy', emoji: '💸', name: 'El rata de las pinks', k: 'controlWards', dir: -1, why: v => `${dec(v)} pinks por partida` },
  { id: 'rocket', emoji: '🚀', name: 'El adelantado', k: 'xpDiff10', dir: 1, why: v => `${signed(v)} de experiencia a su rival al minuto 10` },
  { id: 'waves', emoji: '🌱', name: 'El de la oleada', k: 'csAt10', dir: 1, why: v => `${dec(v)} CS al minuto 10` },
  { id: 'spree', emoji: '🌪️', name: 'El imparable', k: 'largestSpree', dir: 1, why: v => `su mejor racha: ${int(v)} kills sin morir` },
  { id: 'monster', emoji: '🐲', name: 'El cazador de bichos', k: 'objectiveDamage', dir: 1, why: v => `${int(v)} de daño a objetivos por partida` },
];

// Pure: labels for the given stats → [{ label, key, value }] (ties: more games, then the first in
// stats order). Only players with at least `min` games; a label needs at least two of them and a
// real gap between the first and the second. A label goes to the leader unless they already have
// MAX_PER_PLAYER, then to the next one; in a second pass, whoever still has none gets the first
// label they lead the rest of the field in after the leader (their best showing).
const MAX_PER_PLAYER = 5;
export function assignLabels(players, min = MIN_GAMES) {
  const eligible = Object.entries(players || {}).filter(([, s]) => (s.global?.games || 0) >= min);
  if (eligible.length < 2) return [];
  const out = [];
  const count = new Map();
  const ranked = [];
  for (const lb of LABELS) {
    const vals = eligible.map(([key, s]) => ({ key, games: s.global.games, v: lb.get ? lb.get(s.global) : s.global[lb.k] }))
      .filter(x => x.v != null && Number.isFinite(x.v));
    if (vals.length < 2) continue;
    vals.sort((a, b) => (b.v - a.v) * lb.dir || b.games - a.games);
    if (vals[0].v === vals[1].v) continue;
    // stats that are mostly zero (throws, comebacks) only label someone who has some
    const ok = x => (lb.need ? lb.need(x.v) : true) && !(lb.dir === 1 && !(x.v > 0));
    if (!ok(vals[0])) continue;
    ranked.push({ lb, vals: vals.filter(ok) });
    const who = vals.filter(ok).find((x, i) => (count.get(x.key) || 0) < MAX_PER_PLAYER && (i === 0 || x.v !== vals[0].v)) ;
    if (!who || who !== vals[0]) continue; // only the true leader gets it in the first pass
    count.set(who.key, (count.get(who.key) || 0) + 1);
    out.push({ label: lb, key: who.key, value: who.v });
  }
  // Second pass: nobody stays without a label; give them the free label where they rank best.
  const taken = new Set(out.map(o => o.label.id));
  for (const [key] of eligible) {
    if (count.get(key)) continue;
    let best = null;
    for (const r of ranked) {
      if (taken.has(r.lb.id)) continue;
      const i = r.vals.findIndex(x => x.key === key);
      if (i >= 0 && (!best || i < best.i)) best = { i, r, x: r.vals[i] };
    }
    if (!best || best.i > 1) continue;
    taken.add(best.r.lb.id);
    count.set(key, 1);
    out.push({ label: best.r.lb, key, value: best.x.v });
  }
  return out;
}

/* ---------- the chart: stats.json → rows (one per game, every challenge player in it) ---------- */
export const SERIES = [
  { id: 'kda', l: 'KDA', get: p => (p.k + p.a) / Math.max(1, p.d), f: v => dec(v, 2) },
  { id: 'dpm', l: 'Daño/min', get: (p, r) => p.damage / (r.duration / 60), f: int },
  { id: 'cspm', l: 'CS/min', get: (p, r) => p.cs / (r.duration / 60), f: v => dec(v) },
  { id: 'gpm', l: 'Oro/min', get: (p, r) => p.gold / (r.duration / 60), f: int },
  { id: 'deaths', l: 'Muertes', get: p => p.d, f: v => dec(v) },
  { id: 'kills', l: 'Kills', get: p => p.k, f: v => dec(v) },
  { id: 'score', l: 'Nota', get: p => p.score, f: v => dec(v) },
];
// How each point is smoothed: the game itself, the mean of the last N, or the mean of all so far.
export const WINDOWS = [
  { id: '1', l: 'Cada partida', n: 1, hint: 'Cada punto es una partida' },
  { id: '5', l: 'Media de 5', n: 5, hint: 'Cada punto es la media de sus últimas 5 partidas' },
  { id: '10', l: 'Media de 10', n: 10, hint: 'Cada punto es la media de sus últimas 10 partidas' },
  { id: 'todo', l: 'Acumulada', n: Infinity, hint: 'Cada punto es su media de todo el reto hasta esa partida' },
];
const WINDOW = 5;

// Pure: for each player key, [[nth game, moving average of the last `w`], ...] plus the games.
export function seriesOf(rows, keys, stat, w = WINDOW) {
  const out = new Map(keys.map(k => [k, { games: [], points: [] }]));
  const sorted = [...(rows || [])].filter(r => !r.remake && r.duration > 0).sort((a, b) => a.start - b.start);
  for (const r of sorted) {
    for (const p of r.players || []) {
      const e = out.get(p.key);
      if (!e) continue;
      const v = stat.get(p, r);
      if (v == null || !Number.isFinite(v)) continue;
      e.games.push({ v, r, p });
      const win = Number.isFinite(w) ? e.games.slice(-w) : e.games;
      e.points.push([e.games.length, Math.round((win.reduce((s, x) => s + x.v, 0) / win.length) * 100) / 100]);
    }
  }
  return out;
}

/* ---------- cara a cara: two players, every stat, and the games they shared ---------- */
const keysOf = stats => {
  const keys = (store.view?.order || []).map(p => String(p.key || '').toLowerCase()).filter(k => stats.players?.[k]);
  for (const k of Object.keys(stats.players || {})) if (!keys.includes(k)) keys.push(k);
  return keys;
};
const nameOf = (stats, k) => viewOf(k)?.name || stats.players?.[k]?.name || k;
const who = (stats, k, cls = '') => { const p = viewOf(k); return p ? playerLink(p, null, cls) : esc(nameOf(stats, k)); };

// Pure: rows of the duel and the games both played (same team or against each other).
export function duelOf(stats, a, b) {
  const ga = stats.players?.[a]?.global, gb = stats.players?.[b]?.global;
  const rows = ROWS.map(row => {
    const va = valueOf(row, ga), vb = valueOf(row, gb);
    const win = !row.better || va == null || vb == null || va === vb ? 0 : (va - vb) * row.better > 0 ? 1 : -1;
    return { row, va, vb, win };
  }).filter(r => r.va != null || r.vb != null);
  const shared = [];
  for (const r of stats.rows || []) {
    if (r.remake) continue;
    const ea = (r.players || []).find(x => x.key === a), eb = (r.players || []).find(x => x.key === b);
    if (ea && eb) shared.push({ r, ea, eb, same: ea.team === eb.team });
  }
  return { rows, shared, aWins: rows.filter(x => x.win > 0).length, bWins: rows.filter(x => x.win < 0).length };
}

function duelHtml(stats) {
  const keys = keysOf(stats);
  if (keys.length < 2) return '<p class="empty">Hacen falta dos jugadores con partidas.</p>';
  if (!keys.includes(st.a)) st.a = keys[0];
  if (!keys.includes(st.b) || st.b === st.a) st.b = keys.find(k => k !== st.a);
  const sel = (id, cur) => `<select id="${id}" class="duel-sel" aria-label="${id === 'duel-a' ? 'Primer jugador' : 'Segundo jugador'}">${keys.map(k =>
    `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(nameOf(stats, k))}</option>`).join('')}</select>`;
  const d = duelOf(stats, st.a, st.b);
  const pa = viewOf(st.a), pb = viewOf(st.b);
  const ca = pa?.color || 'var(--muted)', cb = pb?.color || 'var(--muted)';
  const rows = d.rows.map(({ row, va, vb, win }) => {
    const ta = Math.abs(va ?? 0), tb = Math.abs(vb ?? 0), tot = ta + tb || 1;
    return `<div class="duel-row">
      <span class="duel-v${win > 0 ? ' won' : ''}">${va == null ? '—' : esc(row.f(va))}</span>
      <span class="duel-mid"><span class="duel-l">${esc(row.l)}</span>
        <span class="duel-bar"><i style="width:${(ta / tot) * 100}%;background:${ca}"></i><i style="width:${(tb / tot) * 100}%;background:${cb}"></i></span></span>
      <span class="duel-v r${win < 0 ? ' won' : ''}">${vb == null ? '—' : esc(row.f(vb))}</span>
    </div>`;
  }).join('');
  const vs = d.shared.filter(x => !x.same), together = d.shared.filter(x => x.same);
  const aBeat = vs.filter(x => x.ea.win).length;
  const togetherW = together.filter(x => x.ea.win).length;
  const games = d.shared.slice(0, 12).map(x => `<li><a href="#/partida/${encodeURIComponent(x.r.id)}">
      ${champImg(x.ea.champion, 'champ sm', 28)} <b>${esc(champName(x.ea.champion))}</b> ${x.same ? 'con' : 'contra'} ${champImg(x.eb.champion, 'champ sm', 28)} <b>${esc(champName(x.eb.champion))}</b>
      <small>${esc(fmtShort.format(x.r.end + (DEMO ? store.demoShift : 0)))} · ${x.same ? (x.ea.win ? 'ganan juntos' : 'pierden juntos') : `gana ${esc(nameOf(stats, x.ea.win ? st.a : st.b))}`}</small></a></li>`).join('');
  const lead = d.aWins === d.bWins ? 'Empate técnico' : `Gana ${esc(nameOf(stats, d.aWins > d.bWins ? st.a : st.b))}`;
  return `<div class="duel">
      <div class="duel-head">
        <div class="duel-side" style="--c:${ca}">${pa ? avatar(pa, 'lg') : ''}${sel('duel-a', st.a)}</div>
        <div class="duel-score"><b>${d.aWins}</b><span>–</span><b>${d.bWins}</b><small>${lead} en estadísticas</small></div>
        <div class="duel-side r" style="--c:${cb}">${sel('duel-b', st.b)}${pb ? avatar(pb, 'lg') : ''}</div>
      </div>
      <div class="duel-rows">${rows}</div>
      <div class="duel-shared">
        <h3 class="cmp-sub">Cuando coinciden</h3>
        ${d.shared.length ? `<p>${vs.length ? `En contra: <b>${aBeat}–${vs.length - aBeat}</b> para ${who(stats, aBeat >= vs.length - aBeat ? st.a : st.b)}` : 'Nunca se han enfrentado'}${together.length ? ` · Juntos: <b>${togetherW}V ${together.length - togetherW}D</b>` : ''}</p>
          <ul class="duel-games">${games}</ul>${d.shared.length > 12 ? `<p class="hint">Y ${d.shared.length - 12} más en el historial.</p>` : ''}`
        : '<p class="hint">Aún no han coincidido en ninguna partida.</p>'}
      </div>
    </div>`;
}

/* ---------- roles and champions: every one, not a top N ---------- */
const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
function rolesTableHtml(stats) {
  const keys = keysOf(stats);
  const cell = (k, role) => {
    const r = stats.players[k]?.roles?.[role];
    if (!r?.games) return '<td class="r muted">—</td>';
    const href = `${historyHref({ jugador: k, rol: role })}`;
    return `<td class="r"><a class="cmp-cell role-cell" href="${esc(href)}" style="--w:${Math.round((r.wr || 0) * 100)}%">
      <b>${r.games}</b> <small>${pct(r.wr)} · ${dec(r.kda, 1)} KDA${r.score != null ? ` · ${dec(r.score)}` : ''}</small></a></td>`;
  };
  return `<div class="table-scroll"><table class="board cmp-table cmp-roles"><thead><tr><th scope="col">Jugador</th>${ROLES.map(r => `<th class="r" scope="col">${esc(POS_ES[r])}</th>`).join('')}</tr></thead>
    <tbody>${keys.map(k => `<tr><th scope="row">${who(stats, k)}</th>${ROLES.map(r => cell(k, r)).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="hint">Partidas en cada rol, winrate, KDA y nota media. Toca una casilla para ver esas partidas.</p>`;
}

function champsHtml(stats) {
  const keys = keysOf(stats);
  return `<div class="cmp-champs">${keys.map(k => {
    const list = Object.entries(stats.players[k]?.champions || {}).map(([c, g]) => ({ c, ...g })).sort((a, b) => b.games - a.games || b.wr - a.wr);
    const p = viewOf(k);
    return `<article class="cmp-card" style="--c:${p?.color || 'var(--muted)'}"><h3>${who(stats, k)} <small class="muted">${list.length} campeones</small></h3>
      <ul class="champ-list">${list.map(x => `<li><a href="${esc(historyHref({ jugador: k, campeon: x.c }))}">${champImg(x.c, 'champ sm', 28)}<span>${esc(champName(x.c))}</span>
        <small>${x.games} · ${pct(x.wr)} · ${dec(x.kda, 1)}</small></a></li>`).join('')}</ul></article>`;
  }).join('')}</div><p class="hint">Todos los campeones de cada uno: partidas, winrate y KDA. Toca uno para ver sus partidas con él.</p>`;
}

/* ---------- when they play: games per hour (Spain) ---------- */
const fmtHourOnly = new Intl.DateTimeFormat('es-ES', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ });
export function hoursOf(rows, keys, shift = 0) {
  const out = new Map(keys.map(k => [k, Array.from({ length: 24 }, () => ({ n: 0, w: 0 }))]));
  for (const r of rows || []) {
    if (r.remake) continue;
    const h = Number(fmtHourOnly.format(r.start + shift)) % 24;
    for (const e of r.players || []) {
      const row = out.get(e.key);
      if (!row) continue;
      row[h].n++;
      if (e.win) row[h].w++;
    }
  }
  return out;
}
function hoursHtml(stats) {
  const keys = keysOf(stats);
  const data = hoursOf(stats.rows, keys, DEMO ? store.demoShift : 0);
  const max = Math.max(1, ...[...data.values()].flatMap(r => r.map(x => x.n)));
  const night = h => h < 7;
  const note = keys.map(k => {
    const r = data.get(k);
    const n = r.reduce((s, x) => s + x.n, 0);
    if (!n) return null;
    const owl = r.reduce((s, x, h) => s + (night(h) ? x.n : 0), 0) / n;
    return { k, owl };
  }).filter(Boolean).sort((a, b) => b.owl - a.owl)[0];
  return `<div class="table-scroll"><table class="heat"><thead><tr><th scope="col"><span class="sr-only">Jugador</span></th>${Array.from({ length: 24 }, (_, h) => `<th scope="col">${h % 3 === 0 ? h : ''}</th>`).join('')}</tr></thead>
    <tbody>${keys.map(k => {
      const p = viewOf(k);
      return `<tr><th scope="row">${who(stats, k)}</th>${data.get(k).map((x, h) => `<td title="${esc(`${nameOf(stats, k)}, ${h}:00-${h + 1}:00: ${x.n} ${x.n === 1 ? 'partida' : 'partidas'}${x.n ? `, ${x.w}V ${x.n - x.w}D` : ''}`)}"
        style="--a:${x.n ? 0.15 + 0.85 * (x.n / max) : 0};--c:${p?.color || 'var(--accent)'}">${x.n || ''}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>
    <p class="hint">Partidas empezadas en cada hora (hora de España); más color, más partidas.${note && note.owl > 0 ? ` 🦉 El más trasnochador: <b>${esc(nameOf(stats, note.k))}</b>, el ${pct(note.owl)} de sus partidas entre las 0 y las 7.` : ''}</p>`;
}

/* ---------- streaks (state.json: every game of the challenge) ---------- */
function streaksHtml() {
  const v = store.view;
  if (!v) return '';
  const rows = v.order.filter(p => p.games.length).map(p => {
    const c = p.streak.current;
    return `<tr><th scope="row">${playerLink(p)}</th>
      <td class="r"><span class="chip win">${p.streak.bestW}V</span></td>
      <td class="r"><span class="chip loss">${p.streak.bestL}D</span></td>
      <td class="r">${c ? `<span class="chip ${c.win ? 'win' : 'loss'}">${c.n}${c.win ? 'V' : 'D'}</span>` : '—'}</td>
      <td class="r">${p.games.length}</td></tr>`;
  }).join('');
  return `<div class="table-scroll"><table class="board cmp-table"><thead><tr><th scope="col">Jugador</th><th class="r" scope="col">Mejor racha</th><th class="r" scope="col">Peor racha</th><th class="r" scope="col">Ahora</th><th class="r" scope="col">Partidas</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/* ---------- page ---------- */
const st = { stats: null, error: null, chart: null, drawn: null, stat: 'dpm', win: '5', range: 'todo', a: null, b: null };
// Date range of the chart (Spanish days): [id, label, days back from today or null for all].
const RANGES = [['todo', 'Todo el reto', null], ['hoy', 'Hoy', 0], ['ayer', 'Ayer', 1], ['3d', '3 días', 2], ['7d', '7 días', 6]];
function inRange(row, shift) {
  const r = RANGES.find(x => x[0] === st.range);
  if (!r || r[2] == null) return true;
  const today = madridDay(Date.now());
  const day = madridDay(row.end + shift);
  const from = madridDay(Date.parse(`${today}T12:00:00Z`) - r[2] * 864e5);
  return st.range === 'ayer' ? day === from : day >= from && day <= today;
}
const winOf = () => WINDOWS.find(w => w.id === st.win) || WINDOWS[1];
const mounted = root => root.dataset.route === ROUTE;

function viewOf(key) {
  return store.view?.players.find(p => String(p.key || '').toLowerCase() === key) || null;
}

function labelsHtml(stats) {
  const got = assignLabels(stats.players);
  if (!got.length) return `<p class="empty">Las etiquetas salen cuando al menos dos tengan ${MIN_GAMES} partidas guardadas.</p>`;
  const byKey = new Map();
  for (const g of got) { if (!byKey.has(g.key)) byKey.set(g.key, []); byKey.get(g.key).push(g); }
  const order = (store.view?.order || []).map(p => String(p.key || '').toLowerCase()).filter(k => byKey.has(k));
  for (const k of byKey.keys()) if (!order.includes(k)) order.push(k);
  return `<div class="cmp-labels">${order.map(k => {
    const p = viewOf(k);
    const name = p ? playerLink(p) : esc(stats.players[k]?.name || k);
    return `<article class="cmp-card" style="--c:${p?.color || 'var(--muted)'}">
        <h3>${name}</h3>
        <ul>${byKey.get(k).map(g => `<li><span class="cmp-emoji" aria-hidden="true">${g.label.emoji}</span>
          <span><b>${esc(g.label.name)}</b><small>${esc(g.label.why(g.value))}</small></span></li>`).join('')}</ul>
      </article>`;
  }).join('')}</div>`;
}

function tableHtml(stats) {
  const keys = (store.view?.order || []).map(p => String(p.key || '').toLowerCase()).filter(k => stats.players?.[k]);
  for (const k of Object.keys(stats.players || {})) if (!keys.includes(k)) keys.push(k);
  if (!keys.length) return '<p class="empty">Aún no hay partidas guardadas.</p>';
  const head = keys.map(k => {
    const p = viewOf(k);
    return `<th class="r" scope="col" style="--c:${p?.color || 'var(--muted)'}"><span class="cmp-th">${p ? playerLink(p) : esc(stats.players[k].name)}</span></th>`;
  }).join('');
  const body = ROWS.map(row => {
    const vals = keys.map(k => valueOf(row, stats.players[k].global));
    const known = vals.filter(v => v != null);
    const enough = keys.map(k => (stats.players[k].global?.games || 0) >= MIN_GAMES);
    const ranked = vals.map((v, i) => (v != null && enough[i] ? v : null)).filter(v => v != null);
    const best = row.better && ranked.length > 1 ? (row.better > 0 ? Math.max(...ranked) : Math.min(...ranked)) : null;
    const worst = row.better && ranked.length > 1 ? (row.better > 0 ? Math.min(...ranked) : Math.max(...ranked)) : null;
    const cells = vals.map((v, i) => {
      const cls = best === worst || !enough[i] || v == null ? '' : v === best ? ' best' : v === worst ? ' worst' : '';
      return `<td class="r num${cls}">${v == null ? '—' : `<a class="cmp-cell" href="${esc(cellHref(row, keys[i]))}" title="Ver sus partidas${ROW_SORT[row.k] ? ` ordenadas por ${esc(row.l.toLowerCase())}` : ''}">${esc(row.f(v))}</a>`}</td>`;
    }).join('');
    const chartable = SERIES.some(s => s.id === row.k);
    const label = chartable ? `<button type="button" class="linkish" data-stat="${row.k}">${esc(row.l)}</button>` : esc(row.l);
    return known.length ? `<tr><th scope="row">${label}</th>${cells}</tr>` : '';
  }).join('');
  return `<div class="table-scroll"><table class="board cmp-table">
      <thead><tr><th scope="col"><span class="sr-only">Estadística</span></th>${head}</tr></thead>
      <tbody>${body}</tbody></table></div>
    <p class="hint">Media por partida de todo el reto. En verde el mejor y en rojo el peor de cada fila (solo cuentan quienes tienen ${MIN_GAMES} partidas o más). Toca el nombre de una estadística subrayada para verla partida a partida abajo, o una cifra para abrir las partidas de ese jugador ordenadas por ella.</p>`;
}

function chartShell() {
  return `<div class="segs cmp-picks" role="group" aria-label="Estadística de la gráfica">${SERIES.map(s =>
    `<button type="button" class="seg${s.id === st.stat ? ' on' : ''}" data-stat="${s.id}" aria-pressed="${s.id === st.stat}">${esc(s.l)}</button>`).join('')}</div>
    <div class="segs cmp-ranges" role="group" aria-label="Fechas">${RANGES.map(([id, l]) =>
    `<button type="button" class="seg${id === st.range ? ' on' : ''}" data-range="${id}" aria-pressed="${id === st.range}">${esc(l)}</button>`).join('')}</div>
    <div class="segs cmp-wins" role="group" aria-label="Cómo se suaviza">${WINDOWS.map(w =>
    `<button type="button" class="seg${w.id === st.win ? ' on' : ''}" data-win="${w.id}" aria-pressed="${w.id === st.win}">${esc(w.l)}</button>`).join('')}</div>
    <div class="ch-legend legend" id="cmp-legend"></div>
    <div id="cmp-chart" class="chart"></div>
    <p class="hint note" id="cmp-note">${esc(winOf().hint)}, con todas sus partidas del reto; en el eje, su partida número N.</p>`;
}

function renderChart(root) {
  const box = root.querySelector('#cmp-chart');
  if (!box || !st.stats) return;
  if (st.chart) { st.chart.destroy(); st.chart = null; }
  const stat = SERIES.find(s => s.id === st.stat) || SERIES[0];
  const keys = Object.keys(st.stats.players || {});
  const shift0 = DEMO ? store.demoShift : 0;
  const data = seriesOf((st.stats.rows || []).filter(r => inRange(r, shift0)), keys, stat, winOf().n);
  const note = root.querySelector('#cmp-note');
  const rl = RANGES.find(x => x[0] === st.range);
  const scope = rl && rl[2] != null ? `con sus partidas de ${rl[1].toLowerCase() === 'hoy' || rl[1] === 'Ayer' ? rl[1].toLowerCase() : `los últimos ${rl[1]}`}` : 'con todas sus partidas del reto';
  if (note) note.textContent = `${winOf().hint}, ${scope}; en el eje, su partida número N.`;
  if (![...data.values()].some(d => d.points.length)) { box.innerHTML = '<p class="empty">Nadie jugó en esas fechas.</p>'; root.querySelector('#cmp-legend').innerHTML = ''; return; }
  const shift = DEMO ? store.demoShift : 0;
  const series = keys.filter(k => data.get(k).points.length).map(k => {
    const p = viewOf(k);
    return { id: k, name: p?.name || st.stats.players[k].name, color: p?.color || 'var(--muted)', points: data.get(k).points };
  });
  root.querySelector('#cmp-legend').innerHTML = series.map(s => `<span class="legend-item" style="--c:${s.color}"><i></i>${esc(s.name)}</span>`).join('');
  const most = Math.max(0, ...series.map(s => s.points.length));
  st.chart = lineChart(box, {
    series,
    x: { fmt: v => `${v}.ª`, step: most > 40 ? 10 : most > 12 ? 5 : 1 },
    y: { fmt: v => stat.f(v), zero: stat.id !== 'score' },
    height: { wide: 320, narrow: 260 },
    label: `${stat.l} de los seis partida a partida (${winOf().l.toLowerCase()})`,
    tip: (x, rows) => `<div class="tip-date">${x}.ª partida de cada uno</div>` + rows.map(rw => {
      const g = data.get(rw.s.id)?.games[x - 1];
      const extra = g ? ` · ${esc(champName(g.p.champion))} ${esc(fmtShort.format(g.r.end + shift))}` : '';
      return `<div class="tip-row"><span class="dot" style="--c:${rw.s.color}"></span><span>${esc(rw.s.name)}${extra}</span><span>${esc(stat.f(rw.y))}</span></div>`;
    }).join(''),
  });
}

function render(root, full = true) {
  if (!store.view && !store.error) { root.innerHTML = `<section class="block">${loadingHtml('Cargando…', 4)}</section>`; return; }
  if (!st.stats) {
    const msg = st.error ? (st.error.code === NO_MATCH_DATA ? esc(st.error.message) : `No se pudo leer stats.json (${esc(st.error.message)}).`) : null;
    root.innerHTML = `<section class="block"><div class="block-head"><h2>Comparar</h2></div>${msg ? `<p class="empty">${msg}</p>` : loadingHtml('Cargando estadísticas…', 4)}</section>`;
    return;
  }
  // Champion names arrive from Data Dragon after the first paint: repaint once they do.
  const names = champName('MonkeyKing');
  if (!full && st.drawn === st.stats && st.names === names && root.querySelector('#cmp-chart')) return;
  st.drawn = st.stats;
  st.names = names;
  const nav = [['cmp-h', 'Etiquetas'], ['cmp-d-h', 'Cara a cara'], ['cmp-t-h', 'Medias'], ['cmp-c-h', 'Partida a partida'], ['cmp-r-h', 'Roles'], ['cmp-ch-h', 'Campeones'], ['cmp-hr-h', 'Horarios'], ['cmp-s-h', 'Rachas']];
  root.innerHTML = `<nav class="cmp-nav" aria-label="Secciones de Comparar">${nav.map(([id, l]) => `<a href="#/comparar" data-jump="${id}">${esc(l)}</a>`).join('')}</nav>
    <section class="block" aria-labelledby="cmp-h">
      <div class="block-head"><h2 id="cmp-h">Comparar</h2>
        <p class="hint">Los seis frente a frente con todas sus partidas del reto. Para ir sacando el perfil psicológico de cada uno.</p></div>
      <h3 class="cmp-sub">Etiquetas</h3>
      ${labelsHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-d-h">
      <div class="block-head"><h2 id="cmp-d-h">Cara a cara</h2><p class="hint">Elige a dos: todas las estadísticas una contra otra y las partidas en las que coincidieron.</p></div>
      <div id="cmp-duel">${duelHtml(st.stats)}</div>
    </section>
    <section class="block" aria-labelledby="cmp-t-h">
      <div class="block-head"><h2 id="cmp-t-h">Medias por partida</h2></div>
      ${tableHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-c-h">
      <div class="block-head"><h2 id="cmp-c-h">Partida a partida</h2></div>
      ${chartShell()}
    </section>
    <section class="block" aria-labelledby="cmp-r-h">
      <div class="block-head"><h2 id="cmp-r-h">Por rol</h2></div>
      ${rolesTableHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-ch-h">
      <div class="block-head"><h2 id="cmp-ch-h">Campeones</h2></div>
      ${champsHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-hr-h">
      <div class="block-head"><h2 id="cmp-hr-h">A qué hora juega cada uno</h2></div>
      ${hoursHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-s-h">
      <div class="block-head"><h2 id="cmp-s-h">Rachas</h2><p class="hint">Victorias y derrotas seguidas en el reto.</p></div>
      ${streaksHtml()}
    </section>`;
  root.querySelectorAll('.duel-sel').forEach(el => el.addEventListener('change', onDuel));
  renderChart(root);
}

const writeQuery = () => history.replaceState(history.state, '', `#/comparar?stat=${st.stat}${st.win !== '5' ? `&media=${st.win}` : ''}${st.range !== 'todo' ? `&fechas=${st.range}` : ''}${st.a ? `&a=${encodeURIComponent(st.a)}&b=${encodeURIComponent(st.b)}` : ''}`);

function onDuel(e) {
  if (!lastRoot) return;
  if (e.target.id === 'duel-a') st.a = e.target.value; else st.b = e.target.value;
  if (st.a === st.b) st.b = keysOf(st.stats).find(k => k !== st.a);
  writeQuery();
  const box = lastRoot.querySelector('#cmp-duel');
  box.innerHTML = duelHtml(st.stats);
  box.querySelectorAll('.duel-sel').forEach(el => el.addEventListener('change', onDuel));
  box.querySelector(`#${e.target.id}`)?.focus();
}

function pick(root, id, scroll) {
  if (!SERIES.some(s => s.id === id)) return;
  st.stat = id;
  writeQuery();
  root.querySelectorAll('.cmp-picks .seg').forEach(b => { const on = b.dataset.stat === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  renderChart(root);
  if (scroll) root.querySelector('#cmp-c-h')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let lastRoot = null;
function onClick(e) {
  const jump = e.target.closest('[data-jump]');
  if (jump && lastRoot) {
    e.preventDefault();
    lastRoot.querySelector(`#${jump.dataset.jump}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const rg = e.target.closest('[data-range]');
  if (rg && lastRoot) {
    st.range = rg.dataset.range;
    writeQuery();
    lastRoot.querySelectorAll('.cmp-ranges .seg').forEach(b => { const on = b.dataset.range === st.range; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    renderChart(lastRoot);
    return;
  }
  const w = e.target.closest('[data-win]');
  if (w && lastRoot) {
    st.win = w.dataset.win;
    writeQuery();
    lastRoot.querySelectorAll('.cmp-wins .seg').forEach(b => { const on = b.dataset.win === st.win; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    renderChart(lastRoot);
    return;
  }
  const b = e.target.closest('[data-stat]');
  if (b && lastRoot) pick(lastRoot, b.dataset.stat, !b.classList.contains('seg'));
}

export const comparePage = {
  title: 'Comparar',
  mount(root, params) {
    lastRoot = root;
    const want = params.query?.get('stat');
    if (want && SERIES.some(s => s.id === want)) st.stat = want;
    const media = params.query?.get('media');
    if (media && WINDOWS.some(w => w.id === media)) st.win = media;
    const qa = params.query?.get('a'), qb = params.query?.get('b');
    if (qa) st.a = qa.toLowerCase();
    if (qb) st.b = qb.toLowerCase();
    const fechas = params.query?.get('fechas');
    if (fechas && RANGES.some(r => r[0] === fechas)) st.range = fechas;
    st.drawn = null;
    root.addEventListener('click', onClick);
    render(root);
    loadStats().then(s => { st.stats = s; st.error = null; }).catch(e => { st.error = e; })
      .finally(() => { if (lastRoot === root && mounted(root)) render(root); });
  },
  update(root) {
    loadStats().then(s => {
      if (s !== st.stats) { st.stats = s; st.error = null; }
      if (mounted(root)) render(root, false);
    }).catch(() => {});
  },
  unmount() {
    if (st.chart) { st.chart.destroy(); st.chart = null; }
    lastRoot?.removeEventListener('click', onClick);
    lastRoot = null;
  },
};
