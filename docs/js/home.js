// Home page (#/): race, standings, evolution chart, awards, recent games and player cards.
// Moved as-is from the original app.js; also exports the player page, which reuses the card.
import {
  $, esc, pct, sign, dirOf, fmtDate, fmtDateTime, ago, playerHref,
  TIERS, TIER_ES, TIER_SHORT, DIVS, MASTER_FLOOR, POS_ES, MULTI_ES, MIN_GAMES,
  tierIdx, rankName, rankFull, scoreName, tierAt, tierClass,
  champName, champImg, avatar, champStats, store, dataFile,
  queueName, liveMinute, liveChamp,
} from './shared.js';
import {
  TZ, madridDay, madridMidnight, perMinute, pentaCount, roleStats, lpSince, recentForm,
  gameRecords, busiestDay, groupChampion, headToHead, gamesPerDay,
} from './stats.js';
import { loadStats } from './matches.js';

const SKELETON = `
    <section class="block" aria-labelledby="race-h">
      <div class="block-head">
        <h2 id="race-h">La escalada</h2>
        <p class="hint">Cada carril va del rango con el que empezó (marca fina) al rango actual.</p>
      </div>
      <div id="race" class="race"><p class="empty">Cargando…</p></div>
    </section>

    <section class="block" aria-labelledby="board-h">
      <div class="block-head">
        <h2 id="board-h">Clasificación</h2>
        <p class="hint">Gana quien esté más alto cuando acabe el reto. Las partidas cuentan solo dentro de las fechas del reto.</p>
      </div>
      <div class="table-scroll"><table class="board" id="board"></table></div>
      <p id="board-note" class="hint note" hidden></p>
    </section>

    <section class="block" aria-labelledby="today-h" id="today-block">
      <div class="block-head">
        <h2 id="today-h">Hoy</h2>
        <p class="hint">LP y partidas desde las 00:00 (hora de España) y en las últimas 24 horas.</p>
      </div>
      <div class="table-scroll"><table class="board today" id="today"></table></div>
    </section>

    <section class="block" aria-labelledby="chart-h">
      <div class="block-head">
        <h2 id="chart-h">Evolución</h2>
        <div id="legend" class="legend"></div>
      </div>
      <div id="chart" class="chart"></div>
      <p id="chart-note" class="hint note" hidden></p>
    </section>

    <section class="block" aria-labelledby="awards-h">
      <div class="block-head">
        <h2 id="awards-h">Premios del reto</h2>
        <p class="hint">Se recalculan con cada partida.</p>
      </div>
      <div id="awards" class="awards"></div>
    </section>

    <section class="block" aria-labelledby="days-h" id="days-block">
      <div class="block-head">
        <h2 id="days-h">Partidas por día</h2>
        <div id="days-legend" class="legend"></div>
      </div>
      <div id="days" class="days"></div>
    </section>

    <section class="block" aria-labelledby="h2h-h" id="h2h-block">
      <div class="block-head">
        <h2 id="h2h-h">Cara a cara</h2>
        <p class="hint">Partidas en las que coincidieron dos del reto, en el mismo equipo o en contra.</p>
      </div>
      <div id="h2h" class="h2h"></div>
    </section>

    <section class="block" aria-labelledby="recent-h">
      <div class="block-head">
        <h2 id="recent-h">Últimas partidas</h2>
        <a class="award-link" href="#/partidas">Ver el historial completo</a>
      </div>
      <ol id="recent" class="recent"></ol>
    </section>

    <section class="block" aria-labelledby="players-h">
      <div class="block-head">
        <h2 id="players-h">Fichas</h2>
      </div>
      <div id="players" class="players"></div>
    </section>`;

