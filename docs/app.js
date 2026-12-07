'use strict';

/* ---------- constantes ---------- */
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const TIER_ES = {
  IRON: 'Hierro', BRONZE: 'Bronce', SILVER: 'Plata', GOLD: 'Oro', PLATINUM: 'Platino', EMERALD: 'Esmeralda',
  DIAMOND: 'Diamante', MASTER: 'Maestro', GRANDMASTER: 'Gran Maestro', CHALLENGER: 'Aspirante',
};
const TIER_SHORT = { IRON: 'Hierro', BRONZE: 'Bronce', SILVER: 'Plata', GOLD: 'Oro', PLATINUM: 'Plat', EMERALD: 'Esme', DIAMOND: 'Diam' };
const DIVS = ['IV', 'III', 'II', 'I'];
const MASTER_FLOOR = 2800; // 7 ligas x 400 puntos
const POS_ES = { TOP: 'Top', JUNGLE: 'Jungla', MIDDLE: 'Mid', BOTTOM: 'ADC', UTILITY: 'Support' };
const MULTI_ES = { 2: 'Doble', 3: 'Triple', 4: 'Cuádruple', 5: 'Pentakill' };
const DDRAGON = 'https://ddragon.leagueoflegends.com';
const DEMO = new URLSearchParams(location.search).has('demo');
const REFRESH_MS = 5 * 60 * 1000;
const MIN_GAMES = 5;
// LP medios por partida mientras no haya lecturas suficientes para medirlos en cada jugador.
const DEFAULT_GAIN = 24;
const DEFAULT_LOSS = 22;

let state = null;
let view = null;
let ddVersion = null;
const champ = { ids: {}, names: {}, loaded: false };
let recentLimit = 15;
let chartWidth = 0;

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = (arr, k) => arr.reduce((s, x) => s + (Number(x[k]) || 0), 0);
const pct = x => `${Math.round(x * 100)}%`;
const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);
const dirOf = n => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
const fmtDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
const fmtDateTime = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 0) return 'ahora';
  if (s < 60) return 'ahora mismo';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'ayer' : `hace ${d} días`;
}

/* ---------- rangos ---------- */
function tierIdx(t) { return TIERS.indexOf(String(t || '').toUpperCase()); }

// Escala lineal: Hierro IV 0 LP = 0, cada división 100, cada liga 400; Master+ = 2800 + LP.
function score(r) {
  if (!r) return null;
  const t = tierIdx(r.tier);
  if (t < 0) return null;
  const lp = Number(r.lp) || 0;
  if (t >= 7) return MASTER_FLOOR + lp;
  return t * 400 + Math.max(0, DIVS.indexOf(r.division)) * 100 + lp;
}
function rankName(r) {
  if (!r) return 'Sin clasificar';
  return tierIdx(r.tier) >= 7 ? TIER_ES[r.tier] : `${TIER_ES[r.tier]} ${r.division}`;
}
function rankFull(r) { return r ? `${rankName(r)} · ${r.lp} LP` : 'Sin clasificar'; }
function scoreName(s) {
  if (s >= MASTER_FLOOR) return `Master+ · ${s - MASTER_FLOOR} LP`;
  const t = Math.floor(s / 400), d = Math.floor((s % 400) / 100);
  return `${TIER_ES[TIERS[t]]} ${DIVS[d]} · ${s % 100} LP`;
}
function rankFromScore(s) {
  if (s >= MASTER_FLOOR) return { tier: 'MASTER', division: 'I', lp: s - MASTER_FLOOR };
  return { tier: TIERS[Math.floor(s / 400)], division: DIVS[Math.floor((s % 400) / 100)], lp: s % 100 };
}
function tierAt(s) { return s >= MASTER_FLOOR ? 'MASTER' : TIERS[Math.floor(s / 400)]; }
function tierClass(t) { const i = tierIdx(t); return 't-' + (i >= 0 ? TIERS[i].toLowerCase() : 'none'); }

