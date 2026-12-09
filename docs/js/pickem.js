// Pickem page (#/pickem). No database: until the deadline the page is a form that builds a short
// text with the bet encoded inside (one PICKEM line); the voter copies it and sends it privately to
// one of the organizers (Teno or Miguelo), who import the texts with scripts/import_picks.py into
// data/picks.json, incrementally and also before the deadline. Bets already imported are listed
// below the form (no points yet); after the deadline the page shows them all with live points.
//
// Data sources:
//   ?demo                    data/demo-picks.json, listed as received (add &pickem=cerrado to see the reveal)
//   data/pickem.json         { closesAt, revealed, players, duels }
//   data/picks.json          the imported bets; only fetched when `revealed` is true (import_picks.py
//                            sets it when it first writes picks.json), so no 404 before any import
//
// Bet line (parsed by scripts/import_picks.py; keep both sides in sync):
//   PICKEM:v1:<base64url of UTF-8 JSON {v, n, r, l, d, t}>:FIN
//   n voter name, r ranking (player names, first to last), l last place (name),
//   d duel picks (names, in the order of pickem.json duels), t epoch seconds when copied.
import { esc, store, DEMO, loadJson, rankName, sign } from './shared.js';

const ROUTE = 'pickem';
const DEFAULT_CLOSES_AT = '2026-12-13T23:59:59+01:00';
const FORCE_CLOSED = DEMO && new URLSearchParams(location.search).get('pickem') === 'cerrado';
const DRAFT_KEY = DEMO ? 'soloq-pickem-draft-demo' : 'soloq-pickem-draft';
const OTHER = '__other';
const ORGANIZERS = 'Teno o a Miguelo';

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
let model = null;     // { mode: 'loading'|'open'|'waiting'|'closed'|'error', closesAt, data, received, error, source }
let ranking = [];     // player keys in the order being edited
let touched = false; // the voter has reordered (or a draft was restored): keep their order

const mounted = root => root.dataset.route === ROUTE;

/* ---------- loading ---------- */
// Demo files carry fixed dates; move them so the example looks recent.
function shiftDemo(d) {
  const now = Date.now();
  const closesAt = FORCE_CLOSED ? now - 3 * 3600e3 : now + ((2 * 24 + 5) * 60 + 17) * 60e3;
  const stamps = (d.bets || []).map(x => Date.parse(x.votedAt)).filter(Number.isFinite);
  const latest = stamps.length ? Math.max(...stamps) : now;
  const shift = (FORCE_CLOSED ? closesAt - 2 * 3600e3 : now - 25 * 60e3) - latest;
  const move = x => ({ ...x, votedAt: new Date(Date.parse(x.votedAt) + shift).toISOString() });
  return { ...d, closesAt: new Date(closesAt).toISOString(), bets: (d.bets || []).map(move) };
}

async function fetchModel() {
  if (DEMO) {
    const d = shiftDemo(await loadJson('demo-picks'));
    return { mode: FORCE_CLOSED ? 'closed' : 'open', closesAt: Date.parse(d.closesAt), data: d, received: d.bets || [], source: 'demo' };
  }
  const cfg = await loadJson('pickem');
  const closesAt = Date.parse(cfg.closesAt || DEFAULT_CLOSES_AT);
  // picks.json only exists once the organizers have imported some bets (`revealed`),
  // so the page does not ask for it before (no 404 on every visit).
  let picks = null;
  if (cfg.revealed) {
    try { picks = await loadJson('picks'); } catch { picks = null; }
  }
  if (Date.now() < closesAt) return { mode: 'open', closesAt, data: cfg, received: picks?.bets || [] };
  if (!picks) return { mode: 'waiting', closesAt, data: cfg };
  return { mode: 'closed', closesAt: Date.parse(picks.closesAt) || closesAt, data: picks };
}