let recentLimit = 15;
let statsData = null; // stats.json, for the awards that need it (loaded after the first paint)
let chartWidth = 0;
let resizeObs = null;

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
    const who = `<div class="lane-who">${avatar(p)}<div><span class="lane-name">${p.pos ? p.pos + '. ' : ''}${esc(p.name)}${liveChip(p)}</span><span class="lane-rank">${esc(rankFull(p.rank))}</span></div></div>`;
    if (p.current == null) {
      const note = p.error ? esc(p.error) : 'Sin clasificar: jugando partidas de clasificación';
      // no division ticks behind the note: on a phone they cross the text
      return `<div class="lane">${who}<div class="lane-track">${track.replace(ticks, '')}<div class="lane-note">${note}</div></div></div>`;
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

/* ---------- jugando ahora ---------- */
// From the last collector pass (every ~20 min): champion, approximate minute and when it was seen.
// Never presented as live: the time since the pass is always shown.
function liveInfo(e) {
  const row = liveChamp(e);
  const min = liveMinute(e);
  return {
    champ: row ? row.name : 'campeón por cargar',
    icon: row ? champImg(row.id, 'live-champ', 22) : '',
    when: min == null ? 'en la pantalla de carga' : `min ${min} aprox.`,
    seen: `visto ${ago(e.seen)}`,
    queue: e.soloQ ? '' : `${queueName(e.queueId)}, no cuenta`,
  };
}

function liveLine(p) {
  if (!p.live) return '';
  const i = liveInfo(p.live);
  const queue = i.queue ? `<span class="live-queue">${esc(i.queue)}</span>` : '';
  return `<div class="live" title="Dato de la última actualización (cada ~20 min), no es en directo">${i.icon}<span class="live-label">Jugando ahora</span>${queue}<span class="live-meta">${esc(i.champ)}, ${esc(i.when)} · ${esc(i.seen)}</span></div>`;
}

function liveChip(p) {
  if (!p.live) return '';
  const i = liveInfo(p.live);
  const title = `Jugando ahora: ${i.champ}${i.queue ? ` (${i.queue})` : ''}, ${i.when}, ${i.seen}`;
  return `<span class="live-chip" title="${esc(title)}">${i.icon}<span>${p.live.soloQ ? 'jugando' : `en ${esc(queueName(p.live.queueId))}`}</span></span>`;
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
    const isLast = p === v.lastPlace;
    const lastTag = isLast ? ' <a class="last-tag" href="#/normas" title="Último de la clasificación: le toca el castigo si acaba aquí">Último</a>' : '';
    const rowCls = [p.pos === 1 ? 'leader' : '', isLast ? 'last-place' : ''].filter(Boolean).join(' ');
    return `<tr class="${rowCls}">
      <td class="pos">${p.pos ?? '—'}</td>
      <td><div class="who">${avatar(p)}<div><b>${esc(p.name)}${lastTag}</b><small>${esc(p.riotId)}</small>${liveLine(p)}${p.error ?`<div class="err">${esc(p.error)}</div>` : ''}</div></div></td>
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
  const add = (title, desc, p, value, extra = '', href = '', link = 'Ver partida') => cards.push({ title, desc, p, value, extra, href, link });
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
  newAwards(played, add);
  for (const a of statsAwards(statsData, v.players)) add(a.title, a.desc, a.p, a.value, a.extra, a.href, a.link);
  $('#awards').innerHTML = cards.length
    ? cards.map(c => `<article class="award"><h3>${esc(c.title)}</h3><p class="award-desc">${esc(c.desc)}</p>
        <div class="award-win">${avatar(c.p, 'sm')}<a class="award-who" href="${playerHref(c.p)}">${esc(c.p.name)}</a></div>
        <div class="award-value">${esc(c.value)}</div>${c.extra ? `<p class="award-extra">${esc(c.extra)}</p>` : ''}${c.href ? `<a class="award-link" href="${esc(c.href)}">${esc(c.link || 'Ver partida')}</a>` : ''}</article>`).join('')
    : '<p class="empty">Los premios aparecen con las primeras partidas del reto.</p>';
}

const fmtInt = new Intl.NumberFormat('es-ES');
const fmtDur = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const matchHref = id => `#/partida/${encodeURIComponent(id)}`;
const fmtDayEs = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: TZ });
const dayLabel = ms => fmtDayEs.format(ms); // calendar days are Spain days

