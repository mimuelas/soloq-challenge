// Match history (#/partidas): who is playing now, games per day, and every game of the challenge
// from stats.json `rows` (one row per match, newest first), without downloading each match.
// Filters by player, champion, role and result combine and live in the hash query
// (#/partidas?jugador=…&campeon=…&rol=…&resultado=…), so a filtered list can be shared and reloaded.
import {
  esc, store, DEMO, POS_ES, ago, champName, champImg, matchData, matchHref, playerHref, playerLink, champLink, roleLink,
  playerByKey, refreshMs, stateReady, matchFilesReady, noMatchDataError, NO_MATCH_DATA, replaceHash, loadingHtml,
} from './shared.js';
import { TZ, madridDay, gamesPerDay } from './stats.js';
import { liveStrip } from './live.js';

const PAGE = 25;
const dec = x => x.toFixed(1).replace('.', ',');
const RESULTS = { victoria: 'Victorias', derrota: 'Derrotas', remake: 'Remakes' };
const fmtDay = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
const fmtHour = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const fmtDayEs = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: TZ });
const dayLabel = ms => fmtDayEs.format(ms);

let shown = PAGE;
let filters = {};
let lastKey = '';
let liveHtml = '';
let daysSig = '';
// «Ver más» opened in this history entry (kept with the router's own state).
const saveShown = () => history.replaceState({ ...(history.state || {}), shown }, '');

/* ---------- data ---------- */
// stats.json is rebuilt on every collector pass; it is fetched again at most every refreshMs().
const statsCache = { at: 0, promise: null };
export function loadStats() {
  if (!statsCache.promise || Date.now() - statsCache.at > refreshMs()) {
    statsCache.at = Date.now();
    const prev = statsCache.promise;
    statsCache.promise = stateReady()
      .then(() => {
        if (!matchFilesReady()) throw noMatchDataError();
        return fetch(`data/${matchData('stats')}.json?t=${Date.now()}`, { cache: 'no-store' });
      })
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
      .catch(e => { statsCache.promise = prev; statsCache.at = 0; if (prev) return prev; throw e; });
  }
  return statsCache.promise;
}

const resultOf = e => (e.remake ? 'remake' : e.win ? 'victoria' : 'derrota');

// Pure: one entry per challenge player in a row, with the row's remake flag; demo dates shifted.
export function entriesOf(rows, shift = 0) {
  return rows.map(r => ({
    ...r,
    start: r.start + shift,
    end: r.end + shift,
    entries: (r.players || []).map(e => ({ ...e, remake: r.remake })),
  }));
}

// Pure: does one entry pass the filters ({ jugador, campeon, rol, resultado })?
export function entryMatches(e, f) {
  if (f.jugador && String(e.key).toLowerCase() !== f.jugador) return false;
  if (f.campeon && e.champion !== f.campeon) return false;
  if (f.rol != null && f.rol !== '' && (e.role || 'NONE') !== f.rol) return false;
  if (f.resultado && resultOf(e) !== f.resultado) return false;
  return true;
}

function readFilters(query) {
  const f = {};
  const get = k => (query?.get(k) || '').trim();
  if (get('jugador')) f.jugador = get('jugador').toLowerCase();
  if (get('campeon')) f.campeon = get('campeon');
  if (get('rol')) f.rol = get('rol').toUpperCase();
  if (RESULTS[get('resultado')]) f.resultado = get('resultado');
  return f;
}

function writeFilters() {
  const q = new URLSearchParams();
  for (const k of ['jugador', 'campeon', 'rol', 'resultado']) if (filters[k]) q.set(k, filters[k]);
  const qs = q.toString();
  replaceHash(`#/partidas${qs ? `?${qs}` : ''}`);
  saveShown();
}

/* ---------- jugando ahora ---------- */
function renderLive(root) {
  const box = root.querySelector('#ml-live');
  if (!box || !store.view) return;
  const html = liveStrip(store.view);
  if (html === liveHtml && box.innerHTML) return; // keep focus on a link through the minute repaint
  liveHtml = html;
  box.innerHTML = html;
}