/* ---------- helpers ---------- */
function viewPlayer(key) {
  return store.view?.players.find(p => String(p.key || '').toLowerCase() === String(key || '').toLowerCase()) || null;
}
function colorOf(key, i) { return viewPlayer(key)?.color || `var(--p${i % 8})`; }
function nameOf(players, key) { return players.find(p => p.key === key)?.name || key; }
// Escaped name linked to the player's page (plain text if the key is not a challenge player).
function nameLink(players, key) {
  const name = esc(nameOf(players, key));
  return viewPlayer(key) ? `<a class="plink plain" href="#/jugador/${encodeURIComponent(String(key).toLowerCase())}">${name}</a>` : name;
}
function keyOf(players, name) { return players.find(p => p.name === name)?.key || null; }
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
      <li>Máximo: ${n * POINTS.exact + POINTS.last + nd * POINTS.duel} puntos. Gana quien más tenga al acabar el reto; si empatan, quien acierte más puestos exactos, y si sigue el empate, quien apostó antes.</li>
    </ul>
    <p class="hint">Mientras dura el reto, los puntos se calculan con la clasificación del momento. Quien aún no tiene rango cuenta detrás de los que sí lo tienen.</p>`;
}

/* ---------- the bet text (pure) ---------- */
function base64url(text) {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// bet = { name, ranking: [keys], last: key, duels: { id: key } }; at = epoch ms.
export function betPayload(bet, players, duels, at = Date.now()) {
  return {
    v: 1,
    n: bet.name,
    r: bet.ranking.map(k => nameOf(players, k)),
    l: nameOf(players, bet.last),
    d: duels.map(du => nameOf(players, bet.duels[du.id])),
    t: Math.floor(at / 1000),
  };
}

export function betLine(payload) {
  return `PICKEM:v1:${base64url(JSON.stringify(payload))}:FIN`;
}

// What gets pasted in WhatsApp: readable lines first, the encoded line last.
export function betText(bet, players, duels, at = Date.now()) {
  const p = betPayload(bet, players, duels, at);
  return [
    `Pickem del reto soloQ: apuesta de ${p.n}`,
    ...p.r.map((name, i) => `${i + 1}. ${name}`),
    `Último: ${p.l}`,
    ...duels.map((du, i) => `${du.label}: ${p.d[i]}`),
    betLine(p),
  ].join('\n');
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

/* ---------- draft (localStorage) ---------- */
function loadDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
}
function saveDraft(draft) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* private mode: no draft */ }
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
      <p class="empty">No se pudo cargar el pickem (${esc(e.message)}). Recarga la página en un momento.</p></section>`;
}

