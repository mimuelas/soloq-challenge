// Compare page (#/comparar): the six side by side, from stats.json only (no Riot calls).
//   1. Labels: a funny title for whoever leads (or trails) a stat, with the number behind it.
//   2. Table: per-game averages of the key stats for each player, best and worst of each row marked.
//   3. Chart: one stat game by game for the six (average of the last 5 games), picked from a list.
// The stat to chart goes in the link (#/comparar?stat=dpm) so it can be shared.
import { esc, store, DEMO, loadingHtml, fmtInt, playerLink, MIN_GAMES, NO_MATCH_DATA } from './shared.js';
import { loadStats } from './matches.js';
import { lineChart } from './charts.js';
import { champName } from './ddragon.js';
import { madridDay } from './stats.js';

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
];

// Pure: labels for the given stats → [{ label, key, value }] (ties: more games, then the first in
// stats order). Only players with at least `min` games; a label needs at least two of them and a
// real gap between the first and the second. A label goes to the leader unless they already have
// MAX_PER_PLAYER, then to the next one; in a second pass, whoever still has none gets the first
// label they lead the rest of the field in after the leader (their best showing).
const MAX_PER_PLAYER = 3;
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

/* ---------- page ---------- */
const st = { stats: null, error: null, chart: null, drawn: null, stat: 'dpm', win: '5', range: 'todo' };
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
  if (!full && st.drawn === st.stats && root.querySelector('#cmp-chart')) return;
  st.drawn = st.stats;
  root.innerHTML = `<section class="block" aria-labelledby="cmp-h">
      <div class="block-head"><h2 id="cmp-h">Comparar</h2>
        <p class="hint">Los seis frente a frente con todas sus partidas del reto. Para ir sacando el perfil psicológico de cada uno.</p></div>
      <h3 class="cmp-sub">Etiquetas</h3>
      ${labelsHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-t-h">
      <div class="block-head"><h2 id="cmp-t-h">Medias por partida</h2></div>
      ${tableHtml(st.stats)}
    </section>
    <section class="block" aria-labelledby="cmp-c-h">
      <div class="block-head"><h2 id="cmp-c-h">Partida a partida</h2></div>
      ${chartShell()}
    </section>`;
  renderChart(root);
}

const writeQuery = () => history.replaceState(history.state, '', `#/comparar?stat=${st.stat}${st.win !== '5' ? `&media=${st.win}` : ''}${st.range !== 'todo' ? `&fechas=${st.range}` : ''}`);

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