/* ---------- imágenes de Data Dragon ---------- */
function champId(name) {
  const k = String(name || '').toLowerCase();
  return champ.ids[k] || (k === 'fiddlesticks' ? 'Fiddlesticks' : name);
}
function champName(name) { return champ.names[String(name || '').toLowerCase()] || name; }
function champImg(name, cls = 'champ') {
  if (!ddVersion || !name) return `<span class="${cls}"></span>`;
  return `<img class="${cls}" src="${DDRAGON}/cdn/${esc(ddVersion)}/img/champion/${esc(champId(name))}.png" alt="${esc(champName(name))}" loading="lazy" width="42" height="42">`;
}
function avatar(p, cls = '', style = '') {
  const initials = esc((p.name || '?').trim().slice(0, 2).toUpperCase());
  const img = ddVersion && p.profileIconId != null
    ? `<img src="${DDRAGON}/cdn/${esc(ddVersion)}/img/profileicon/${esc(p.profileIconId)}.png" alt="" loading="lazy">`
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

function champStats(games) {
  const m = new Map();
  for (const g of games) {
    const c = m.get(g.champion) || { champion: g.champion, games: 0, wins: 0, k: 0, d: 0, a: 0 };
    c.games++; if (g.win) c.wins++;
    c.k += g.kills; c.d += g.deaths; c.a += g.assists;
    m.set(g.champion, c);
  }
  return [...m.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
}

function buildView(st) {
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
  const byMatch = new Map();
  for (const p of players) {
    for (const m of p.all) {
      if (!byMatch.has(m.id)) byMatch.set(m.id, []);
      byMatch.get(m.id).push({ p, team: m.team });
    }
  }
  return { challenge: ch, start, end, now, players, order, byMatch };
}

/* ---------- cabecera ---------- */
function renderHeader(v) {
  const ch = v.challenge;
  const name = ch.name || 'SoloQ Challenge';
  $('#title').textContent = name;
  document.title = DEMO ? `${name} (demo)` : name;
  const n = v.players.length;
  $('#subtitle').textContent = Number.isFinite(v.start) && Number.isFinite(v.end)
    ? `${ch.server || ''} · ${fmtDate.format(v.start)} → ${fmtDate.format(v.end)} · ${n} ${n === 1 ? 'jugador' : 'jugadores'}`
    : 'Reto sin configurar';
  renderClock(v);
}

function renderClock(v) {
  const clock = $('#clock'), tl = $('#timeline');
  if (!Number.isFinite(v.start) || !Number.isFinite(v.end)) { clock.innerHTML = ''; tl.innerHTML = ''; return; }
  const now = Date.now();
  let label = null, left = 0;
  if (now < v.start) { label = 'Empieza en'; left = v.start - now; }
  else if (now < v.end) { label = 'Quedan'; left = v.end - now; }
  if (label) {
    const s = Math.floor(left / 1000);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    clock.innerHTML = `<div class="clock-label">${label}</div>
      <div class="clock-digits"><span>${d}<small>d</small></span><span>${String(h).padStart(2, '0')}<small>h</small></span><span>${String(m).padStart(2, '0')}<small>min</small></span></div>`;
  } else {
    const winner = v.order.find(p => p.current != null);
    clock.innerHTML = `<div class="clock-label">Reto terminado</div><div class="clock-winner">${winner ? 'Gana ' + esc(winner.name) : 'Sin ganador'}</div>`;
  }
  const total = v.end - v.start;
  const done = Math.min(Math.max(now - v.start, 0), total);
  const days = Math.max(1, Math.round(total / 864e5));
  const day = Math.min(days, Math.floor((now - v.start) / 864e5) + 1);
  const dayTxt = now < v.start ? `Empieza el <b>${esc(fmtDateTime.format(v.start))}</b>`
    : now >= v.end ? `${days} días de reto` : `Día <b>${day}</b> de ${days}`;
  const p = total > 0 ? done / total * 100 : 0;
  tl.innerHTML = `<div class="tl-bar" role="progressbar" aria-label="Tiempo transcurrido del reto" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p)}"><div class="tl-fill" style="width:${p.toFixed(2)}%"></div></div>
    <div class="tl-labels"><span>${dayTxt}</span><span>Fin: <b>${esc(fmtDateTime.format(v.end))}</b></span></div>`;
}

function renderBanner(st, v) {
  const b = $('#banner');
  const meta = st.meta || {};
  const parts = [];
  let cls = 'info';
  if (DEMO) parts.push('<p><b>Modo demo.</b> Jugadores y partidas inventados para ver cómo queda la web. <a href="./">Ver los datos reales</a></p>');
  if (meta.status === 'key_error' || meta.status === 'no_key') {
    cls = 'warn';
    parts.push(`<p><b>Los datos están parados.</b> ${esc(meta.message || 'La API key de Riot no funciona.')}</p>`);
  }
  const errs = v.players.filter(p => p.error);
  if (errs.length) {
    cls = 'warn';
    parts.push(`<p>No se pudo actualizar a ${errs.length === 1 ? 'un jugador' : errs.length + ' jugadores'}:</p>
      <ul>${errs.map(p => `<li><b>${esc(p.name)}</b>: ${esc(p.error)}</li>`).join('')}</ul>`);
  }
  b.className = 'banner ' + cls;
  b.innerHTML = parts.join('');
  b.hidden = !parts.length;
}

/* ---------- la escalada ---------- */
function renderRace(v) {
  const box = $('#race');
  const pts = v.order.flatMap(p => [p.current, p.base?.score]).filter(s => s != null);
  if (!pts.length) {
    box.innerHTML = '<p class="empty">Todavía nadie tiene rango en soloQ. En cuanto alguien termine sus partidas de clasificación aparecerá aquí.</p>';
    return;
  }
  const lo = Math.max(0, Math.floor((Math.min(...pts) - 60) / 400) * 400);
  let hi = Math.max(...pts) + 60;
  hi = hi > MASTER_FLOOR ? Math.ceil(hi / 100) * 100 : Math.ceil(hi / 400) * 400;
  if (hi - lo < 800) hi = lo + 800;
  const X = s => ((s - lo) / (hi - lo)) * 100;

  const bands = [];
  for (let s = lo; s < hi; s += 400) {
    if (s >= MASTER_FLOOR) { bands.push({ from: s, to: hi, tier: 'MASTER', label: 'Master+' }); break; }
    const tier = TIERS[s / 400];
    bands.push({ from: s, to: Math.min(s + 400, hi), tier, label: TIER_ES[tier] });
  }
  let ticks = '';
  for (let s = lo + 100; s < Math.min(hi, MASTER_FLOOR); s += 100) {
    if (s % 400) ticks += `<span class="tick" style="left:${X(s)}%"></span>`;
  }
  const track = `<div class="bands">${bands.map(b => `<div class="band ${tierClass(b.tier)}" style="left:${X(b.from)}%;width:${X(b.to) - X(b.from)}%"></div>`).join('')}${ticks}</div>`;
  const axis = `<div class="race-axis" aria-hidden="true"><div></div><div class="axis-track">${bands.map(b =>
    `<span class="axis-label ${tierClass(b.tier)}" style="left:${X(b.from)}%;width:${X(b.to) - X(b.from)}%">${esc(b.label)}</span>`).join('')}</div></div>`;

  const lanes = v.order.map(p => {
    const who = `<div class="lane-who">${avatar(p)}<div><span class="lane-name">${p.pos ? p.pos + '. ' : ''}${esc(p.name)}</span><span class="lane-rank">${esc(rankFull(p.rank))}</span></div></div>`;
    if (p.current == null) {
      const note = p.error ? esc(p.error) : 'Sin clasificar: jugando partidas de clasificación';
      return `<div class="lane">${who}<div class="lane-track">${track}<div class="lane-note">${note}</div></div></div>`;
    }
    const x = X(p.current);
    const b = p.base ? X(p.base.score) : x;
    const dir = p.delta == null ? 'flat' : dirOf(p.delta);
    const bar = `<div class="lane-bar ${dir}" style="left:${Math.min(x, b)}%;width:${Math.abs(x - b)}%;--c:${p.color}"></div>`;
    const approx = p.deltaEst ? '≈' : '';
    const startMark = p.base ? `<div class="lane-start${p.deltaEst ? ' est' : ''}" style="left:${b}%" title="${p.baseLabel}: ${esc(rankFull(p.base.rank))}"></div>` : '';
    const onRight = dir === 'down' ? x < 22 : x <= 78;
    const tag = p.delta == null ? '' : `<span class="lane-tag ${dir} ${onRight ? '' : 'left'}" style="left:calc(${x}% ${onRight ? '+' : '-'} 24px)">${approx}${sign(p.delta)} LP</span>`;
    const label = `${p.name}: ${rankFull(p.rank)}${p.delta != null ? `, ${p.deltaEst ? 'unos ' : ''}${sign(p.delta)} LP desde el inicio` : ''}`;
    return `<div class="lane">${who}<div class="lane-track" role="img" aria-label="${esc(label)}">${track}${bar}${startMark}${avatar(p, '', `left:${x}%`)}${tag}</div></div>`;
  }).join('');
  box.innerHTML = axis + lanes;
}

/* ---------- clasificación ---------- */
function renderBoard(v) {
  const rows = v.order.map(p => {
    const r = p.rank;
    const rankCell = r
      ? `<span class="nowrap"><span class="tier-badge ${tierClass(r.tier)}">${esc(rankName(r))}</span><span class="lp">${r.lp} LP</span></span>
         <div class="lp-bar ${tierClass(r.tier)}"><span style="width:${tierIdx(r.tier) >= 7 ? 100 : Math.min(100, r.lp)}%"></span></div>`
      : '<span class="muted">Sin clasificar</span>';
    const delta = p.delta == null ? '<span class="muted">—</span>'
      : `<span class="big ${dirOf(p.delta)}" title="${p.baseLabel}: ${esc(rankFull(p.base.rank))}">${p.deltaEst ? '≈' : ''}${sign(p.delta)}</span>`;
    const st = p.streak.current;
    const streak = st && st.n >= 2
      ? `<span class="chip ${st.win ? 'win' : 'loss'}" title="${st.n} ${st.win ? 'victorias' : 'derrotas'} seguidas">${st.n}${st.win ? 'V' : 'D'}</span>`
      : '<span class="muted">—</span>';
    return `<tr class="${p.pos === 1 ? 'leader' : ''}">
      <td class="pos">${p.pos ?? '—'}</td>
      <td><div class="who">${avatar(p)}<div><b>${esc(p.name)}</b><small>${esc(p.riotId)}</small>${p.error ? `<div class="err">${esc(p.error)}</div>` : ''}</div></div></td>
      <td>${rankCell}</td>
      <td class="r">${delta}</td>
      <td class="r">${p.games.length ? `${p.wins}V ${p.losses}D` : '<span class="muted">0</span>'}</td>
      <td class="r">${p.wr != null ? pct(p.wr) : '—'}</td>
      <td class="r">${p.kda != null ? p.kda.toFixed(2) : '—'}</td>
      <td>${streak}</td>
      <td class="muted">${p.last ? esc(ago(p.last)) : '—'}</td>
    </tr>`;
  }).join('');
  $('#board').innerHTML = `<thead><tr><th>#</th><th>Jugador</th><th>Rango</th><th class="r">LP vs inicio</th><th class="r">Partidas</th><th class="r">Winrate</th><th class="r">KDA</th><th>Racha</th><th>Última</th></tr></thead><tbody>${rows}</tbody>`;
  const note = $('#board-note');
  note.hidden = !v.players.some(p => p.deltaEst);
  note.textContent = '≈ LP estimados. Riot no da los LP de cada partida, así que el rango de inicio se calcula deshaciendo las partidas jugadas antes del primer registro con los LP que suele ganar y perder cada jugador. Se afina solo a medida que jugáis.';
}

/* ---------- evolución ---------- */
function renderChart(v) {
  const box = $('#chart'), legend = $('#legend');
  const ps = v.order.filter(p => p.series.length);
  legend.innerHTML = ps.map(p => `<span class="legend-item" style="--c:${p.color}"><i></i>${esc(p.name)}</span>`).join('');
  const note = $('#chart-note');
  note.hidden = !ps.some(p => p.deltaEst);
  note.textContent = 'Tramo discontinuo: estimado con las victorias y derrotas de cada uno, porque aún no se registraba su rango.';
  if (!ps.length) {
    box.innerHTML = '<p class="empty">La gráfica aparece cuando empiece el reto y haya rangos registrados.</p>';
    return;
  }
  const W = Math.max(300, Math.floor(box.clientWidth || 800));
  chartWidth = W;
  const narrow = W < 560;
  const H = narrow ? 260 : 330;
  const m = { l: narrow ? 66 : 96, r: 12, t: 12, b: 30 };
  const t0 = v.start, t1 = v.end;
  const vals = ps.flatMap(p => p.series.map(x => x.s));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(40, (hi - lo) * 0.1);
  lo = Math.max(0, Math.floor((lo - pad) / 100) * 100);
  hi = Math.ceil((hi + pad) / 100) * 100;
  const range = hi - lo;
  const X = t => m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r);
  const Y = s => m.t + (1 - (s - lo) / range) * (H - m.t - m.b);
  const names = narrow ? TIER_SHORT : TIER_ES;
  const out = [];

  for (let s = Math.floor(lo / 400) * 400; s < hi; s += 400) {
    const a = Math.max(s, lo), b = s >= MASTER_FLOOR ? hi : Math.min(s + 400, hi);
    out.push(`<rect class="g-band ${tierClass(tierAt(s))}" x="${m.l}" y="${Y(b)}" width="${W - m.l - m.r}" height="${Y(a) - Y(b)}" style="fill:var(--tier)"/>`);
    if (s >= MASTER_FLOOR) break;
  }
  const nowX = X(Math.min(Math.max(v.now, t0), t1));
  if (v.now < t1) {
    out.push(`<rect class="g-future" x="${nowX}" y="${m.t}" width="${W - m.r - nowX}" height="${H - m.t - m.b}"/>`);
    if (W - m.r - nowX > 90) out.push(`<text class="g-future-label" x="${(nowX + W - m.r) / 2}" y="${m.t + 18}" text-anchor="middle">Por jugar</text>`);
  }
  const step = range <= 1200 ? 100 : 400;
  for (let s = Math.ceil(lo / step) * step; s <= hi; s += step) {
    const major = s % 400 === 0 && s <= MASTER_FLOOR;
    let label = '';
    if (s >= MASTER_FLOOR) label = s === MASTER_FLOOR ? 'Master' : `M+${s - MASTER_FLOOR}`;
    else if (major) label = `${names[TIERS[s / 400]]} IV`;
    else if (range <= 900) label = `${names[TIERS[Math.floor(s / 400)]]} ${DIVS[(s % 400) / 100]}`;
    const y = Y(s);
    out.push(`<line class="g-grid${major ? ' major' : ''}" x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}"/>`);
    if (label) out.push(`<text class="g-label${major ? ' major' : ''}" x="${m.l - 8}" y="${y + 4}" text-anchor="end">${esc(label)}</text>`);
  }
  const n = narrow ? 3 : 6;
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    out.push(`<text class="g-label" x="${X(t)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n ? 'end' : 'middle'}">${esc(fmtDate.format(t))}</text>`);
  }
  if (v.now > t0 && v.now < t1) out.push(`<line class="g-now" x1="${nowX}" x2="${nowX}" y1="${m.t}" y2="${H - m.b}"/>`);
  const path = pts => pts.map((pt, i) => `${i ? 'L' : 'M'}${X(pt.t).toFixed(1)},${Y(pt.s).toFixed(1)}`).join('');
  for (const p of [...ps].reverse()) {
    const pts = p.series;
    const k = pts.reduce((lastEst, pt, i) => (pt.est ? i : lastEst), -1); // último punto estimado
    const solid = k >= 0 ? pts.slice(k + 1) : pts;
    const last = pts[pts.length - 1];
    if (k >= 0) out.push(`<path class="g-line est" d="${path(pts.slice(0, k + 2))}" style="stroke:${p.color}"/>`);
    if (solid.length >= 2) out.push(`<path class="g-line" d="${path(solid)}" style="stroke:${p.color}"/>`);
    out.push(`<circle class="g-dot" cx="${X(last.t).toFixed(1)}" cy="${Y(last.s).toFixed(1)}" r="5" style="fill:${p.color}"/>`);
  }
  out.push(`<line class="g-guide" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" visibility="hidden"/>`);
  out.push(`<rect class="g-hover" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`);
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Evolución del rango de cada jugador durante el reto">${out.join('')}</svg><div class="tip" hidden></div>`;

  const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), guide = svg.querySelector('.g-guide');
  const tMax = Math.min(v.now, t1);
  const hide = () => { tip.hidden = true; guide.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect();
    const px = (e.clientX - r.left) * (W / r.width);
    const t = t0 + ((px - m.l) / (W - m.l - m.r)) * (t1 - t0);
    if (t < t0 || t > tMax) { hide(); return; }
    const gx = X(t);
    guide.setAttribute('x1', gx); guide.setAttribute('x2', gx); guide.setAttribute('visibility', 'visible');
    const rows = ps.map(p => {
      let val = null, est = false;
      for (const pt of p.series) { if (pt.t <= t) { val = pt.s; est = !!pt.est; } else break; }
      return { p, val, est };
    }).filter(x => x.val != null).sort((a, b) => b.val - a.val);
    tip.innerHTML = `<div class="tip-date">${esc(fmtDateTime.format(t))}</div>` + rows.map(x =>
      `<div class="tip-row"><span class="dot" style="--c:${x.p.color}"></span><span>${esc(x.p.name)}</span><span>${x.est ? '≈ ' : ''}${esc(scoreName(x.val))}</span></div>`).join('');
    tip.hidden = false;
    const left = (gx / W) * r.width, tw = tip.offsetWidth;
    tip.style.left = `${left + 14 + tw > r.width ? Math.max(0, left - 14 - tw) : left + 14}px`;
  });
  svg.addEventListener('pointerleave', hide);
}