function renderWaiting(root) {
  const d = model.data;
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">
      ${head('Pickem', `Votación cerrada el ${esc(fmtClose.format(model.closesAt))}.`)}
      <div class="pk-soon">
        <p class="pk-soon-title">Apuestas cerradas</p>
        <p>El destape sale en cuanto se carguen: aquí verás lo que apostó cada uno y cómo va la clasificación del pickem.</p>
      </div>
    </section>
    <section class="block" aria-labelledby="pk-score-h">
      <div class="block-head"><h2 id="pk-score-h">Cómo se puntúa</h2></div>
      ${scoringHtml(d.players || [], d.duels || [])}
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

function stepsHtml() {
  return `<ol class="pk-steps">
      <li>Rellena tu apuesta.</li>
      <li>Pulsa <b>Copiar apuesta</b>: se copia un mensaje corto con tu apuesta dentro.</li>
      <li>Pégalo en un chat y mándaselo por privado a ${ORGANIZERS}.</li>
    </ol>
    <p class="hint">¿Cambias de idea antes del cierre? Manda otra: vale la última. Las que van llegando salen aquí abajo en cuanto se cargan; los puntos, al cerrar.</p>`;
}

function renderOpen(root) {
  const d = model.data;
  const players = d.players || [];
  const duels = d.duels || [];
  const draft = loadDraft();
  if (!ranking.length || ranking.length !== players.length) {
    const fromDraft = draft?.ranking?.map(n => keyOf(players, n));
    if (fromDraft && fromDraft.length === players.length && fromDraft.every(Boolean) && new Set(fromDraft).size === players.length) {
      ranking = fromDraft;
      touched = Boolean(draft.moved);
    } else {
      ranking = currentOrder(players) || players.map(p => p.key);
    }
  }
  const canShare = typeof navigator.share === 'function';
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">
      ${head('Pickem', 'Predice cómo acaba el reto: el orden final de los seis, quién queda último y tres duelos.')}
      ${closeBox(model.closesAt, 'Cierra en')}
      <div class="pk-grid">
        <form id="pk-form" class="pk-form" novalidate>
          <fieldset class="pk-set">
            <legend>Quién apuesta</legend>
            <p class="hint">Tu nombre, tal y como quieres que salga en el destape.</p>
            <div class="pk-pills">${players.map((p, i) => `<label class="pk-pill" style="--c:${colorOf(p.key, i)}">
                <input type="radio" name="who" value="${esc(p.name)}"><span>${esc(p.name)}</span></label>`).join('')}
              <label class="pk-pill pk-pill-other" style="--c:var(--muted)">
                <input type="radio" name="who" value="${OTHER}"><span>Otro</span></label></div>
            <input id="pk-other" class="pk-text" type="text" maxlength="30" autocomplete="nickname"
              placeholder="Escribe tu nombre" aria-label="Tu nombre" hidden>
          </fieldset>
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
            <legend>Enviar</legend>
            <p class="hint">Copia tu apuesta y mándasela por privado a ${ORGANIZERS}.</p>
            <div class="pk-actions">
              <button type="submit" class="pk-btn" id="pk-copy">Copiar apuesta</button>
              ${canShare ? '<button type="button" class="pk-btn ghost" id="pk-share">Compartir</button>' : ''}
            </div>
            <p class="pk-msg" id="pk-msg" role="status" aria-live="polite"></p>
            <div class="pk-ticket-wrap" id="pk-ticket-wrap" hidden>
              <label class="pk-ticket-label" for="pk-ticket">Tu mensaje</label>
              <textarea id="pk-ticket" class="pk-ticket" readonly rows="12" spellcheck="false"></textarea>
            </div>
          </fieldset>
        </form>
        <aside class="pk-side" aria-label="Cómo se vota">
          <div class="pk-card"><h3 class="pk-side-h">Cómo se vota</h3>${stepsHtml()}</div>
          <div class="pk-card"><h3 class="pk-side-h">Cómo se puntúa</h3>${scoringHtml(players, duels)}</div>
        </aside>
      </div>
    </section>
    ${receivedHtml(model.received || [], players, duels)}`;
  restoreDraft(root, draft, players, duels);
  bindForm(root);
}

function message(root, text, kind) {
  const el = root.querySelector('#pk-msg');
  if (!el) return;
  el.className = `pk-msg ${kind || ''}`;
  el.innerHTML = text;
}

function readForm(root, players, duels) {
  const form = root.querySelector('#pk-form');
  const who = form.querySelector('input[name="who"]:checked')?.value || null;
  const other = form.querySelector('#pk-other').value.replace(/\s+/g, ' ').trim();
  const name = who === OTHER ? other : who;
  const last = form.querySelector('input[name="last"]:checked')?.value || null;
  const picks = {};
  for (const du of duels) {
    const v = form.querySelector(`input[name="duel-${CSS.escape(du.id)}"]:checked`)?.value;
    if (v) picks[du.id] = v;
  }
  return { who, other, name, ranking: [...ranking], last, duels: picks };
}

function draftOf(f, players) {
  return {
    who: f.who, other: f.other, moved: touched,
    ranking: f.ranking.map(k => nameOf(players, k)),
    last: f.last ? nameOf(players, f.last) : null,
    duels: Object.fromEntries(Object.entries(f.duels).map(([id, k]) => [id, nameOf(players, k)])),
  };
}

function restoreDraft(root, draft, players, duels) {
  if (!draft) return;
  const form = root.querySelector('#pk-form');
  if (draft.who) form.querySelectorAll('input[name="who"]').forEach(i => { i.checked = i.value === draft.who; });
  const other = form.querySelector('#pk-other');
  other.value = draft.other || '';
  other.hidden = draft.who !== OTHER;
  const last = draft.last && keyOf(players, draft.last);
  if (last) form.querySelectorAll('input[name="last"]').forEach(i => { i.checked = i.value === last; });
  for (const du of duels) {
    const k = draft.duels?.[du.id] && keyOf(players, draft.duels[du.id]);
    if (k) form.querySelectorAll(`input[name="duel-${CSS.escape(du.id)}"]`).forEach(i => { i.checked = i.value === k; });
  }
}

function problem(f, duels) {
  if (!f.who) return 'Elige quién apuesta (o «Otro» y escribe tu nombre).';
  if (!f.name) return 'Escribe tu nombre en «Otro».';
  if (!f.last) return 'Elige quién queda último.';
  if (Object.keys(f.duels).length !== duels.length) return 'Elige un ganador en cada duelo.';
  return null;
}

async function copyText(text, ta) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try { ta.focus(); ta.select(); return document.execCommand('copy'); } catch { return false; }
  }
}

function bindForm(root) {
  const players = model.data.players || [];
  const duels = model.data.duels || [];
  const form = root.querySelector('#pk-form');
  const list = root.querySelector('#pk-order');
  const wrap = root.querySelector('#pk-ticket-wrap');
  const ta = root.querySelector('#pk-ticket');
  const other = root.querySelector('#pk-other');

  // Any change after copying makes the copied text stale: hide it until the next copy.
  const changed = () => {
    saveDraft(draftOf(readForm(root, players, duels), players));
    if (!wrap.hidden) { wrap.hidden = true; message(root, 'Has cambiado la apuesta: vuelve a copiarla antes de mandarla.'); }
  };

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
    changed();
  });

  form.addEventListener('change', e => {
    if (e.target.name === 'who') {
      other.hidden = e.target.value !== OTHER;
      if (!other.hidden) other.focus();
    }
    changed();
  });
  other.addEventListener('input', changed);

  const build = () => {
    const f = readForm(root, players, duels);
    const bad = problem(f, duels);
    if (bad) { message(root, esc(bad), 'bad'); return null; }
    saveDraft(draftOf(f, players));
    const text = betText(f, players, duels);
    // Show the whole message: grow the box to its content.
    ta.value = text;
    wrap.hidden = false;
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight + 2}px`;
    return text;
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const text = build();
    if (!text) return;
    const ok = await copyText(text, ta);
    if (!mounted(root)) return;
    message(root, ok
      ? `<b>Apuesta copiada.</b> Pégala en un chat y mándasela por privado a ${ORGANIZERS}.`
      : `No se pudo copiar solo: mantén pulsado el mensaje de abajo, cópialo y mándaselo por privado a ${ORGANIZERS}.`,
    ok ? 'ok' : 'bad');
  });

  root.querySelector('#pk-share')?.addEventListener('click', async () => {
    const text = build();
    if (!text) return;
    try {
      await navigator.share({ text });
      if (mounted(root)) message(root, `<b>Listo.</b> Mándasela por privado a ${ORGANIZERS}.`, 'ok');
    } catch (err) {
      if (err?.name !== 'AbortError' && mounted(root)) message(root, 'No se pudo compartir: usa «Copiar apuesta».', 'bad');
    }
  });
}