/* ---------- partidas por día ---------- */
function renderDays(root) {
  const v = store.view;
  const block = root.querySelector('#days-block');
  if (!block || !v) return;
  const box = root.querySelector('#days'), legend = root.querySelector('#days-legend');
  const days = gamesPerDay(v);
  if (!days.length || !days.some(d => d.total)) { block.hidden = true; return; }
  const todayKey = madridDay(Date.now());
  const sig = `${todayKey}|${days.map(d => d.per.map(c => c.games).join(',')).join(';')}|${box.clientWidth < 560}`;
  if (sig === daysSig && box.innerHTML) return;
  daysSig = sig;
  block.hidden = false;
  legend.innerHTML = v.order.map(p => `<a class="legend-item" href="${playerHref(p)}" style="--c:${p.color}"><i></i>${esc(p.name)}</a>`).join('');
  const max = Math.max(...days.map(d => d.total));
  const narrow = (box.clientWidth || 800) < 560;
  const every = Math.max(1, Math.ceil(days.length / (narrow ? 5 : 10)));
  const cols = days.map((d, i) => {
    const segs = d.per.filter(c => c.games).map(c =>
      `<span style="height:${(c.games / max) * 100}%;--c:${c.p.color}"></span>`).join('');
    const who = d.per.filter(c => c.games).map(c => `${c.p.name} ${c.games}`).join(', ');
    const label = `${dayLabel(d.at)}: ${d.total} ${d.total === 1 ? 'partida' : 'partidas'}${who ? ` (${who})` : ''}`;
    return `<div class="day${d.day === todayKey ? ' is-today' : ''}" data-i="${i}" tabindex="0" aria-label="${esc(label)}"><div class="day-stack">${segs}</div>
      <span class="day-x">${i % every === 0 || d.day === todayKey ? esc(d.day === todayKey ? 'Hoy' : dayLabel(d.at)) : ''}</span></div>`;
  }).join('');
  box.innerHTML = `<div class="days-plot" style="--n:${days.length}"><span class="days-max">${max}</span>${cols}</div><div class="tip" hidden></div>`;

  const tip = box.querySelector('.tip'), plot = box.querySelector('.days-plot');
  const show = el => {
    const d = days[Number(el.dataset.i)];
    tip.innerHTML = `<div class="tip-date">${esc(dayLabel(d.at))} · ${d.total} ${d.total === 1 ? 'partida' : 'partidas'} · ${d.wins}V ${d.total - d.wins}D</div>` +
      (d.per.filter(c => c.games).map(c => `<div class="tip-row"><span class="dot" style="--c:${c.p.color}"></span><span>${esc(c.p.name)}</span><span>${c.games} (${c.wins}V)</span></div>`).join('') || '<div class="muted">Nadie jugó</div>');
    tip.hidden = false;
    const r = box.getBoundingClientRect(), e = el.getBoundingClientRect(), tw = tip.offsetWidth;
    const x = e.left - r.left + e.width / 2;
    tip.style.left = `${Math.max(0, Math.min(r.width - tw, x - tw / 2))}px`;
  };
  const hide = () => { tip.hidden = true; };
  plot.addEventListener('pointerover', e => { const el = e.target.closest('.day'); if (el) show(el); });
  plot.addEventListener('pointerleave', hide);
  plot.addEventListener('focusin', e => { const el = e.target.closest('.day'); if (el) show(el); });
  plot.addEventListener('focusout', hide);
}

/* ---------- historial ---------- */
function filterBar(rows) {
  const all = rows.flatMap(r => r.entries);
  const players = (store.view?.order || []).filter(p => all.some(e => e.key === String(p.key).toLowerCase()));
  const pool = filters.jugador ? all.filter(e => e.key === filters.jugador) : all;
  const champs = new Map();
  for (const e of pool) champs.set(e.champion, (champs.get(e.champion) || 0) + 1);
  if (filters.campeon && !champs.has(filters.campeon)) champs.set(filters.campeon, 0);
  const champOpts = [...champs.entries()].sort((a, b) => champName(a[0]).localeCompare(champName(b[0]), 'es'))
    .map(([c, n]) => `<option value="${esc(c)}"${c === filters.campeon ? ' selected' : ''}>${esc(champName(c))} (${n})</option>`).join('');
  const roleOpts = Object.entries(POS_ES).map(([k, label]) => `<option value="${k}"${filters.rol === k ? ' selected' : ''}>${esc(label)}</option>`).join('')
    + (all.some(e => !e.role) ? `<option value="NONE"${filters.rol === 'NONE' ? ' selected' : ''}>Sin rol</option>` : '');
  const sel = (id, label, all, opts) => `<label class="fl"><span>${label}</span><select id="${id}"><option value="">${all}</option>${opts}</select></label>`;
  const active = Object.keys(filters).length;
  return `<div class="filters" role="search" aria-label="Filtrar partidas">
    ${sel('f-jugador', 'Jugador', 'Todos', players.map(p => `<option value="${esc(String(p.key).toLowerCase())}"${filters.jugador === String(p.key).toLowerCase() ? ' selected' : ''}>${esc(p.name)}</option>`).join(''))}
    ${sel('f-campeon', 'Campeón', 'Todos', champOpts)}
    ${sel('f-rol', 'Rol', 'Todos', roleOpts)}
    ${sel('f-resultado', 'Resultado', 'Todos', Object.entries(RESULTS).map(([k, l]) => `<option value="${k}"${filters.resultado === k ? ' selected' : ''}>${l}</option>`).join(''))}
    ${active ? '<button type="button" class="link" id="f-clear">Quitar filtros</button>' : ''}
  </div>`;
}