// Awards from single-game records and group totals (stats.js). A record whose field
// is missing from the data is simply not shown.
function newAwards(played, add) {
  if (!played.length) return;
  const game = x => `${champName(x.g.champion)} · ${x.g.kills}/${x.g.deaths}/${x.g.assists} · ${fmtDur(x.g.duration)} min · ${fmtDate.format(x.g.end)}`;
  const recs = Object.fromEntries(gameRecords(played).map(r => [r.id, r]));
  const award = (r, title, desc, value) => r && add(title, desc, r.p, value, game(r), matchHref(r.g.id));
  award(recs.damage, 'Picadora', 'Más daño a campeones en una partida', recs.damage && `${fmtInt.format(recs.damage.value)} de daño`);
  award(recs.gold, 'Bolsillos llenos', 'Más oro en una partida', recs.gold && `${fmtInt.format(recs.gold.value)} de oro`);
  if (recs.csm) {
    const r = recs.csm;
    add('Segadora', 'Mejor CS por minuto en una partida', r.p, `${r.value.toFixed(1)} CS/min`, `${r.g.cs} CS · ${game(r)}`, matchHref(r.g.id));
  }
  award(recs.longest, 'Maratón', 'La partida más larga', recs.longest && `${fmtDur(recs.longest.value)} min`);
  const day = busiestDay(played);
  if (day && day.games >= 2) add('Sin vida social', 'Más partidas en un mismo día', day.p, `${day.games} partidas`, `${dayLabel(day.at)} · ${day.wins}V ${day.losses}D`);
  const fav = groupChampion(played);
  if (fav && fav.games >= 2) {
    add('El favorito', 'Campeón más jugado del grupo', fav.by[0].p, champName(fav.champion),
      `${fav.games} partidas, ${pct(fav.wins / fav.games)} de victorias · ${fav.by.map(x => `${x.p.name} ${x.games}`).join(', ')}`);
  }
}

// Awards from stats.json (lane, vision, comebacks, tilt, score), once it has loaded. Each one
// needs a minimum of games, said on the card; ties go to the player with more games.
const TILT_MIN = 3; // games played right after a loss
const dec1 = x => x.toFixed(1).replace('.', ',');
export function statsAwards(stats, players) {
  if (!stats?.players) return [];
  const out = [];
  const rows = Object.entries(stats.players).map(([key, s]) => {
    const p = players.find(x => String(x.key || '').toLowerCase() === key);
    return p && s.global ? { p, g: s.global, t: s.trends || {} } : null;
  }).filter(Boolean);
  const elig = rows.filter(r => r.g.games >= MIN_GAMES);
  const pick = (arr, f) => arr.filter(r => f(r) != null)
    .reduce((b, r) => (b == null || f(r) > f(b) || (f(r) === f(b) && r.g.games > b.g.games) ? r : b), null);
  const tiedWith = (arr, f, w) => arr.filter(r => r !== w && f(r) === f(w)).map(r => r.p.name);
  const games = n => `${n} ${n === 1 ? 'partida' : 'partidas'}`;

  const lane = pick(elig, r => r.g.goldDiff15);
  if (lane) {
    const d = Math.round(lane.g.goldDiff15);
    out.push({ title: 'El rey de la línea', desc: `Mejor diferencia de oro con su rival al minuto 15, de media (mín. ${MIN_GAMES} partidas)`, p: lane.p,
      value: `${d > 0 ? '+' : d < 0 ? '−' : '±'}${fmtInt.format(Math.abs(d))} de oro`, extra: `Por delante al 15 en el ${pct(lane.g.laneAhead15 ?? 0)} de sus partidas` });
  }
  const blind = pick(elig, r => (r.g.vpm == null ? null : -r.g.vpm));
  if (blind) out.push({ title: 'El más ciego', desc: `Menos visión por minuto (mín. ${MIN_GAMES} partidas)`, p: blind.p,
    value: `${blind.g.vpm.toFixed(2).replace('.', ',')} /min`, extra: `${dec1(blind.g.wardsPlaced ?? 0)} wards y ${dec1(blind.g.controlWards ?? 0)} de control por partida` });
  const back = pick(elig, r => r.g.comebacks || null);
  if (back) out.push({ title: 'El que más remonta', desc: `Más victorias yendo su equipo 1.000 de oro por detrás al minuto 15 (mín. ${MIN_GAMES} partidas)`, p: back.p,
    value: `${back.g.comebacks} ${back.g.comebacks === 1 ? 'remontada' : 'remontadas'}`, extra: `En ${games(back.g.games)}`,
    href: (back.t.comebacks || []).length ? matchHref(back.t.comebacks[back.t.comebacks.length - 1]) : '', link: 'Ver la última' });
  const tiltRows = rows.filter(r => (r.t.afterLoss?.[0] || 0) >= TILT_MIN);
  const tilt = pick(tiltRows, r => -r.t.afterLoss[1] / r.t.afterLoss[0]);
  if (tilt) {
    const [n, w] = tilt.t.afterLoss;
    out.push({ title: 'El más tilteado', desc: `Peor winrate en la partida siguiente a una derrota (mín. ${TILT_MIN} partidas tras perder)`, p: tilt.p,
      value: `${pct(w / n)} tras perder`, extra: `${w}V ${n - w}D justo después de una derrota` });
  }
  const best = pick(elig, r => r.g.score);
  if (best) {
    const tied = tiedWith(elig, r => r.g.score, best);
    out.push({ title: 'Mejor nota media', desc: `Nota de partida de 0 a 10, de media (mín. ${MIN_GAMES} partidas)`, p: best.p,
      value: dec1(best.g.score), extra: `${games(best.g.games)} · MVP ${best.g.mvp} · ACE ${best.g.ace}${tied.length ? ` · empata con ${tied.join(', ')} (gana quien tiene más partidas)` : ''}`,
      href: '#/nota', link: 'Cómo se calcula' });
  }
  return out;
}

