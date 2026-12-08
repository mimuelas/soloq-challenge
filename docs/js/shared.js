// Shared helpers for every page: constants, formatting, rank maths, Data Dragon images,
// the derived view of state.json and the data store (load, ?demo, periodic refresh hooks).

/* ---------- constantes ---------- */
export const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
export const TIER_ES = {
  IRON: 'Hierro', BRONZE: 'Bronce', SILVER: 'Plata', GOLD: 'Oro', PLATINUM: 'Platino', EMERALD: 'Esmeralda',
  DIAMOND: 'Diamante', MASTER: 'Maestro', GRANDMASTER: 'Gran Maestro', CHALLENGER: 'Aspirante',
};
export const TIER_SHORT = { IRON: 'Hierro', BRONZE: 'Bronce', SILVER: 'Plata', GOLD: 'Oro', PLATINUM: 'Plat', EMERALD: 'Esme', DIAMOND: 'Diam' };
export const DIVS = ['IV', 'III', 'II', 'I'];
export const MASTER_FLOOR = 2800; // 7 ligas x 400 puntos
export const POS_ES = { TOP: 'Top', JUNGLE: 'Jungla', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
export const MULTI_ES = { 2: 'Doble', 3: 'Triple', 4: 'Cuádruple', 5: 'Pentakill' };
export const DDRAGON = 'https://ddragon.leagueoflegends.com';
export const DEMO = new URLSearchParams(location.search).has('demo');
export const REFRESH_MS = 5 * 60 * 1000;
export const MIN_GAMES = 5;
// LP medios por partida mientras no haya lecturas suficientes para medirlos en cada jugador.
const DEFAULT_GAIN = 24;
const DEFAULT_LOSS = 22;

/* ---------- utilidades ---------- */
export const $ = (s, r = document) => r.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sum = (arr, k) => arr.reduce((s, x) => s + (Number(x[k]) || 0), 0);
export const pct = x => `${Math.round(x * 100)}%`;
export const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);
export const dirOf = n => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
export const fmtDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
export const fmtDateTime = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 0) return 'ahora';
  if (s < 60) return 'ahora mismo';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'ayer' : `hace ${d} días`;
}

// Link to a player's page; the key is the lowercase Riot ID, which contains '#'.
export const playerHref = p => `#/jugador/${encodeURIComponent(p.key || '')}`;

/* ---------- rangos ---------- */
export function tierIdx(t) { return TIERS.indexOf(String(t || '').toUpperCase()); }

// Escala lineal: Hierro IV 0 LP = 0, cada división 100, cada liga 400; Master+ = 2800 + LP.
export function score(r) {
  if (!r) return null;
  const t = tierIdx(r.tier);
  if (t < 0) return null;
  const lp = Number(r.lp) || 0;
  if (t >= 7) return MASTER_FLOOR + lp;
  return t * 400 + Math.max(0, DIVS.indexOf(r.division)) * 100 + lp;
}
export function rankName(r) {
  if (!r) return 'Sin clasificar';
  return tierIdx(r.tier) >= 7 ? TIER_ES[r.tier] : `${TIER_ES[r.tier]} ${r.division}`;
}
export function rankFull(r) { return r ? `${rankName(r)} · ${r.lp} LP` : 'Sin clasificar'; }
export function scoreName(s) {
  if (s >= MASTER_FLOOR) return `Master+ · ${s - MASTER_FLOOR} LP`;
  const t = Math.floor(s / 400), d = Math.floor((s % 400) / 100);
  return `${TIER_ES[TIERS[t]]} ${DIVS[d]} · ${s % 100} LP`;
}
function rankFromScore(s) {
  if (s >= MASTER_FLOOR) return { tier: 'MASTER', division: 'I', lp: s - MASTER_FLOOR };
  return { tier: TIERS[Math.floor(s / 400)], division: DIVS[Math.floor((s % 400) / 100)], lp: s % 100 };
}
export function tierAt(s) { return s >= MASTER_FLOOR ? 'MASTER' : TIERS[Math.floor(s / 400)]; }
export function tierClass(t) { const i = tierIdx(t); return 't-' + (i >= 0 ? TIERS[i].toLowerCase() : 'none'); }

/* ---------- data store ---------- */
export const store = { state: null, view: null, ddVersion: null, error: null };
const champ = { ids: {}, names: {}, loaded: false };
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function notify() { for (const fn of listeners) fn(store); }

// Rebuilds the derived view (time-dependent: countdown, "hace X min") and repaints.
export function recompute() {
  if (store.state) store.view = buildView(store.state);
  notify();
}