function entryHtml(row, e, dim) {
  const p = playerByKey(e.key);
  const res = resultOf(e);
  const resTxt = { victoria: 'Victoria', derrota: 'Derrota', remake: 'Remake' }[res];
  const cls = { victoria: 'win', derrota: 'loss', remake: 'remake' }[res];
  const mates = row.entries.filter(x => x !== e).map(x => {
    const q = playerByKey(x.key);
    const txt = `${x.team === e.team ? 'con' : 'contra'} ${esc(q ? q.name : x.key)}`;
    return q ? `<a class="tag" href="${playerHref(q)}">${txt}</a>` : `<span class="tag">${txt}</span>`;
  }).join('');
  const kda = (e.k + e.a) / Math.max(1, e.d);
  const mins = row.duration / 60;
  const tag = e.tag ? `<span class="badge ${e.tag === 'MVP' ? 'mvp' : 'ace'}">${esc(e.tag)}</span>` : '';
  const score = e.score != null ? `<a class="score score-link" href="#/nota" title="Nota de la partida (0-10): cómo se calcula">${dec(e.score)}</a>` : '<span class="score muted">—</span>';
  return `<div class="ment ${cls}${dim ? ' dim' : ''}">
    <span class="game-stripe"></span>
    ${champImg(e.champion, 'champ')}
    <div class="game-main">
      <span class="game-line">${p ? playerLink(p, null, 'strong') : `<b>${esc(e.key)}</b>`} · ${champLink(e.champion, e.key)}${mates}</span>
      <span class="game-sub"><span class="res">${resTxt}</span> · ${roleLink(e.role, e.key)}</span>
    </div>
    <div class="game-stat">${e.k}/${e.d}/${e.a}<small>${dec(kda)} KDA</small></div>
    <div class="game-stat hide-sm">${e.cs} CS<small>${mins ? dec(e.cs / mins) : '0'}/min</small></div>
    <div class="ment-score">${score}${tag}</div>
  </div>`;
}

function rowHtml(row, active) {
  const ents = row.entries.map(e => entryHtml(row, e, active && !entryMatches(e, filters))).join('');
  const mins = Math.floor(row.duration / 60), secs = String(row.duration % 60).padStart(2, '0');
  return `<li class="mrow linked">
    <a class="cover" href="${esc(matchHref(row.id))}" aria-label="Ver partida del ${esc(`${fmtDay.format(row.end)}, ${fmtHour.format(row.end)}`)}"></a>
    <div class="mrow-when"><b>${esc(fmtDay.format(row.end))}</b><span>${esc(fmtHour.format(row.end))}</span><span class="muted">${mins}:${secs}</span><span class="muted mrow-ago">${esc(ago(row.end))}</span></div>
    <div class="mrow-ents">${ents}</div>
  </li>`;
}

function render(root, data) {
  const sec = root.querySelector('#ml-list');
  if (!sec) return;
  const rows = entriesOf(data.rows || [], DEMO ? store.demoShift : 0).sort((a, b) => b.end - a.end);
  if (filters.campeon) {
    // a hand-typed link may use any capitalisation (campeon=leesin)
    const want = filters.campeon.toLowerCase();
    const hit = rows.flatMap(r => r.entries).find(e => String(e.champion).toLowerCase() === want);
    if (hit) filters.campeon = hit.champion;
  }
  const active = Object.keys(filters).length > 0;
  const list = active ? rows.filter(r => r.entries.some(e => entryMatches(e, filters))) : rows;
  const hits = rows.flatMap(r => r.entries).filter(e => !active || entryMatches(e, filters));
  const wins = hits.filter(e => !e.remake && e.win).length;
  const losses = hits.filter(e => !e.remake && !e.win).length;
  const summary = `${list.length} ${list.length === 1 ? 'partida' : 'partidas'}${hits.length ? ` · ${wins}V ${losses}D${wins + losses ? ` (${Math.round(wins / (wins + losses) * 100)}%)` : ''}` : ''}`;
  const body = !rows.length ? '<p class="empty">Aún no hay partidas del reto guardadas.</p>'
    : !list.length ? '<p class="empty">Ninguna partida cumple estos filtros. <button type="button" class="link" id="f-clear2">Quitar filtros</button></p>'
      : `<ol class="mlist">${list.slice(0, shown).map(r => rowHtml(r, active)).join('')}</ol>
        ${list.length > shown ? `<p class="more"><button type="button" class="btn-link" id="m-more">Ver más partidas (${list.length - shown} más)</button></p>` : ''}`;
  sec.innerHTML = `<div class="block-head"><h2 id="ml-h">Partidas</h2><p class="hint" id="ml-sum" aria-live="polite">${summary}</p></div>
    ${filterBar(rows)}
    ${body}`;
  wire(root, data);
  if (!performance.getEntriesByName('partidas-rendered').length) performance.mark('partidas-rendered');
}