/* ---------- hoy ---------- */
function lpCell(x) {
  const lp = x.lp;
  const value = lp == null ? '<span class="muted">—</span>'
    : `<span class="big ${dirOf(lp.lp)}">${lp.est ? '≈' : ''}${sign(lp.lp)}</span>`;
  const games = x.games ? `${x.wins}V ${x.losses}D` : 'sin partidas';
  return `${value}<small class="today-games">${games}</small>`;
}
function renderToday(v) {
  const rows = recentForm(v).map(({ p, today, last24 }) => `<tr>
      <td><div class="who">${avatar(p, 'sm')}<b>${esc(p.name)}</b></div></td>
      <td class="r">${lpCell(today)}</td>
      <td class="r">${lpCell(last24)}</td>
    </tr>`).join('');
  $('#today').innerHTML = `<thead><tr><th>Jugador</th><th class="r">Hoy (LP)</th><th class="r">Últimas 24 h (LP)</th></tr></thead><tbody>${rows}</tbody>`;
}

/* ---------- partidas por día ---------- */
function renderDays(v) {
  const box = $('#days'), legend = $('#days-legend');
  const days = gamesPerDay(v);
  const block = $('#days-block');
  if (!days.length || !days.some(d => d.total)) { block.hidden = true; return; }
  block.hidden = false;
  legend.innerHTML = v.order.map(p => `<span class="legend-item" style="--c:${p.color}"><i></i>${esc(p.name)}</span>`).join('');
  const max = Math.max(...days.map(d => d.total));
  const narrow = (box.clientWidth || 800) < 560;
  const every = Math.max(1, Math.ceil(days.length / (narrow ? 5 : 10)));
  const todayKey = madridDay(Date.now());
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

/* ---------- cara a cara ---------- */
function renderH2H(v) {
  const pairs = headToHead(v.players);
  const block = $('#h2h-block');
  block.hidden = !pairs.length;
  if (!pairs.length) return;
  $('#h2h').innerHTML = pairs.map(r => {
    const rows = [];
    if (r.vs.games) {
      rows.push(`<div class="h2h-row"><span class="sub-h">En contra</span><span class="h2h-score"><b class="${r.vs.aWins > r.vs.bWins ? 'up' : ''}">${r.vs.aWins}</b>–<b class="${r.vs.bWins > r.vs.aWins ? 'up' : ''}">${r.vs.bWins}</b></span><small>${r.vs.games} ${r.vs.games === 1 ? 'partida' : 'partidas'}</small></div>`);
    }
    if (r.with.games) {
      rows.push(`<div class="h2h-row"><span class="sub-h">Juntos</span><span class="h2h-score">${r.with.wins}V ${r.with.games - r.with.wins}D</span><small>${pct(r.with.wins / r.with.games)} de victorias</small></div>`);
    }
    const m = r.matches[0];
    const res = m.same ? (m.aWin ? 'Victoria juntos' : 'Derrota juntos') : `Gana ${m.aWin ? r.a.name : r.b.name}`;
    const last = `<p class="award-extra">Última: ${esc(champName(m.aChamp))} ${m.same ? 'con' : 'contra'} ${esc(champName(m.bChamp))} · ${esc(fmtDate.format(m.end))} · ${esc(res)}</p>`;
    return `<article class="award h2h-card">
      <div class="h2h-who"><span class="award-win">${avatar(r.a, 'sm')}<span>${esc(r.a.name)}</span></span><span class="muted">y</span><span class="award-win">${avatar(r.b, 'sm')}<span>${esc(r.b.name)}</span></span></div>
      ${rows.join('')}${last}<a class="award-link" href="${esc(matchHref(m.id))}">Ver partida</a>
    </article>`;
  }).join('');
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
    return `<li><a class="game ${cls}" href="${esc(matchHref(g.id))}">
      <span class="game-stripe"></span>
      ${champImg(g.champion)}
      <div class="game-main">
        <span class="game-line"><b style="--c:${p.color}">${esc(p.name)}</b> · ${esc(champName(g.champion))}${mates}</span>
        <span class="game-sub"><span class="res">${res}</span> · ${esc(POS_ES[g.position] || 'Sin rol')} · ${Math.round(g.duration / 60)} min<span class="show-sm"> · ${esc(ago(g.end))}</span></span>
      </div>
      <div class="game-stat">${g.kills}/${g.deaths}/${g.assists}<small>${kda.toFixed(1)} KDA</small></div>
      <div class="game-stat hide-sm">${g.cs} CS<small>${csm.toFixed(1)}/min</small></div>
      <div class="game-stat hide-sm">${esc(ago(g.end))}<small>${esc(fmtDateTime.format(g.end))}</small></div>
    </a></li>`;
  });
  if (games.length > recentLimit) rows.push(`<li class="more"><button type="button" class="link" id="more-games">Ver más partidas (${games.length - recentLimit} más)</button></li>`);
  list.innerHTML = rows.join('');
  const more = $('#more-games');
  if (more) more.addEventListener('click', () => { recentLimit += 20; renderRecent(store.view); });
}