/* ---------- imágenes de Data Dragon ---------- */
function champId(name) {
  const k = String(name || '').toLowerCase();
  return champ.ids[k] || (k === 'fiddlesticks' ? 'Fiddlesticks' : name);
}
export function champName(name) { return champ.names[String(name || '').toLowerCase()] || name; }
export function champImg(name, cls = 'champ') {
  if (!store.ddVersion || !name) return `<span class="${cls}"></span>`;
  return `<img class="${cls}" src="${DDRAGON}/cdn/${esc(store.ddVersion)}/img/champion/${esc(champId(name))}.png" alt="${esc(champName(name))}" loading="lazy" width="42" height="42">`;
}
export function avatar(p, cls = '', style = '') {
  const initials = esc((p.name || '?').trim().slice(0, 2).toUpperCase());
  const img = store.ddVersion && p.profileIconId != null
    ? `<img src="${DDRAGON}/cdn/${esc(store.ddVersion)}/img/profileicon/${esc(p.profileIconId)}.png" alt="" loading="lazy">`
    : '';
  return `<span class="avatar ${cls}" style="--c:${p.color};${style}">${initials}${img}</span>`;
}
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement) e.target.classList.add('broken');
}, true);

/* ---------- cálculo ---------- */
// LP medios por victoria y por derrota de un jugador. Riot no da los LP de cada partida, así que
// se miden entre lecturas consecutivas en las que solo cambió el contador de victorias o el de derrotas.
function lpRates(history) {
  const win = [], loss = [];
  for (let i = 1; i < history.length; i++) {
    const a = history[i - 1], b = history[i];
    const sa = score(a), sb = score(b);
    if (sa == null || sb == null) continue;
    const dw = (b.wins ?? 0) - (a.wins ?? 0), dl = (b.losses ?? 0) - (a.losses ?? 0), d = sb - sa;
    if (dw > 0 && dl === 0 && d > 0 && d / dw <= 60) for (let k = 0; k < dw; k++) win.push(d / dw);
    else if (dl > 0 && dw === 0 && d < 0 && -d / dl <= 60) for (let k = 0; k < dl; k++) loss.push(-d / dl);
  }
  const avg = arr => Math.round(arr.reduce((s, x) => s + x, 0) / arr.length);
  return {
    gain: win.length ? avg(win) : DEFAULT_GAIN,
    loss: loss.length ? avg(loss) : DEFAULT_LOSS,
    winSamples: win.length,
    lossSamples: loss.length,
  };
}

// Rango al empezar el reto. Es exacto si hay una lectura anterior al inicio o un startRank en config.json.
// Si no, se parte de la primera lectura y se deshacen las partidas jugadas antes con los LP medios del jugador.
function baseline(p, start, games, rates) {
  if (p.startRank && score(p.startRank) != null) return { score: score(p.startRank), rank: p.startRank, exact: true, prior: [] };
  const hs = (p.history || []).filter(h => score(h) != null);
  const before = hs.filter(h => Date.parse(h.t) <= start);
  if (before.length) {
    const h = before[before.length - 1];
    return { score: score(h), rank: h, exact: true, prior: [] };
  }
  // Empezo sin rango: su punto de partida es el rango con el que se clasifico.
  if (p.unrankedAt && hs.length && Date.parse(hs[0].t) > Date.parse(p.unrankedAt)) {
    return { score: score(hs[0]), rank: hs[0], exact: true, prior: [], placed: Date.parse(hs[0].t) };
  }
  const anchor = hs[0] || (score(p.rank) != null ? { ...p.rank, t: new Date().toISOString() } : null);
  if (!anchor) return null;
  const prior = games.filter(g => g.end < Date.parse(anchor.t));
  if (!prior.length) return { score: score(anchor), rank: anchor, exact: true, prior };
  const net = prior.reduce((n, g) => n + (g.win ? rates.gain : -rates.loss), 0);
  const s = Math.max(0, score(anchor) - net);
  return { score: s, rank: rankFromScore(s), exact: false, prior };
}

function streaks(games) {
  let bestW = 0, bestL = 0, run = 0, prev = null;
  for (const g of games) {
    run = g.win === prev ? run + 1 : 1;
    prev = g.win;
    if (g.win) bestW = Math.max(bestW, run); else bestL = Math.max(bestL, run);
  }
  return { bestW, bestL, current: games.length ? { win: prev, n: run } : null };
}

function series(p, start, end, now) {
  const until = Math.min(now, end);
  if (!(until > start)) return [];
  const pts = [];
  if (p.base && !p.base.placed) {
    pts.push({ t: start, s: p.base.score, est: !p.base.exact });
    let s = p.base.score;
    for (const g of p.base.prior) {
      s += g.win ? p.rates.gain : -p.rates.loss;
      pts.push({ t: g.end, s, est: true });
    }
  }
  for (const h of p.history || []) {
    const t = Date.parse(h.t), s = score(h);
    if (s == null || t <= start || t > until) continue;
    pts.push({ t, s });
  }
  if (p.current != null) pts.push({ t: until, s: p.current });
  return pts;
}