/* open: bets already imported, without points until the deadline */
function receivedCard(bet, players, duels) {
  const rows = bet.ranking.map((key, i) => `<li class="pk-brow" style="--c:${colorOf(key, players.findIndex(p => p.key === key))}">
      <span class="pk-pos num">${i + 1}</span><b>${nameLink(players, key)}</b></li>`).join('');
  const duelRows = duels.map(du => `<li><span>${esc(du.label)}: <b>${nameLink(players, bet.duels?.[du.id])}</b></span></li>`).join('');
  return `<article class="pk-bet">
      <header class="pk-bet-head"><h3>${esc(bet.label)}</h3></header>
      <ol class="pk-blist">${rows}</ol>
      <ul class="pk-bextra">
        <li><span>Último: <b>${nameLink(players, bet.last)}</b></span></li>
        ${duelRows}
      </ul>
      <p class="pk-bmeta">Apostó el ${esc(fmtShort.format(Date.parse(bet.votedAt)))}</p>
    </article>`;
}

function receivedHtml(bets, players, duels) {
  if (!bets.length) return '';
  const sorted = [...bets].sort((a, b) => Date.parse(a.votedAt) - Date.parse(b.votedAt));
  return `<section class="block" aria-labelledby="pk-recv-h">
      <div class="block-head"><h2 id="pk-recv-h">Apuestas recibidas (${bets.length})</h2>
        <p class="hint">Las que ya han cargado los organizadores. Los puntos empiezan a contar al cerrar las apuestas.</p></div>
      <div class="pk-bets">${sorted.map(b => receivedCard(b, players, duels)).join('')}</div>
    </section>`;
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
        <span class="pk-pos num">${r.pos}</span><b>${nameLink(players, r.key)}</b>
        <small>${esc(where)}</small>${mark(r.pts, pending)}</li>`;
  }).join('');
  const lastPending = !s.last.actual;
  const duelRows = s.duels.map(r => {
    const vals = r.m && r.va != null && r.vb != null ? ` (${r.m.fmt(r.va)} / ${r.m.fmt(r.vb)})` : '';
    const res = !r.winner ? '' : (r.winner === 'tie' ? 'empate' : `va ${nameOf(players, r.winner)}`) + vals;
    return `<li><span>${esc(r.duel.label)}: <b>${nameLink(players, r.pick)}</b> <small>${esc(res)}</small></span>${mark(r.pts, !r.winner)}</li>`;
  }).join('');
  return `<article class="pk-bet">
      <header class="pk-bet-head"><span class="pk-rank num">${i + 1}</span><h3>${esc(bet.label)}</h3>
        <span class="pk-total num">${s.total}<small> pts</small></span></header>
      <ol class="pk-blist">${rows}</ol>
      <ul class="pk-bextra">
        <li><span>Último: <b>${nameLink(players, bet.last)}</b></span>${mark(s.last.pts, lastPending)}</li>
        ${duelRows}
      </ul>
      <p class="pk-bmeta">Apostó el ${esc(fmtShort.format(Date.parse(bet.votedAt)))}</p>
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
        <span class="pk-pos num">${i + 1}</span><b>${nameLink(players, k)}</b><small>${esc(rankName(viewPlayer(k)?.rank))}</small></li>`).join('')}</ol>
      <p class="hint">Último ahora: <b>${v.lastPlace ? nameLink(players, String(v.lastPlace.key).toLowerCase()) : 'sin decidir'}</b></p></div>` : '';
  root.innerHTML = `<section class="block" aria-labelledby="pk-h">
      ${head('Pickem', hint)}
      ${bets.length ? `<div class="table-scroll"><table class="board pk-board">
        <thead><tr><th>#</th><th>Quién</th><th class="r">Puntos</th><th><span class="sr-only">Barra</span></th>
          <th class="r hide-sm">Orden</th><th class="r hide-sm">Último</th><th class="r hide-sm">Duelos</th></tr></thead>
        <tbody>${board}</tbody></table></div>` : '<p class="empty">Nadie llegó a apostar.</p>'}
    </section>
    ${bets.length ? `<section class="block" aria-labelledby="pk-bets-h">
      <div class="block-head"><h2 id="pk-bets-h">Las apuestas</h2><p class="hint">Lo que apostó cada uno, con lo que va sumando.</p></div>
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
  if (model.mode === 'waiting') return renderWaiting(root);
  if (model.mode === 'open') return renderOpen(root);
  return renderClosed(root);
}

