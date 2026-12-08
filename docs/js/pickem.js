// Pickem page (#/pickem): vote with a personal code until the deadline, see who has voted,
// and after the deadline the reveal of every bet with live points from the current standings.
//
// Data sources, in order:
//   ?demo                    data/demo-picks.json (add &pickem=cerrado to see the reveal)
//   after the deadline       data/picks.json (dump of the bets; the page stops calling Supabase)
//   data/pickem.json         { url, anonKey, closesAt }: empty url/anonKey = "opens soon"
//   Supabase RPCs            pickem_status, pickem_submit, pickem_mine, pickem_reveal (supabase/schema.sql)
import { esc, store, DEMO, loadJson, rankName, sign } from './shared.js';

const ROUTE = 'pickem';
const DEFAULT_CLOSES_AT = '2026-12-11T23:59:59+01:00';
const FORCE_CLOSED = DEMO && new URLSearchParams(location.search).get('pickem') === 'cerrado';

// Scoring, explained on the page.
export const POINTS = { exact: 3, near: 1, last: 5, duel: 2 };

const METRICS = {
  lp: { name: 'LP ganados', value: p => p.delta, fmt: v => `${sign(v)} LP` },
  games: { name: 'partidas', value: p => p.games?.length ?? null, fmt: v => `${v} partidas` },
  kda: { name: 'KDA', value: p => p.kda, fmt: v => `KDA ${v.toFixed(2)}` },
};

const fmtClose = new Intl.DateTimeFormat('es-ES', {
  weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid',
});
const fmtShort = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid',
});

/* ---------- state ---------- */
let gen = 0;          // mount generation: stale async results are dropped
let model = null;     // { mode: 'loading'|'soon'|'open'|'closed'|'error', closesAt, data, cfg, error, source }
let ranking = [];     // player keys in the order being edited
let busy = false;
let votersAt = 0;     // last refresh of the "who has voted" list
let touched = false; // the voter has reordered (or loaded a bet): keep their order

const mounted = root => root.dataset.route === ROUTE;

