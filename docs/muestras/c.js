// Direction C ("Instrumento"): decoration and motion only. It never changes data or behaviour.
// - Decoration (every repaint): a needle under each knob of the race, one segment per day in the
//   challenge meter and today's segment in the signal colour.
// - Motion (once per visit to a route, plus what the user opens): the page powers on like a device.
//   Dot-matrix numbers roll to their value, VU meters climb segment by segment, the race needles swing
//   from the starting rank to the current one and settle, chart lines are traced, LEDs light in order.
//   Data refreshes repaint without any of this. With prefers-reduced-motion nothing moves.

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const main = document.getElementById('main');

/* ---------- decoration ---------- */

function decorate() {
  // needle under every knob of the race
  document.querySelectorAll('.lane-track').forEach(track => {
    const knob = track.querySelector(':scope > .avatar');
    if (!knob || track.querySelector(':scope > .c-needle')) return;
    const needle = document.createElement('span');
    needle.className = 'c-needle';
    needle.setAttribute('aria-hidden', 'true');
    needle.style.left = knob.style.left;
    track.insertBefore(needle, knob);
  });

  // challenge meter: one segment per day, today lit in the signal colour
  const bar = document.querySelector('#timeline .tl-bar');
  const labels = document.querySelector('#timeline .tl-labels');
  if (bar && labels) {
    const txt = labels.textContent;
    const m = txt.match(/D[ií]a\s+(\d+)\s+de\s+(\d+)/i);
    const total = m ? Number(m[2]) : Number((txt.match(/(\d+)\s+d[ií]as de reto/i) || [])[1]);
    if (total > 0 && bar.style.getPropertyValue('--segs') !== String(total)) bar.style.setProperty('--segs', String(total));
    if (m && !bar.querySelector('.tl-today')) {
      const day = Number(m[1]);
      const today = document.createElement('span');
      today.className = 'tl-today';
      today.setAttribute('aria-hidden', 'true');
      today.style.left = `${((day - 1) / total) * 100}%`;
      today.style.width = `${100 / total}%`;
      bar.appendChild(today);
    }
  }
}

/* ---------- motion helpers ---------- */

const RANDOM_DIGIT = () => String(Math.floor(Math.random() * 10));

// Rolls every digit of the element's text nodes through random digits and settles them left to right.
// Only 0-9 change; the last frame writes back the exact original text. If the page rewrites a node
// meanwhile, that node is left alone.
function roll(el, delay = 0, duration = 620) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\d/.test(n.nodeValue)) nodes.push({ n, orig: n.nodeValue, last: n.nodeValue });
  if (!nodes.length) return;
  let digitIndex = 0;
  nodes.forEach(o => { o.settle = [...o.orig].map(ch => (/\d/.test(ch) ? digitIndex++ : -1)); });
  const per = Math.min(70, 320 / Math.max(1, digitIndex));
  const t0 = performance.now() + delay;
  const frame = now => {
    const t = now - t0;
    let busy = false;
    for (const o of nodes) {
      if (o.n.nodeValue !== o.last) continue; // repainted by the page: not ours any more
      const out = [...o.orig].map((ch, i) => {
        const k = o.settle[i];
        if (k < 0) return ch;
        if (t >= duration * 0.45 + k * per) return ch;
        busy = true;
        return t < 0 ? ch : RANDOM_DIGIT();
      }).join('');
      if (out !== o.n.nodeValue) { o.n.nodeValue = out; o.last = out; }
    }
    if (busy) requestAnimationFrame(frame);
    else for (const o of nodes) if (o.n.nodeValue === o.last && o.last !== o.orig) o.n.nodeValue = o.orig;
  };
  requestAnimationFrame(frame);
}

// VU meter: the filled part is revealed segment by segment (6 px per segment).
function climb(el, delay = 0, from = 'left') {
  const w = el.getBoundingClientRect().width;
  if (w < 2) return;
  const steps = Math.max(1, Math.round(w / 6));
  const start = from === 'left' ? 'inset(0 100% 0 0)' : 'inset(0 0 0 100%)';
  el.animate([{ clipPath: start }, { clipPath: 'inset(0 0 0 0)' }],
    { duration: Math.min(900, 120 + steps * 22), delay, easing: `steps(${steps}, jump-end)`, fill: 'backwards' });
}

// LED: off, a short flicker, then lit.
function light(el, delay = 0) {
  el.animate([{ opacity: 0.12 }, { opacity: 0.7, offset: 0.4 }, { opacity: 0.25, offset: 0.6 }, { opacity: 1 }],
    { duration: 260, delay, easing: 'steps(4, jump-none)', fill: 'backwards' });
}

// Traced line (solid lines only; dashed ones would lose their pattern).
function trace(path, delay = 0) {
  if (typeof path.getTotalLength !== 'function') return;
  const cs = getComputedStyle(path);
  if (cs.strokeDasharray && cs.strokeDasharray !== 'none') {
    path.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: delay + 500, fill: 'backwards' });
    return;
  }
  const len = path.getTotalLength();
  if (!len) return;
  const a = path.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }],
    { duration: 1100, delay, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'backwards' });
  a.onfinish = () => a.cancel();
}