/* ---------- fichas ---------- */
function rolesHtml(p) {
  if (!p.games.length) return '';
  const rows = roleStats(p.games.map(g => (POS_ES[g.position] ? g : { ...g, position: '' })));
  return `<div><p class="sub-h">Roles</p><div class="roles">${rows.map(r =>
    `<div class="role" title="${esc(`${POS_ES[r.position] || 'Otro'}: ${r.games} partidas, ${r.wins}V ${r.games - r.wins}D, KDA ${r.kda.toFixed(2)}${r.gpm != null ? `, ${Math.round(r.gpm)} oro/min` : ''}`)}"><span>${esc(POS_ES[r.position] || 'Otro')}</span><i><span style="width:${(r.games / p.games.length) * 100}%;--c:${p.color}"></span></i><em>${r.games}</em><em>${pct(r.wr)}</em><em>${r.kda.toFixed(1)} KDA</em></div>`).join('')}</div></div>`;
}

export function playerCard(p) {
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
  const gpm = perMinute(p.games, 'gold');
  if (gpm != null) stats.push(['Oro/min', Math.round(gpm)]);
  const pentas = pentaCount(p.games);
  if (pentas != null) stats.push(['Pentas', pentas]);
  const today = store.view ? lpSince(p, madridMidnight(Date.now()), store.view.start) : null;
  if (today) stats.push(['LP hoy', `${today.est ? '≈' : ''}${sign(today.lp)}`]);
  const measured = p.rates.winSamples + p.rates.lossSamples;
  const lpSource = !measured ? 'media por defecto hasta que haya partidas registradas'
    : `medido en ${measured} ${measured === 1 ? 'partida' : 'partidas'}${p.rates.winSamples && p.rates.lossSamples ? '' : '; el resto, media por defecto'}`;
  const lpLine = `<p class="pcard-lp">LP por partida: <b class="up">+${p.rates.gain}</b> / <b class="down">−${p.rates.loss}</b> <span class="muted">(${esc(lpSource)})</span>${p.base ? `<br>${p.baseLabel}: <b>${p.deltaEst ? '≈ ' : ''}${esc(rankFull(p.base.rank))}</b>` : ''}</p>`;
  const last10 = p.games.slice(-10);
  const form = last10.map(g => `<a class="${g.win ? 'w' : 'l'}" href="${esc(matchHref(g.id))}" title="${esc(champName(g.champion))} · ${g.kills}/${g.deaths}/${g.assists}">${g.win ? 'V' : 'D'}</a>`).join('');
  const champs = champStats(p.games).slice(0, 4).map(c =>
    `<div class="champ-row">${champImg(c.champion, '')}<b>${esc(champName(c.champion))}</b><span>${c.games} p.</span><span>${pct(c.wins / c.games)}</span><span>${((c.k + c.a) / Math.max(1, c.d)).toFixed(1)} KDA</span></div>`).join('');
  return `<article class="pcard">
    <div class="pcard-head">${avatar(p, 'lg')}<div><h3><a href="${playerHref(p)}">${esc(p.name)}</a></h3><small>${esc(p.riotId)}${p.level ? ' · nivel ' + esc(p.level) : ''}</small></div></div>
    <div class="pcard-rank">${r ? `<span class="tier-badge ${tierClass(r.tier)}">${esc(rankName(r))}</span><span>${r.lp} LP</span>` : '<span>Sin clasificar</span>'}${season ? `<span>${esc(season)}</span>` : ''}</div>
    ${p.error ? `<p class="err">${esc(p.error)}</p>` : ''}
    <div class="stats">${stats.map(([k, val]) => `<div class="stat"><span>${k}</span><b>${esc(val)}</b></div>`).join('')}</div>
    ${lpLine}
    ${form ? `<div><p class="sub-h">Últimas ${last10.length} (la más reciente a la derecha)</p><div class="form">${form}</div></div>` : ''}
    ${champs ? `<div><p class="sub-h">Campeones</p><div class="champ-rows">${champs}</div></div>` : ''}
    ${rolesHtml(p)}
  </article>`;
}