/* ---------- Supabase (REST RPC, no library) ---------- */
async function rpc(cfg, fn, args) {
  const headers = { apikey: cfg.anonKey, 'Content-Type': 'application/json', Accept: 'application/json' };
  // Legacy anon keys are JWTs and also go as a bearer token; the new publishable keys go in apikey only.
  if (cfg.anonKey.startsWith('eyJ')) headers.Authorization = `Bearer ${cfg.anonKey}`;
  const res = await fetch(`${cfg.url.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers, body: JSON.stringify(args || {}), cache: 'no-store',
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(body?.message || `HTTP ${res.status}`);
    err.code = body?.message;
    throw err;
  }
  return body;
}

/* ---------- loading ---------- */
// Demo files carry fixed dates; move them so the example looks recent.
function shiftDemo(d) {
  const now = Date.now();
  const closesAt = FORCE_CLOSED ? now - 3 * 3600e3 : now + ((2 * 24 + 5) * 60 + 17) * 60e3;
  const stamps = [...(d.voted || []), ...(d.bets || [])].map(x => Date.parse(x.votedAt)).filter(Number.isFinite);
  const latest = stamps.length ? Math.max(...stamps) : now;
  const shift = (FORCE_CLOSED ? closesAt - 2 * 3600e3 : now - 25 * 60e3) - latest;
  const move = x => ({ ...x, votedAt: new Date(Date.parse(x.votedAt) + shift).toISOString() });
  return { ...d, closesAt: new Date(closesAt).toISOString(), voted: (d.voted || []).map(move), bets: (d.bets || []).map(move) };
}

async function fetchModel() {
  if (DEMO) {
    const d = shiftDemo(await loadJson('demo-picks'));
    return FORCE_CLOSED
      ? { mode: 'closed', closesAt: Date.parse(d.closesAt), data: d, source: 'demo' }
      : { mode: 'open', closesAt: Date.parse(d.closesAt), data: d, source: 'demo' };
  }
  let cfg = null;
  try { cfg = await loadJson('pickem'); } catch { /* no config yet: "opens soon" */ }
  const closesAt = Date.parse(cfg?.closesAt || DEFAULT_CLOSES_AT);
  // After the deadline the dump in the repo wins: no call to Supabase at all.
  if (Date.now() >= closesAt) {
    try {
      const picks = await loadJson('picks');
      return { mode: 'closed', closesAt: Date.parse(picks.closesAt) || closesAt, data: picks, source: 'file' };
    } catch { /* not dumped yet: ask Supabase below */ }
  }
  if (!cfg?.url || !cfg?.anonKey) return { mode: 'soon', closesAt, cfg };
  const status = await rpc(cfg, 'pickem_status', {});
  const close = Date.parse(status.closesAt) || closesAt;
  if (status.closed) {
    const reveal = await rpc(cfg, 'pickem_reveal', {});
    return { mode: 'closed', closesAt: close, data: reveal, source: 'supabase', cfg };
  }
  return { mode: 'open', closesAt: close, data: status, cfg };
}

/* ---------- helpers ---------- */
function viewPlayer(key) {
  return store.view?.players.find(p => String(p.key || '').toLowerCase() === String(key || '').toLowerCase()) || null;
}
function colorOf(key, i) { return viewPlayer(key)?.color || `var(--p${i % 8})`; }
function nameOf(players, key) { return players.find(p => p.key === key)?.name || key; }
function rankLine(key) {
  const p = viewPlayer(key);
  if (!p) return '';
  return p.pos ? `${p.pos}.º ahora · ${rankName(p.rank)}` : 'Sin clasificar';
}

function countdown(ms) {
  const left = Math.max(0, ms - Date.now());
  const m = Math.floor(left / 60e3);
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), min = m % 60;
  return `<span>${d}<small>d</small></span><span>${String(h).padStart(2, '0')}<small>h</small></span><span>${String(min).padStart(2, '0')}<small>min</small></span>`;
}

function maxPoints(players, duels) {
  return players.length * POINTS.exact + POINTS.last + duels.length * POINTS.duel;
}

function scoringHtml(players, duels) {
  const n = players.length || 6, nd = duels.length || 3;
  return `<ul class="pk-rules">
      <li><b>${POINTS.exact} puntos</b> por cada jugador que pongas en su puesto exacto y <b>${POINTS.near}</b> si te quedas a un puesto.</li>
      <li><b>${POINTS.last} puntos</b> si aciertas quién queda último y se come el castigo.</li>
      <li><b>${POINTS.duel} puntos</b> por cada duelo acertado. Si empatan, nadie puntúa.</li>
      <li>Máximo: ${n * POINTS.exact + POINTS.last + nd * POINTS.duel} puntos. Gana quien más tenga al acabar el reto; si empatan, quien acierte más puestos exactos, y si sigue el empate, quien votó antes.</li>
    </ul>
    <p class="hint">Mientras dura el reto, los puntos se calculan con la clasificación del momento. Quien aún no tiene rango cuenta detrás de los que sí lo tienen.</p>`;
}

/* ---------- scoring (pure) ---------- */
// Current standings restricted to the pickem players: [key, ...] first to last.
function currentOrder(players) {
  const keys = new Set(players.map(p => p.key));
  const v = store.view;
  if (!v) return null;
  const order = v.order.map(p => String(p.key || '').toLowerCase()).filter(k => keys.has(k));
  return order.length === players.length ? order : null;
}

function duelWinner(duel) {
  const m = METRICS[duel.metric];
  const a = viewPlayer(duel.a), b = viewPlayer(duel.b);
  if (!m || !a || !b) return { winner: null };
  const va = m.value(a), vb = m.value(b);
  if (va == null || vb == null) return { winner: null, va, vb, m };
  return { winner: va === vb ? 'tie' : va > vb ? duel.a : duel.b, va, vb, m };
}

export function scoreBet(bet, players, duels) {
  const order = currentOrder(players);
  const rows = bet.ranking.map((key, i) => {
    const actual = order ? order.indexOf(key) : -1;
    const off = actual < 0 ? null : Math.abs(actual - i);
    const pts = off === 0 ? POINTS.exact : off === 1 ? POINTS.near : 0;
    return { key, pos: i + 1, actual: actual < 0 ? null : actual + 1, off, pts };
  });
  const lastKey = store.view?.lastPlace ? String(store.view.lastPlace.key || '').toLowerCase() : null;
  const last = { key: bet.last, actual: lastKey, pts: lastKey && lastKey === bet.last ? POINTS.last : 0 };
  const duelRows = duels.map(d => {
    const w = duelWinner(d);
    const pick = bet.duels?.[d.id];
    return { duel: d, pick, ...w, pts: w.winner && w.winner !== 'tie' && w.winner === pick ? POINTS.duel : 0 };
  });
  const orderPts = rows.reduce((s, r) => s + r.pts, 0);
  const duelPts = duelRows.reduce((s, r) => s + r.pts, 0);
  return {
    rows, last, duels: duelRows, orderPts, duelPts,
    exact: rows.filter(r => r.off === 0).length,
    total: orderPts + last.pts + duelPts,
  };
}

/* ---------- views ---------- */
function head(title, hint) {
  return `<div class="block-head"><h2 id="pk-h">${esc(title)}</h2>${hint ? `<p class="hint">${hint}</p>` : ''}</div>`;
}

function closeBox(closesAt, label) {
  return `<div class="pk-close">
      <div><div class="clock-label">${esc(label)}</div>
        <div class="clock-digits pk-digits" id="pk-count">${countdown(closesAt)}</div></div>
      <p>Cierre de apuestas: <b>${esc(fmtClose.format(closesAt))}</b> (hora de España).</p>
    </div>`;
}

function renderLoading(root) {
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">${head('Pickem')}<p class="empty">Cargando…</p></section>`;
}

function renderError(root, e) {
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">${head('Pickem')}
      <p class="empty">No se pudo conectar con la votación (${esc(e.message)}). Recarga la página en un momento.</p></section>`;
}

function renderSoon(root) {
  const closed = Date.now() >= model.closesAt;
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">
      ${head('Pickem', 'Predice cómo acaba el reto: el orden final de los seis, quién queda último y unos duelos sueltos.')}
      ${closed ? '<p class="empty">La votación está cerrada. Las apuestas se publican aquí en breve.</p>'
        : `<div class="pk-soon">
          <p class="pk-soon-title">La votación abre en breve</p>
          <p>Cada uno recibirá por privado un código para votar desde esta página. Hasta el cierre se verá quién ha votado, pero no qué; al cerrar se destapan todas las apuestas.</p>
        </div>${closeBox(model.closesAt, 'Cierra en')}`}
    </section>
    <section class="block" aria-labelledby="pk-score-h">
      <div class="block-head"><h2 id="pk-score-h">Cómo se puntúa</h2></div>
      ${scoringHtml([], [])}
    </section>`;
}

/* open: the form */
function orderRows(players) {
  return ranking.map((key, i) => {
    const name = nameOf(players, key);
    const idx = players.findIndex(p => p.key === key);
    return `<li class="pk-row" style="--c:${colorOf(key, idx)}" data-key="${esc(key)}">
        <span class="pk-pos num">${i + 1}</span>
        <span class="pk-who"><b>${esc(name)}</b><small>${esc(rankLine(key))}</small></span>
        <span class="pk-moves">
          <button type="button" class="pk-move" data-move="-1" data-key="${esc(key)}" aria-label="Subir a ${esc(name)}" ${i === 0 ? 'disabled' : ''}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 13l6-6 6 6"/></svg></button>
          <button type="button" class="pk-move" data-move="1" data-key="${esc(key)}" aria-label="Bajar a ${esc(name)}" ${i === ranking.length - 1 ? 'disabled' : ''}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 7l6 6 6-6"/></svg></button>
        </span>
      </li>`;
  }).join('');
}

function votersHtml(d) {
  const voted = d.voted || [];
  const total = d.voterCount || 12;
  const names = (d.players || []).map(p => p.name);
  const pending = names.filter(n => !voted.some(v => v.label === n));
  return `<h3 class="pk-side-h">Han votado <span class="num">${voted.length} de ${total}</span></h3>
    ${voted.length ? `<ul class="pk-voters">${voted.map(v => `<li><span class="pk-tick" aria-hidden="true"></span><b>${esc(v.label)}</b><small>${esc(fmtShort.format(Date.parse(v.votedAt)))}</small></li>`).join('')}</ul>`
      : '<p class="empty">Todavía no ha votado nadie.</p>'}
    ${pending.length ? `<p class="hint pk-pending">Faltan: ${pending.map(esc).join(', ')}.</p>` : ''}
    <p class="hint">Qué ha votado cada uno no se ve hasta el cierre.</p>`;
}

function renderOpen(root) {
  const d = model.data;
  const players = d.players || [];
  const duels = d.duels || [];
  if (!ranking.length || ranking.length !== players.length) {
    ranking = currentOrder(players) || players.map(p => p.key);
  }
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">
      ${head('Pickem', 'Predice cómo acaba el reto. Puedes cambiar tu apuesta tantas veces como quieras hasta el cierre: vale la última.')}
      ${closeBox(model.closesAt, 'Cierra en')}
      <div class="pk-grid">
        <form id="pk-form" class="pk-form" novalidate>
          <fieldset class="pk-set">
            <legend>Orden final</legend>
            <p class="hint">Del primero al último el 8 de enero. Mueve a cada uno con las flechas.</p>
            <ol class="pk-order" id="pk-order">${orderRows(players)}</ol>
            <p class="sr-only" id="pk-live" aria-live="polite"></p>
          </fieldset>
          <fieldset class="pk-set">
            <legend>Último</legend>
            <p class="hint">Quién se come el castigo.</p>
            <div class="pk-pills">${players.map((p, i) => `<label class="pk-pill" style="--c:${colorOf(p.key, i)}">
                <input type="radio" name="last" value="${esc(p.key)}"><span>${esc(p.name)}</span></label>`).join('')}</div>
          </fieldset>
          <fieldset class="pk-set">
            <legend>Duelos</legend>
            <p class="hint">Quién de los dos acaba por delante en cada cosa.</p>
            <div class="pk-duels">${duels.map(du => {
              const ia = players.findIndex(p => p.key === du.a), ib = players.findIndex(p => p.key === du.b);
              return `<div class="pk-duel" role="radiogroup" aria-label="${esc(du.label)}">
                <p class="pk-duel-label">${esc(du.label)}</p>
                <div class="pk-duel-pair">
                  <label class="pk-pill" style="--c:${colorOf(du.a, ia)}"><input type="radio" name="duel-${esc(du.id)}" value="${esc(du.a)}"><span>${esc(nameOf(players, du.a))}</span></label>
                  <span class="pk-vs" aria-hidden="true">vs</span>
                  <label class="pk-pill" style="--c:${colorOf(du.b, ib)}"><input type="radio" name="duel-${esc(du.id)}" value="${esc(du.b)}"><span>${esc(nameOf(players, du.b))}</span></label>
                </div></div>`;
            }).join('')}</div>
          </fieldset>
          <fieldset class="pk-set pk-send">
            <legend>Tu código</legend>
            <p class="hint">El que te pasaron por privado. Sirve para que nadie vote por otro.</p>
            <div class="pk-code-row">
              <input id="pk-code" name="code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters"
                spellcheck="false" maxlength="20" placeholder="ABCD-2345" aria-label="Tu código">
              <button type="submit" class="pk-btn" id="pk-save">Guardar apuesta</button>
            </div>
            <button type="button" class="link" id="pk-mine">Ver mi apuesta</button>
            <p class="pk-msg" id="pk-msg" role="status" aria-live="polite"></p>
          </fieldset>
        </form>
        <aside class="pk-side" aria-label="Votos">
          <div class="pk-card" id="pk-voters">${votersHtml(d)}</div>
          <div class="pk-card"><h3 class="pk-side-h">Cómo se puntúa</h3>${scoringHtml(players, duels)}</div>
        </aside>
      </div>
    </section>`;
  bindForm(root);
}

function message(root, text, kind) {
  const el = root.querySelector('#pk-msg');
  if (!el) return;
  el.className = `pk-msg ${kind || ''}`;
  el.innerHTML = text;
}

const ERRORS = {
  invalid_code: 'Ese código no existe. Revísalo: son 8 letras y números, como ABCD-2345.',
  pickem_closed: 'La votación ya está cerrada.',
  invalid_ranking: 'El orden tiene que llevar a los seis jugadores, cada uno una vez.',
  invalid_last: 'Elige quién queda último.',
  invalid_duels: 'Elige un ganador en cada duelo.',
};
const errorText = e => ERRORS[e.code] || `No se pudo guardar (${esc(e.message)}). Prueba otra vez en un momento.`;

function readForm(root, duels) {
  const form = root.querySelector('#pk-form');
  const last = form.querySelector('input[name="last"]:checked')?.value || null;
  const picks = {};
  for (const du of duels) {
    const v = form.querySelector(`input[name="duel-${CSS.escape(du.id)}"]:checked`)?.value;
    if (v) picks[du.id] = v;
  }
  return { code: form.querySelector('#pk-code').value.trim(), last, duels: picks };
}

function fillForm(root, bet) {
  if (!bet) return;
  if (Array.isArray(bet.ranking) && bet.ranking.length === ranking.length) { ranking = [...bet.ranking]; touched = true; }
  const list = root.querySelector('#pk-order');
  if (list) list.innerHTML = orderRows(model.data.players || []);
  root.querySelectorAll('input[name="last"]').forEach(i => { i.checked = i.value === bet.last; });
  for (const [id, key] of Object.entries(bet.duels || {})) {
    root.querySelectorAll(`input[name="duel-${CSS.escape(id)}"]`).forEach(i => { i.checked = i.value === key; });
  }
}

function bindForm(root) {
  const players = model.data.players || [];
  const duels = model.data.duels || [];
  const list = root.querySelector('#pk-order');
  list.addEventListener('click', e => {
    const btn = e.target.closest('button[data-move]');
    if (!btn) return;
    const key = btn.dataset.key, step = Number(btn.dataset.move);
    const i = ranking.indexOf(key), j = i + step;
    if (i < 0 || j < 0 || j >= ranking.length) return;
    [ranking[i], ranking[j]] = [ranking[j], ranking[i]];
    touched = true;
    list.innerHTML = orderRows(players);
    // Keep the focus on the moved player so repeated taps keep moving it.
    const again = list.querySelector(`button[data-key="${CSS.escape(key)}"][data-move="${step}"]`);
    const focus = again && !again.disabled ? again : list.querySelector(`button[data-key="${CSS.escape(key)}"]:not([disabled])`);
    if (focus) focus.focus();
    const row = list.querySelector(`li[data-key="${CSS.escape(key)}"]`);
    if (row) { row.classList.remove('moved'); void row.offsetWidth; row.classList.add('moved'); }
    root.querySelector('#pk-live').textContent = `${nameOf(players, key)}, puesto ${j + 1}`;
  });

  root.querySelector('#pk-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const f = readForm(root, duels);
    if (!f.last) return message(root, ERRORS.invalid_last, 'bad');
    if (Object.keys(f.duels).length !== duels.length) return message(root, ERRORS.invalid_duels, 'bad');
    if (!f.code) return message(root, 'Escribe tu código para guardar la apuesta.', 'bad');
    if (model.source === 'demo') {
      return message(root, '<b>Modo demo:</b> la apuesta no se envía. Con un código de verdad quedaría guardada y podrías cambiarla hasta el cierre.', 'ok');
    }
    busy = true;
    const btn = root.querySelector('#pk-save');
    btn.disabled = true;
    message(root, 'Guardando…');
    const mine = gen;
    try {
      const r = await rpc(model.cfg, 'pickem_submit', { p_code: f.code, p_ranking: ranking, p_last: f.last, p_duels: f.duels });
      if (mine !== gen || !mounted(root)) return;
      message(root, `Apuesta guardada como <b>${esc(r.label)}</b> (${esc(fmtShort.format(Date.parse(r.votedAt)))}). Puedes cambiarla hasta el cierre con el mismo código.`, 'ok');
      refreshVoters(root);
    } catch (err) {
      if (mine === gen && mounted(root)) message(root, errorText(err), 'bad');
    } finally {
      busy = false;
      btn.disabled = false;
    }
  });

  root.querySelector('#pk-mine').addEventListener('click', async () => {
    const code = root.querySelector('#pk-code').value.trim();
    if (!code) return message(root, 'Escribe tu código para ver tu apuesta.', 'bad');
    if (model.source === 'demo') return message(root, '<b>Modo demo:</b> aquí verías la apuesta que guardaste con tu código.', 'ok');
    const mine = gen;
    try {
      const r = await rpc(model.cfg, 'pickem_mine', { p_code: code });
      if (mine !== gen || !mounted(root)) return;
      if (!r.bet) return message(root, `Hola, <b>${esc(r.label)}</b>: aún no has votado.`, 'ok');
      fillForm(root, r.bet);
      message(root, `Esta es tu apuesta, <b>${esc(r.label)}</b> (${esc(fmtShort.format(Date.parse(r.bet.votedAt)))}). Cámbiala y vuelve a guardar si quieres.`, 'ok');
    } catch (err) {
      if (mine === gen && mounted(root)) message(root, errorText(err), 'bad');
    }
  });
}

async function refreshVoters(root) {
  const mine = gen;
  votersAt = Date.now();
  try {
    const status = await rpc(model.cfg, 'pickem_status', {});
    if (mine !== gen || !mounted(root)) return;
    model.data = { ...model.data, voted: status.voted, voterCount: status.voterCount };
    const box = root.querySelector('#pk-voters');
    if (box) box.innerHTML = votersHtml(model.data);
  } catch { /* the list refreshes on the next visit */ }
}

/* closed: the reveal */
function mark(pts, pending) {
  if (pending) return '<span class="pk-mark pend" title="Aún sin decidir">·</span>';
  return pts > 0 ? `<span class="pk-mark hit">+${pts}</span>` : '<span class="pk-mark miss">0</span>';
}

function betCard(entry, players, i) {
  const { bet, s } = entry;
  const pending = !currentOrder(players);
  const rows = s.rows.map(r => {
    const idx = players.findIndex(p => p.key === r.key);
    const where = r.actual == null ? '' : r.off === 0 ? 'en su puesto' : `va ${r.actual}.º`;
    return `<li class="pk-brow ${r.off === 0 ? 'exact' : r.off === 1 ? 'near' : ''}" style="--c:${colorOf(r.key, idx)}">
        <span class="pk-pos num">${r.pos}</span><b>${esc(nameOf(players, r.key))}</b>
        <small>${esc(where)}</small>${mark(r.pts, pending)}</li>`;
  }).join('');
  const lastPending = !s.last.actual;
  const duelRows = s.duels.map(r => {
    const vals = r.m && r.va != null && r.vb != null ? ` (${r.m.fmt(r.va)} / ${r.m.fmt(r.vb)})` : '';
    const res = !r.winner ? '' : (r.winner === 'tie' ? 'empate' : `va ${nameOf(players, r.winner)}`) + vals;
    return `<li><span>${esc(r.duel.label)}: <b>${esc(nameOf(players, r.pick))}</b> <small>${esc(res)}</small></span>${mark(r.pts, !r.winner)}</li>`;
  }).join('');
  return `<article class="pk-bet">
      <header class="pk-bet-head"><span class="pk-rank num">${i + 1}</span><h3>${esc(bet.label)}</h3>
        <span class="pk-total num">${s.total}<small> pts</small></span></header>
      <ol class="pk-blist">${rows}</ol>
      <ul class="pk-bextra">
        <li><span>Último: <b>${esc(nameOf(players, bet.last))}</b></span>${mark(s.last.pts, lastPending)}</li>
        ${duelRows}
      </ul>
      <p class="pk-bmeta">Votó el ${esc(fmtShort.format(Date.parse(bet.votedAt)))}</p>
    </article>`;
}

function renderClosed(root) {
  const d = model.data;
  const players = d.players || [];
  const duels = d.duels || [];
  const bets = d.bets || [];
  const v = store.view;
  const ended = v && Number.isFinite(v.end) && Date.now() >= v.end;
  const entries = bets.map(bet => ({ bet, s: scoreBet(bet, players, duels) }))
    .sort((a, b) => b.s.total - a.s.total || b.s.exact - a.s.exact || Date.parse(a.bet.votedAt) - Date.parse(b.bet.votedAt));
  const max = maxPoints(players, duels);
  const order = currentOrder(players);
  const board = entries.map((e, i) => `<tr${i === 0 ? ' class="leader"' : ''}>
      <td class="pos">${i + 1}</td>
      <td><b>${esc(e.bet.label)}</b></td>
      <td class="r"><span class="big">${e.s.total}</span></td>
      <td class="pk-bar-cell"><span class="pk-bar" style="--w:${max ? (e.s.total / max * 100).toFixed(1) : 0}%"></span></td>
      <td class="r hide-sm">${e.s.orderPts}</td><td class="r hide-sm">${e.s.last.pts}</td><td class="r hide-sm">${e.s.duelPts}</td>
    </tr>`).join('');
  const lead = entries[0];
  const hint = ended
    ? `Resultado final. ${lead ? `Gana el pickem <b>${esc(lead.bet.label)}</b> con ${lead.s.total} puntos.` : ''}`
    : `Votación cerrada el ${esc(fmtClose.format(model.closesAt))}. Los puntos salen de la clasificación de ahora y cambian hasta el final del reto.`;
  const now = order ? `<div class="pk-card pk-now"><h3 class="pk-side-h">Así va el reto</h3>
      <ol class="pk-blist">${order.map((k, i) => `<li class="pk-brow" style="--c:${colorOf(k, players.findIndex(p => p.key === k))}">
        <span class="pk-pos num">${i + 1}</span><b>${esc(nameOf(players, k))}</b><small>${esc(rankName(viewPlayer(k)?.rank))}</small></li>`).join('')}</ol>
      <p class="hint">Último ahora: <b>${esc(v.lastPlace ? nameOf(players, String(v.lastPlace.key).toLowerCase()) : 'sin decidir')}</b></p></div>` : '';
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">
      ${head('Pickem', hint)}
      ${bets.length ? `<div class="table-scroll"><table class="board pk-board">
        <thead><tr><th>#</th><th>Quién</th><th class="r">Puntos</th><th><span class="sr-only">Barra</span></th>
          <th class="r hide-sm">Orden</th><th class="r hide-sm">Último</th><th class="r hide-sm">Duelos</th></tr></thead>
        <tbody>${board}</tbody></table></div>` : '<p class="empty">Nadie llegó a votar.</p>'}
    </section>
    ${bets.length ? `<section class="block" aria-labelledby="pk-bets-h">
      <div class="block-head"><h2 id="pk-bets-h">Las apuestas</h2><p class="hint">Lo que votó cada uno, con lo que va sumando.</p></div>
      <div class="pk-bets">${now}${entries.map((e, i) => betCard(e, players, i)).join('')}</div>
    </section>` : ''}
    <section class="block" aria-labelledby="pk-score-h">
      <div class="block-head"><h2 id="pk-score-h">Cómo se puntúa</h2></div>
      ${scoringHtml(players, duels)}
    </section>`;
}

function render(root) {
  if (!model || model.mode === 'loading') return renderLoading(root);
  if (model.mode === 'error') return renderError(root, model.error);
  if (model.mode === 'soon') return renderSoon(root);
  if (model.mode === 'open') return renderOpen(root);
  return renderClosed(root);
}

export const pickemPage = {
  title: 'Pickem',
  mount(root) {
    const mine = ++gen;
    model = { mode: 'loading' };
    ranking = [];
    busy = false;
    touched = false;
    render(root);
    fetchModel()
      .then(m => { if (mine === gen && mounted(root)) { model = m; votersAt = Date.now(); render(root); } })
      .catch(e => { if (mine === gen && mounted(root)) { model = { mode: 'error', error: e }; render(root); } });
  },
  // Called after every data load and once a minute: never repaint the form (it would lose the input).
  update(root) {
    if (!model) return;
    if (model.mode === 'closed') return renderClosed(root);
    const count = root.querySelector('#pk-count');
    if (count) count.innerHTML = countdown(model.closesAt);
    if (model.mode === 'open' && Date.now() >= model.closesAt && model.source !== 'demo') this.mount(root);
    if (model.mode === 'open') {
      // Until the voter touches it, the order starts from the current standings (they may arrive later).
      const list = root.querySelector('#pk-order');
      const order = currentOrder(model.data.players || []);
      if (list && !touched && order && order.join() !== ranking.join()) {
        ranking = order;
        list.innerHTML = orderRows(model.data.players || []);
      }
      // Refresh "who has voted" every couple of minutes while the page stays open.
      if (model.source !== 'demo' && Date.now() - votersAt > 110e3) refreshVoters(root);
      // Fill the "N.º ahora" subtitles once the standings arrive.
      root.querySelectorAll('.pk-row').forEach(li => {
        const small = li.querySelector('.pk-who small');
        if (small) small.textContent = rankLine(li.dataset.key);
      });
    }
  },
  unmount() { gen++; },
};