/* ---------- premios ---------- */
function renderAwards(v) {
  const cards = [];
  const add = (title, desc, p, value, extra = '') => cards.push({ title, desc, p, value, extra });
  const best = (arr, f) => arr.reduce((b, x) => (b == null || f(x) > f(b) ? x : b), null);
  const played = v.players.filter(p => p.games.length);

  if (played.length) {
    const g = best(played, p => p.games.length);
    add('El más viciado', 'Más partidas en el reto', g, `${g.games.length} ${g.games.length === 1 ? 'partida' : 'partidas'}`, `${g.wins}V ${g.losses}D`);
    const elig = played.filter(p => p.games.length >= MIN_GAMES);
    if (elig.length) {
      const w = best(elig, p => p.wr);
      add('Francotirador', `Mejor winrate (mín. ${MIN_GAMES} partidas)`, w, pct(w.wr), `${w.wins}V ${w.losses}D`);
      const k = best(elig, p => p.kda);
      add('Manos limpias', `Mejor KDA (mín. ${MIN_GAMES} partidas)`, k, k.kda.toFixed(2), `${k.avg.k.toFixed(1)} / ${k.avg.d.toFixed(1)} / ${k.avg.a.toFixed(1)} de media`);
      const f = best(elig.filter(p => p.csm != null), p => p.csm);
      if (f) add('Granjero', 'Más CS por minuto', f, `${f.csm.toFixed(1)} CS/min`);
      const e = best(elig.filter(p => p.vpm != null), p => p.vpm);
      if (e) add('Ojo de halcón', 'Más visión por minuto', e, `${e.vpm.toFixed(2)} /min`);
    }
    const ws = best(played, p => p.streak.bestW);
    if (ws.streak.bestW >= 2) add('Imparable', 'Racha de victorias más larga', ws, `${ws.streak.bestW} seguidas`);
    const ls = best(played, p => p.streak.bestL);
    if (ls.streak.bestL >= 2) add('Tilt máximo', 'Racha de derrotas más larga', ls, `${ls.streak.bestL} seguidas`);
  }
  const movers = v.players.filter(p => p.delta != null);
  if (movers.length) {
    const up = best(movers, p => p.delta);
    const fromTo = p => `${rankName(p.base.rank)} → ${rankName(p.rank)}${p.deltaEst ? ' (inicio estimado)' : ''}`;
    if (up.delta > 0) add('Ascensor', 'Más LP subidos desde el inicio', up, `${up.deltaEst ? '≈' : ''}+${up.delta} LP`, fromTo(up));
    const dn = best(movers, p => -p.delta);
    if (dn.delta < 0) add('En caída libre', 'Más LP perdidos desde el inicio', dn, `${dn.deltaEst ? '≈' : ''}${sign(dn.delta)} LP`, fromTo(dn));
  }
  const all = played.flatMap(p => p.games.map(g => ({ p, g })));
  if (all.length) {
    const line = x => `${champName(x.g.champion)} · ${x.g.kills}/${x.g.deaths}/${x.g.assists} · ${fmtDate.format(x.g.end)}`;
    const kk = best(all, x => x.g.kills);
    add('Carnicero', 'Más kills en una partida', kk.p, `${kk.g.kills} kills`, line(kk));
    const dd = best(all, x => x.g.deaths);
    add('Donante oficial', 'Más muertes en una partida', dd.p, `${dd.g.deaths} muertes`, line(dd));
    const mk = best(all, x => x.g.multikill || 0);
    if ((mk.g.multikill || 0) >= 3) add('Multikill', 'La mayor del reto', mk.p, MULTI_ES[Math.min(5, mk.g.multikill)], line(mk));
  }
  $('#awards').innerHTML = cards.length
    ? cards.map(c => `<article class="award"><h3>${esc(c.title)}</h3><p class="award-desc">${esc(c.desc)}</p>
        <div class="award-win">${avatar(c.p, 'sm')}<span>${esc(c.p.name)}</span></div>
        <div class="award-value">${esc(c.value)}</div>${c.extra ? `<p class="award-extra">${esc(c.extra)}</p>` : ''}</article>`).join('')
    : '<p class="empty">Los premios aparecen con las primeras partidas del reto.</p>';
}