export function champStats(games) {
  const m = new Map();
  for (const g of games) {
    const c = m.get(g.champion) || { champion: g.champion, games: 0, wins: 0, k: 0, d: 0, a: 0 };
    c.games++; if (g.win) c.wins++;
    c.k += g.kills; c.d += g.deaths; c.a += g.assists;
    m.set(g.champion, c);
  }
  return [...m.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
}

export function buildView(st) {
  const ch = st.challenge || {};
  const start = Date.parse(ch.start), end = Date.parse(ch.end), now = Date.now();
  const players = (st.players || []).map((p, i) => {
    const all = (p.matches || []).filter(m => m.end >= start && m.end <= end).sort((a, b) => a.end - b.end);
    const games = all.filter(m => !m.remake);
    const wins = games.filter(m => m.win).length;
    const k = sum(games, 'kills'), d = sum(games, 'deaths'), a = sum(games, 'assists');
    const minutes = sum(games, 'duration') / 60;
    const rates = lpRates(p.history || []);
    const current = score(p.rank);
    const base = baseline(p, start, games, rates);
    const out = {
      ...p, idx: i, color: `var(--p${i % 8})`, all, games, wins, losses: games.length - wins,
      wr: games.length ? wins / games.length : null,
      kda: games.length ? (k + a) / Math.max(1, d) : null,
      avg: games.length ? { k: k / games.length, d: d / games.length, a: a / games.length } : null,
      csm: minutes ? sum(games, 'cs') / minutes : null,
      vpm: minutes ? sum(games, 'vision') / minutes : null,
      dpm: minutes ? sum(games, 'damage') / minutes : null,
      streak: streaks(games),
      rates, current, base,
      delta: current != null && base ? current - base.score : null,
      deltaEst: !!base && !base.exact,
      baseLabel: !base ? '' : base.placed ? 'Inicio (al clasificarse)' : base.exact ? 'Inicio' : 'Inicio estimado',
      last: all.length ? all[all.length - 1].end : null,
    };
    out.series = series(out, start, end, now);
    return out;
  });
  const order = [...players].sort((x, y) => (y.current ?? -1) - (x.current ?? -1) || y.wins - x.wins || x.idx - y.idx);
  order.forEach((p, i) => { p.pos = p.current != null ? i + 1 : null; });
  // Last place of the standings: the lowest ranked player, once at least two have a rank.
  const ranked = order.filter(p => p.pos != null);
  const lastPlace = ranked.length >= 2 ? ranked[ranked.length - 1] : null;
  const byMatch = new Map();
  for (const p of players) {
    for (const m of p.all) {
      if (!byMatch.has(m.id)) byMatch.set(m.id, []);
      byMatch.get(m.id).push({ p, team: m.team });
    }
  }
  return { challenge: ch, start, end, now, players, order, lastPlace, byMatch };
}

/* ---------- carga ---------- */
// En modo demo se desplazan las fechas para que el ejemplo parezca de hoy.
function shiftDemo(st) {
  const ref = Date.parse(st.meta?.updatedAt);
  if (!Number.isFinite(ref)) return st;
  const shift = Date.now() - 7 * 60e3 - ref;
  const move = s => new Date(Date.parse(s) + shift).toISOString();
  st.meta.updatedAt = move(st.meta.updatedAt);
  st.challenge.start = move(st.challenge.start);
  st.challenge.end = move(st.challenge.end);
  for (const p of st.players) {
    for (const h of p.history || []) h.t = move(h.t);
    for (const m of p.matches || []) m.end += shift;
  }
  return st;
}

async function loadChampions() {
  if (!store.ddVersion || champ.loaded) return;
  try {
    const res = await fetch(`${DDRAGON}/cdn/${store.ddVersion}/data/es_ES/champion.json`);
    if (!res.ok) return;
    const json = await res.json();
    for (const c of Object.values(json.data || {})) {
      champ.ids[c.id.toLowerCase()] = c.id;
      champ.names[c.id.toLowerCase()] = c.name;
    }
    champ.loaded = true;
    recompute();
  } catch { /* se quedan los nombres internos */ }
}

export const dataFile = () => (DEMO ? 'demo' : 'state');

// Reads state.json (or demo.json with ?demo). On the first failed load the error is kept
// in store.error so pages can explain it; later failures keep the last good data.
export async function load(first) {
  const file = dataFile();
  try {
    const res = await fetch(`data/${file}.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let st = await res.json();
    if (DEMO) st = shiftDemo(st);
    store.state = st;
    store.error = null;
  } catch (e) {
    if (first) { store.error = e; notify(); }
    return;
  }
  if (!store.ddVersion) {
    store.ddVersion = store.state.meta?.ddragonVersion || null;
    if (!store.ddVersion) {
      try { store.ddVersion = (await (await fetch(`${DDRAGON}/api/versions.json`)).json())[0]; } catch { /* sin iconos */ }
    }
  }
  recompute();
  loadChampions();
}

// Static JSON next to the page (rules.json and future files), cached per session.
const jsonCache = new Map();
export function loadJson(name) {
  if (!jsonCache.has(name)) {
    jsonCache.set(name, fetch(`data/${name}.json?t=${Date.now()}`, { cache: 'no-store' }).then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }).catch(e => { jsonCache.delete(name); throw e; }));
  }
  return jsonCache.get(name);
}