function wire(root, data) {
  const set = (k, v) => {
    if (v) filters[k] = v; else delete filters[k];
    if (k === 'jugador' && filters.campeon) {
      // keep the champion only if that player has played it
      const rows = entriesOf(data.rows || []);
      if (v && !rows.some(r => r.entries.some(e => e.key === v && e.champion === filters.campeon))) delete filters.campeon;
    }
    shown = PAGE;
    writeFilters();
    render(root, data);
    root.querySelector(`#f-${k}`)?.focus();
  };
  for (const k of ['jugador', 'campeon', 'rol', 'resultado']) {
    root.querySelector(`#f-${k}`)?.addEventListener('change', e => set(k, e.target.value));
  }
  const clear = () => { filters = {}; shown = PAGE; writeFilters(); render(root, data); };
  root.querySelector('#f-clear')?.addEventListener('click', clear);
  root.querySelector('#f-clear2')?.addEventListener('click', clear);
  root.querySelector('#m-more')?.addEventListener('click', () => {
    const first = shown;
    shown += PAGE;
    saveShown();
    render(root, data);
    root.querySelectorAll('.mlist > li')[first]?.querySelector('a')?.focus({ preventScroll: true });
  });
}

const SHELL = `<section class="block live-block" aria-label="Jugando ahora"><div id="ml-live"></div></section>
  <section class="block" id="ml-list" aria-labelledby="ml-h"><div class="block-head"><h2 id="ml-h">Partidas</h2></div>${loadingHtml('Cargando partidas…', 5)}</section>
  <section class="block" aria-labelledby="days-h" id="days-block" hidden>
    <div class="block-head"><h2 id="days-h">Partidas por día</h2><div id="days-legend" class="legend"></div></div>
    <div id="days" class="days"></div>
  </section>`;

function update(root) {
  if (!root.querySelector('#ml-list')) { root.innerHTML = SHELL; lastKey = ''; liveHtml = ''; daysSig = ''; }
  const sec = root.querySelector('#ml-list');
  if (!store.view) {
    if (store.error) sec.innerHTML = '<div class="block-head"><h2>Partidas</h2></div><p class="empty">No se pudieron cargar los datos.</p>';
    return;
  }
  renderLive(root);
  renderDays(root);
  loadStats().then(data => {
    // don't repaint if the user already left the page
    if (root.dataset.route !== 'partidas') return;
    // Repaint only when something visible changed (new games, champion names, player list), so the
    // minute-by-minute refresh doesn't close an open dropdown or drop keyboard focus.
    const key = `${data.rows?.length}|${data.rows?.[0]?.id}|${store.ddVersion}|${champName('LeeSin')}|${store.view.players.length}`;
    if (key === lastKey) return;
    const scrolled = window.scrollY;
    const again = lastKey !== '';
    lastKey = key;
    render(root, data);
    if (again) window.scrollTo(0, scrolled);
  }).catch(e => {
    if (root.dataset.route !== 'partidas') return;
    const text = e.code === NO_MATCH_DATA ? esc(e.message)
      : `No se pudo leer el historial (data/${esc(matchData('stats'))}.json: ${esc(e.message)}).`;
    sec.innerHTML = `<div class="block-head"><h2>Partidas</h2></div><p class="empty">${text}</p>`;
  });
}

export const matchesPage = {
  title: 'Partidas',
  mount(root, params) {
    filters = readFilters(params.query);
    // coming back to this list (browser «atrás», or a reload) keeps the «Ver más» already opened,
    // so the remembered scroll position still exists: it is saved in this history entry
    shown = Math.max(PAGE, Number(history.state?.shown) || PAGE);
    root.innerHTML = SHELL;
    lastKey = ''; liveHtml = ''; daysSig = '';
    update(root);
  },
  update,
};