/* ---------- últimas partidas ---------- */
function renderRecent(v) {
  const list = $('#recent');
  const games = v.players.flatMap(p => p.all.map(g => ({ p, g }))).sort((a, b) => b.g.end - a.g.end);
  if (!games.length) {
    list.innerHTML = '<li><p class="empty">Aún no hay partidas de soloQ dentro del reto.</p></li>';
    return;
  }
  // Una partida compartida aparece una vez por jugador; se marca con "con" o "contra".
  const rows = games.slice(0, recentLimit).map(({ p, g }) => {
    const cls = g.remake ? 'remake' : g.win ? 'win' : 'loss';
    const res = g.remake ? 'Remake' : g.win ? 'Victoria' : 'Derrota';
    const mates = (v.byMatch.get(g.id) || []).filter(x => x.p !== p)
      .map(x => `<span class="tag">${x.team === g.team ? 'con' : 'contra'} ${esc(x.p.name)}</span>`).join('');
    const kda = (g.kills + g.assists) / Math.max(1, g.deaths);
    const csm = g.duration ? g.cs / (g.duration / 60) : 0;
    return `<li class="game ${cls}">
      <span class="game-stripe"></span>
      ${champImg(g.champion)}
      <div class="game-main">
        <span class="game-line"><b style="--c:${p.color}">${esc(p.name)}</b> · ${esc(champName(g.champion))}${mates}</span>
        <span class="game-sub"><span class="res">${res}</span> · ${esc(POS_ES[g.position] || 'Sin rol')} · ${Math.round(g.duration / 60)} min<span class="show-sm"> · ${esc(ago(g.end))}</span></span>
      </div>
      <div class="game-stat">${g.kills}/${g.deaths}/${g.assists}<small>${kda.toFixed(1)} KDA</small></div>
      <div class="game-stat hide-sm">${g.cs} CS<small>${csm.toFixed(1)}/min</small></div>
      <div class="game-stat hide-sm">${esc(ago(g.end))}<small>${esc(fmtDateTime.format(g.end))}</small></div>
    </li>`;
  });
  if (games.length > recentLimit) rows.push(`<li class="more"><button type="button" class="link" id="more-games">Ver más partidas (${games.length - recentLimit} más)</button></li>`);
  list.innerHTML = rows.join('');
  const more = $('#more-games');
  if (more) more.addEventListener('click', () => { recentLimit += 20; renderRecent(view); });
}

