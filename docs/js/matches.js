// Match history (#/partidas): every game of the challenge from stats.json `rows` (one row per
// match, newest first), without downloading each match. Filters by player, champion, role and
// result combine and live in the hash query (#/partidas?jugador=…&campeon=…&rol=…&resultado=…),
// so a filtered list can be shared and reloaded.
import {
  esc, store, DEMO, POS_ES, ago, champName, champImg, matchData, matchHref,
  playerByKey, REFRESH_MS, stateReady, matchFilesReady, noMatchDataError, NO_MATCH_DATA,
} from './shared.js';
import { TZ } from './stats.js';

const PAGE = 25;
const dec = x => x.toFixed(1).replace('.', ',');
const RESULTS = { victoria: 'Victorias', derrota: 'Derrotas', remake: 'Remakes' };
const fmtDay = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
const fmtHour = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: TZ });

let shown = PAGE;
let filters = {};
let lastKey = '';

/* ---------- data ---------- */
// stats.json is rebuilt on every collector pass; it is fetched again at most every REFRESH_MS.
const statsCache = { at: 0, promise: null };
export function loadStats() {
  if (!statsCache.promise || Date.now() - statsCache.at > REFRESH_MS) {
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
  history.replaceState(null, '', `#/partidas${qs ? `?${qs}` : ''}`);
}

/* ---------- render ---------- */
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
    return `<span class="tag">${x.team === e.team ? 'con' : 'contra'} ${esc(q ? q.name : x.key)}</span>`;
  }).join('');
  const kda = (e.k + e.a) / Math.max(1, e.d);
  const mins = row.duration / 60;
  const tag = e.tag ? `<span class="badge ${e.tag === 'MVP' ? 'mvp' : 'ace'}">${esc(e.tag)}</span>` : '';
  const score = e.score != null ? `<span class="score">${dec(e.score)}</span>` : '<span class="score muted">—</span>';
  return `<div class="ment ${cls}${dim ? ' dim' : ''}">
    <span class="game-stripe"></span>
    ${champImg(e.champion, 'champ')}
    <div class="game-main">
      <span class="game-line"><b style="--c:${p ? p.color : 'var(--fg)'}">${esc(p ? p.name : e.key)}</b> · ${esc(champName(e.champion))}${mates}</span>
      <span class="game-sub"><span class="res">${resTxt}</span> · ${esc(POS_ES[e.role] || 'Sin rol')}</span>
    </div>
    <div class="game-stat">${e.k}/${e.d}/${e.a}<small>${dec(kda)} KDA</small></div>
    <div class="game-stat hide-sm">${e.cs} CS<small>${mins ? dec(e.cs / mins) : '0'}/min</small></div>
    <div class="ment-score" title="Nota de la partida (0-10)">${score}${tag}</div>
  </div>`;
}

function rowHtml(row, active) {
  const ents = row.entries.map(e => entryHtml(row, e, active && !entryMatches(e, filters))).join('');
  const mins = Math.floor(row.duration / 60), secs = String(row.duration % 60).padStart(2, '0');
  return `<li><a class="mrow" href="${esc(matchHref(row.id))}" aria-label="Ver partida del ${esc(`${fmtDay.format(row.end)}, ${fmtHour.format(row.end)}`)}">
    <div class="mrow-when"><b>${esc(fmtDay.format(row.end))}</b><span>${esc(fmtHour.format(row.end))}</span><span class="muted">${mins}:${secs}</span><span class="muted mrow-ago">${esc(ago(row.end))}</span></div>
    <div class="mrow-ents">${ents}</div>
  </a></li>`;
}

function render(root, data) {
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
        ${list.length > shown ? `<p class="more"><button type="button" class="link" id="m-more">Ver más partidas (${list.length - shown} más)</button></p>` : ''}`;
  root.innerHTML = `<section class="block" aria-labelledby="ml-h">
    <div class="block-head"><h2 id="ml-h">Partidas</h2><p class="hint" id="ml-sum" aria-live="polite">${summary}</p></div>
    ${filterBar(rows)}
    ${body}
  </section>`;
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
  root.querySelector('#m-more')?.addEventListener('click', () => { shown += PAGE; render(root, data); });
}

function update(root) {
  if (!store.view) {
    root.innerHTML = `<section class="block"><p class="empty">${store.error ? 'No se pudieron cargar los datos.' : 'Cargando partidas…'}</p></section>`;
    return;
  }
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
    root.innerHTML = `<section class="block"><div class="block-head"><h2>Partidas</h2></div>
      <p class="empty">${text}</p></section>`;
  });
}

export const matchesPage = {
  title: 'Partidas',
  mount(root, params) {
    filters = readFilters(params.query);
    shown = PAGE;
    lastKey = '';
    root.innerHTML = '<section class="block"><p class="empty">Cargando partidas…</p></section>';
    update(root);
  },
  update,
};