// Race: every needle swings from the starting rank to the current one and settles like a meter.
function swingRace(race) {
  const lanes = [...race.querySelectorAll('.lane')];
  lanes.forEach((lane, i) => {
    const track = lane.querySelector('.lane-track');
    const knob = track?.querySelector(':scope > .avatar');
    const start = track?.querySelector(':scope > .lane-start');
    if (!knob || !start) return;
    const x = parseFloat(knob.style.left), b = parseFloat(start.style.left);
    if (!Number.isFinite(x) || !Number.isFinite(b)) return;
    const dx = ((b - x) / 100) * track.clientWidth;
    const delay = 180 + i * 120;
    const swing = [
      { translate: `${dx}px 0` },
      { translate: `${-dx * 0.07}px 0`, offset: 0.62 },
      { translate: `${dx * 0.025}px 0`, offset: 0.82 },
      { translate: '0 0' },
    ];
    const opts = { duration: 1250, delay, easing: 'cubic-bezier(.33, 0, .3, 1)', fill: 'backwards' };
    [knob, track.querySelector(':scope > .c-needle'), track.querySelector(':scope > .lane-tag')].forEach(el => el && el.animate(swing, opts));
    const bar = track.querySelector(':scope > .lane-bar');
    if (bar) {
      bar.animate([{ clipPath: x >= b ? 'inset(0 100% 0 0)' : 'inset(0 0 0 100%)' }, { clipPath: 'inset(0 0 0 0)' }],
        { duration: 800, delay, easing: 'cubic-bezier(.33, 0, .3, 1)', fill: 'backwards' });
    }
  });
}

/* ---------- what moves ---------- */

// Dot-matrix numbers that roll to their value.
const ROLL = '.pos, .big, .award-value, .score, .stat b, .h2h-score, .duel-score, .pk-total, .rule-n, .mm-total b, .pl-swing b, .pl-dt dd b, .rp-kills, .beef-score, .pk-pos';
// VU meters.
const METERS = '.hbar > span, .tr-bar > span, .role i > span, .lp-bar > span, .pk-bar';
// LEDs lit in order.
const LEDS = '.form > span, .form > a, .game-stripe, .heat td';

const seen = new WeakSet();
let visit = 0, windowUntil = 0, startedAt = 0;
let io = null;

function animateEl(el, order) {
  const delay = Math.min(order, 14) * 45;
  if (el.matches(ROLL)) roll(el, 120 + delay);
  else if (el.matches('.duel-bar')) {
    const [a, b] = el.querySelectorAll('i');
    if (a) climb(a, delay, 'right');
    if (b) climb(b, delay, 'left');
  } else if (el.matches(METERS)) climb(el, 80 + delay);
  else if (el.matches('.heat td')) light(el, (el.cellIndex || 0) * 28 + (el.parentElement?.rowIndex || 0) * 40);
  else if (el.matches(LEDS)) light(el, Math.min(order, 40) * 22);
  else if (el.matches('.g-line')) trace(el, 100);
  else if (el.matches('.mh-title')) el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0.2, offset: 0.5 }, { opacity: 1 }], { duration: 380, easing: 'steps(4, jump-none)', fill: 'backwards' });
  else if (el.matches('.race')) swingRace(el);
}

const ALL = `${ROLL}, ${METERS}, .duel-bar, ${LEDS}, .chart svg .g-line, .chart-block svg .g-line, .mh-title, .race`;

// Elements found inside an animation window wait until they are on screen; outside it they are just marked.
function collect(root, animate) {
  const fresh = [];
  root.querySelectorAll(ALL).forEach(el => {
    if (seen.has(el)) return;
    seen.add(el);
    if (animate && !el.closest('[hidden]')) fresh.push(el);
  });
  if (!fresh.length) return;
  if (!io) {
    io = new IntersectionObserver(entries => {
      const shown = entries.filter(e => e.isIntersecting).map(e => e.target);
      // order within each batch, so a block lights up from top-left
      shown.forEach((el, i) => { io.unobserve(el); if (el.isConnected && el.dataset.cVisit === String(visit)) animateEl(el, i); });
    }, { rootMargin: '0px 0px -6% 0px' });
  }
  fresh.forEach(el => { el.dataset.cVisit = String(visit); io.observe(el); });
}

let queued = false;
function scan() {
  queued = false;
  decorate();
  if (reduce.matches) { main.querySelectorAll(ALL).forEach(el => seen.add(el)); return; }
  const now = performance.now();
  collect(main, now < windowUntil);
}
const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(scan); } };

function newVisit() {
  visit++;
  startedAt = performance.now();
  windowUntil = startedAt + 4500; // late data (stats.json, a match) still belongs to the entry
  if (io) { io.disconnect(); io = null; }
  schedule();
}

/* ---------- header: once per page load ---------- */

let headerDone = false;
function header() {
  if (headerDone) return;
  const digits = document.querySelector('#clock .clock-digits');
  const fill = document.querySelector('#timeline .tl-fill');
  if (!digits || !fill) return;
  headerDone = true;
  if (reduce.matches) return;
  digits.querySelectorAll(':scope > span').forEach((s, i) => roll(s, 150 + i * 160, 900));
  const bar = fill.parentElement;
  const segs = Number(bar.style.getPropertyValue('--segs')) || 32;
  const lit = Math.max(1, Math.ceil((parseFloat(fill.style.width) || 0) / 100 * segs));
  fill.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
    { duration: lit * 70, delay: 250, easing: `steps(${lit}, jump-end)`, fill: 'backwards' });
  const today = bar.querySelector('.tl-today');
  if (today) today.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 250 + lit * 70, fill: 'backwards' });
}

/* ---------- user actions: what they open moves too ---------- */

document.addEventListener('click', e => {
  if (e.target.closest('[role="tab"], .seg, .th-sort, .rchip, .linkish, details > summary, button.btn-link, .cmp-nav a, .pick')) {
    windowUntil = performance.now() + 900;
    schedule();
  }
}, true);

/* ---------- start ---------- */

const headerObs = new MutationObserver(() => { decorate(); header(); });
['clock', 'timeline'].forEach(id => { const el = document.getElementById(id); if (el) headerObs.observe(el, { childList: true, subtree: true }); });
new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
window.addEventListener('hashchange', newVisit);
newVisit();
header();