/* ---------- fichas ---------- */
function rolesHtml(p) {
  if (!p.games.length) return '';
  const counts = {};
  for (const g of p.games) { const k = POS_ES[g.position] ? g.position : ''; counts[k] = (counts[k] || 0) + 1; }
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return `<div><p class="sub-h">Roles</p><div class="roles">${rows.map(([k, n]) =>
    `<div class="role"><span>${esc(POS_ES[k] || 'Otro')}</span><i><span style="width:${(n / p.games.length) * 100}%;--c:${p.color}"></span></i><em>${n}</em></div>`).join('')}</div></div>`;
}

function renderPlayers(v) {
  $('#players').innerHTML = v.order.map(p => {
    const r = p.rank;
    const season = r ? `Temporada: ${r.wins}V ${r.losses}D (${pct(r.wins / Math.max(1, r.wins + r.losses))})` : '';
    const stats = [
      ['Partidas', p.games.length],
      ['Winrate', p.wr != null ? pct(p.wr) : '—'],
      ['KDA', p.kda != null ? p.kda.toFixed(2) : '—'],
      ['CS/min', p.csm != null ? p.csm.toFixed(1) : '—'],
      ['Visión/min', p.vpm != null ? p.vpm.toFixed(2) : '—'],
      ['Daño/min', p.dpm != null ? Math.round(p.dpm) : '—'],
    ];
    const measured = p.rates.winSamples + p.rates.lossSamples;
    const lpSource = !measured ? 'media por defecto hasta que haya partidas registradas'
      : `medido en ${measured} ${measured === 1 ? 'partida' : 'partidas'}${p.rates.winSamples && p.rates.lossSamples ? '' : '; el resto, media por defecto'}`;
    const lpLine = `<p class="pcard-lp">LP por partida: <b class="up">+${p.rates.gain}</b> / <b class="down">−${p.rates.loss}</b> <span class="muted">(${esc(lpSource)})</span>${p.base ? `<br>${p.baseLabel}: <b>${p.deltaEst ? '≈ ' : ''}${esc(rankFull(p.base.rank))}</b>` : ''}</p>`;
    const last10 = p.games.slice(-10);
    const form = last10.map(g => `<span class="${g.win ? 'w' : 'l'}" title="${esc(champName(g.champion))} · ${g.kills}/${g.deaths}/${g.assists}">${g.win ? 'V' : 'D'}</span>`).join('');
    const champs = champStats(p.games).slice(0, 4).map(c =>
      `<div class="champ-row">${champImg(c.champion, '')}<b>${esc(champName(c.champion))}</b><span>${c.games} p.</span><span>${pct(c.wins / c.games)}</span><span>${((c.k + c.a) / Math.max(1, c.d)).toFixed(1)} KDA</span></div>`).join('');
    return `<article class="pcard">
      <div class="pcard-head">${avatar(p, 'lg')}<div><h3>${esc(p.name)}</h3><small>${esc(p.riotId)}${p.level ? ' · nivel ' + esc(p.level) : ''}</small></div></div>
      <div class="pcard-rank">${r ? `<span class="tier-badge ${tierClass(r.tier)}">${esc(rankName(r))}</span><span>${r.lp} LP</span>` : '<span>Sin clasificar</span>'}${season ? `<span>${esc(season)}</span>` : ''}</div>
      ${p.error ? `<p class="err">${esc(p.error)}</p>` : ''}
      <div class="stats">${stats.map(([k, val]) => `<div class="stat"><span>${k}</span><b>${esc(val)}</b></div>`).join('')}</div>
      ${lpLine}
      ${form ? `<div><p class="sub-h">Últimas ${last10.length} (la más reciente a la derecha)</p><div class="form">${form}</div></div>` : ''}
      ${champs ? `<div><p class="sub-h">Campeones</p><div class="champ-rows">${champs}</div></div>` : ''}
      ${rolesHtml(p)}
    </article>`;
  }).join('');
}