export const pickemPage = {
  title: 'Pickem',
  mount(root) {
    const mine = ++gen;
    model = { mode: 'loading' };
    ranking = [];
    touched = false;
    render(root);
    fetchModel()
      .then(m => { if (mine === gen && mounted(root)) { model = m; render(root); } })
      .catch(e => { if (mine === gen && mounted(root)) { model = { mode: 'error', error: e }; render(root); } });
  },
  // Called after every data load and once a minute: never repaint the form (it would lose the input).
  update(root) {
    if (!model) return;
    if (model.mode === 'closed') return renderClosed(root);
    const count = root.querySelector('#pk-count');
    if (count) count.innerHTML = countdown(model.closesAt);
    if (model.mode === 'open' && Date.now() >= model.closesAt && model.source !== 'demo') return this.mount(root);
    if (model.mode === 'open') {
      // Until the voter touches it, the order starts from the current standings (they may arrive later).
      const list = root.querySelector('#pk-order');
      const order = currentOrder(model.data.players || []);
      if (list && !touched && order && order.join() !== ranking.join()) {
        ranking = order;
        list.innerHTML = orderRows(model.data.players || []);
      }
      // Fill the "N.º ahora" subtitles once the standings arrive.
      root.querySelectorAll('.pk-row').forEach(li => {
        const small = li.querySelector('.pk-who small');
        if (small) small.textContent = rankLine(li.dataset.key);
      });
    }
  },
  unmount() { gen++; },
};