function renderPlayers(v) {
  $('#players').innerHTML = v.order.map(playerCard).join('');
}

/* ---------- page ---------- */
function update(root) {
  const v = store.view;
  if (!v) {
    if (store.error) {
      $('#race').innerHTML = `<p class="empty">No se pudo leer data/${dataFile()}.json (${esc(store.error.message)}). Si abres el archivo directamente desde el disco, sirve la carpeta docs con un servidor local.</p>`;
    }
    return;
  }
  const empty = !v.players.length;
  root.querySelectorAll('.block').forEach((el, i) => { if (i > 0) el.hidden = empty; });
  if (empty) {
    $('#race').innerHTML = '<p class="empty">Aún no hay datos. Añade los Riot ID en <code>config.json</code> y espera a la primera actualización (cada 20 minutos) o lánzala a mano desde la pestaña Actions de GitHub. <a href="?demo">Ver cómo queda con datos de ejemplo</a></p>';
    return;
  }
  loadStats().then(s => {
    if (s === statsData) return;
    statsData = s;
    if (store.view && document.getElementById('awards')) renderAwards(store.view);
  }).catch(() => { /* the awards that need stats.json are left out */ });
  renderRace(v);
  renderBoard(v);
  renderChart(v);
  renderToday(v);
  renderAwards(v);
  renderDays(v);
  renderH2H(v);
  renderRecent(v);
  renderPlayers(v);
}

export const homePage = {
  mount(root) {
    root.innerHTML = SKELETON;
    update(root);
    const chart = $('#chart');
    resizeObs = new ResizeObserver(() => {
      const w = Math.floor(chart.clientWidth);
      if (store.view && store.view.players.length && Math.abs(w - chartWidth) > 4) renderChart(store.view);
    });
    resizeObs.observe(chart);
  },
  update,
  unmount() {
    if (resizeObs) resizeObs.disconnect();
    resizeObs = null;
  },
};