/* ---------- pie ---------- */
function renderFoot(st) {
  const meta = st.meta || {};
  const t = Date.parse(meta.updatedAt);
  $('#foot-meta').textContent = DEMO
    ? 'Datos de ejemplo.'
    : Number.isFinite(t) ? `Última novedad ${ago(t)} (${fmtDateTime.format(t)}). Los datos se comprueban cada 20 minutos.` : '';
}

/* ---------- carga ---------- */
function render() {
  if (!state) return;
  view = buildView(state);
  renderHeader(view);
  renderBanner(state, view);
  const empty = !view.players.length;
  document.querySelectorAll('.block').forEach((el, i) => { if (i > 0) el.hidden = empty; });
  if (empty) {
    $('#race').innerHTML = '<p class="empty">Aún no hay datos. Añade los Riot ID en <code>config.json</code> y espera a la primera actualización (cada 20 minutos) o lánzala a mano desde la pestaña Actions de GitHub. <a href="?demo">Ver cómo queda con datos de ejemplo</a></p>';
    $('#foot-meta').textContent = '';
    return;
  }
  renderRace(view);
  renderBoard(view);
  renderChart(view);
  renderAwards(view);
  renderRecent(view);
  renderPlayers(view);
  renderFoot(state);
}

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
  if (!ddVersion || champ.loaded) return;
  try {
    const res = await fetch(`${DDRAGON}/cdn/${ddVersion}/data/es_ES/champion.json`);
    if (!res.ok) return;
    const json = await res.json();
    for (const c of Object.values(json.data || {})) {
      champ.ids[c.id.toLowerCase()] = c.id;
      champ.names[c.id.toLowerCase()] = c.name;
    }
    champ.loaded = true;
    render();
  } catch { /* se quedan los nombres internos */ }
}

async function load(first) {
  const file = DEMO ? 'demo' : 'state';
  try {
    const res = await fetch(`data/${file}.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let st = await res.json();
    if (DEMO) st = shiftDemo(st);
    state = st;
  } catch (e) {
    if (first) {
      $('#subtitle').textContent = 'No se pudieron cargar los datos';
      $('#race').innerHTML = `<p class="empty">No se pudo leer data/${file}.json (${esc(e.message)}). Si abres el archivo directamente desde el disco, sirve la carpeta docs con un servidor local.</p>`;
    }
    return;
  }
  if (!ddVersion) {
    ddVersion = state.meta?.ddragonVersion || null;
    if (!ddVersion) {
      try { ddVersion = (await (await fetch(`${DDRAGON}/api/versions.json`)).json())[0]; } catch { /* sin iconos */ }
    }
  }
  render();
  loadChampions();
}

load(true);
setInterval(render, 60 * 1000);
if (!DEMO) setInterval(() => load(false), REFRESH_MS);
new ResizeObserver(() => {
  const w = Math.floor($('#chart').clientWidth);
  if (view && Math.abs(w - chartWidth) > 4) renderChart(view);
}).observe($('#chart'));
