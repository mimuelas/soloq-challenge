// Direction B ("Fanzine de colegas"): presentation only. Paints the award cards in the winner's
// colour and plays one choreographed entrance per route (the climb draws itself, stickers slap
// on with a bounce, numbers count up to their exact text). Data refreshes never replay it, and
// nothing moves with prefers-reduced-motion.
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const main = document.getElementById('main');
const OUT = 'cubic-bezier(.22, 1, .36, 1)';

const animatedRoutes = new Set();
const done = new WeakSet(); // elements that already played (or skipped) their entrance
let windowEnd = 0;          // entrance window of the current route (ms, performance.now)
let firstPaint = true;

const routeKey = () => (location.hash || '#/').split('?')[0];

/* ---------- decoration that runs on every render ---------- */
// Awards carry the winner's colour on their links; copy it onto the card so the card becomes
// a block of that colour. Cards with two players (head to head) stay white.
function paintAwards(root) {
  root.querySelectorAll('.award').forEach(card => {
    const keys = new Set();
    let colour = '';
    card.querySelectorAll('[style*="--c"]').forEach(el => {
      const c = el.style.getPropertyValue('--c').trim();
      if (c) { keys.add(c); colour ||= c; }
    });
    if (keys.size === 1) {
      if (card.style.getPropertyValue('--c') !== colour) card.style.setProperty('--c', colour);
      card.classList.add('has-c');
    } else card.classList.remove('has-c');
  });
}

// The player page wears the player's colour: copied from the big avatar onto the header.
function paintPlayer(root) {
  const head = root.querySelector('.pl-head');
  const c = head?.querySelector('.pl-id .avatar')?.style.getPropertyValue('--c').trim();
  if (c && head.style.getPropertyValue('--c') !== c) head.style.setProperty('--c', c);
}

/* ---------- entrance pieces ---------- */
const inView = el => {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < innerHeight && r.width > 0;
};
const baseTransform = el => {
  const t = getComputedStyle(el).transform;
  return t && t !== 'none' ? t : '';
};

// Stickers: dropped from above the page, a little crooked, then pressed flat with a bounce.
const STICKERS = [
  '.award', '.news-item', '.hl-row li', '.hl-who', '.mt-awards-list li', '.roster-item', '.badge', '.last-tag',
  '.rules-dates > div', '.punish', '.pk-close', '.clip', '.cmp-labels > .cmp-card', '.mh-card', '.lgc',
  '.live-card', '.beef-labels li', '.pl-recs li', '.pl-tiles .stat',
].join(',');

function slap(list) {
  let i = 0;
  for (const el of list) {
    const base = baseTransform(el);
    const tilt = (i % 2 ? 5 : -6) + (i % 3);
    el.animate([
      { opacity: 0, transform: `${base} translateY(-18px) scale(1.22) rotate(${tilt}deg)` },
      { opacity: 1, offset: .55, transform: `${base} scale(.95) rotate(${-tilt / 4}deg)` },
      { transform: `${base} scale(1.02)`, offset: .8 },
      { opacity: 1, transform: base || 'none' },
    ], { duration: 520, delay: Math.min(i * 45, 520), easing: OUT, fill: 'backwards' });
    i++;
  }
}

// The climb: each bar grows from the starting mark and the avatar rides it to today's rank.
function climb(root) {
  const lanes = [...root.querySelectorAll('.lane-track')].filter(t => !done.has(t));
  lanes.forEach((track, i) => {
    done.add(track);
    const bar = track.querySelector('.lane-bar');
    const av = track.querySelector('.avatar');
    const tag = track.querySelector('.lane-tag');
    const delay = 120 + i * 90;
    if (bar) {
      const down = bar.classList.contains('down');
      bar.style.transformOrigin = down ? 'right center' : 'left center';
      bar.animate([
        { transform: 'translateY(-50%) scaleX(0)' },
        { transform: 'translateY(-50%) scaleX(1)' },
      ], { duration: 850, delay, easing: OUT, fill: 'backwards' });
      if (av) {
        const dx = bar.getBoundingClientRect().width * (down ? 1 : -1);
        av.animate([
          { transform: `translate(calc(-50% + ${dx}px), -50%) rotate(${down ? 200 : -200}deg)` },
          { transform: 'translate(-50%, -50%) rotate(0deg)' },
        ], { duration: 850, delay, easing: OUT, fill: 'backwards' });
      }
    }
    if (tag) {
      const base = baseTransform(tag);
      tag.animate([
        { opacity: 0, transform: `${base} scale(.4)` },
        { opacity: 1, transform: `${base} scale(1.15)`, offset: .7 },
        { opacity: 1, transform: base || 'none' },
      ], { duration: 380, delay: delay + 780, easing: OUT, fill: 'backwards' });
    }
  });
}

// Standings: dealt from last place up; the leader lands last with a bounce.
function deal(rows) {
  const list = [...rows].reverse();
  list.forEach((tr, i) => {
    const leader = tr.classList.contains('leader');
    tr.animate([
      { opacity: 0, transform: 'translateX(-28px)' },
      { opacity: 1, transform: leader ? 'translateX(6px)' : 'translateX(0)', offset: leader ? .7 : 1 },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: leader ? 520 : 380, delay: 250 + i * 70, easing: OUT, fill: 'backwards' });
  });
}

// Numbers count up and always end on their original text (Spanish formats: 8,1 · +420 · 16,6 k · 27.687).
const NUM = /([+\-−–]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?/;
function countUp(el, delay) {
  if (done.has(el)) return;
  done.add(el);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode()) && !/\d/.test(node.nodeValue)) { /* find the first number */ }
  if (!node) return;
  const original = node.nodeValue;
  if (/\d[:/]\d|\d\/|\/\d/.test(original)) return; // times and KDAs stay as they are
  const m = original.match(NUM);
  if (!m) return;
  const [whole, sign, intPart, frac = ''] = m;
  const grouped = intPart.includes('.');
  const target = Number(intPart.replace(/\./g, '') + (frac ? `.${frac}` : ''));
  if (!target) return;
  const dec = frac.length;
  const fmt = v => {
    let [i, f] = v.toFixed(dec).split('.');
    if (grouped) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return i + (f ? `,${f}` : '');
  };
  const before = original.slice(0, m.index) + sign;
  const after = original.slice(m.index + whole.length);
  const dur = 900;
  const t0 = performance.now() + delay;
  node.nodeValue = before + fmt(0) + after;
  const step = now => {
    if (!node.isConnected) return;
    const p = Math.min(1, Math.max(0, (now - t0) / dur));
    const e = 1 - Math.pow(1 - p, 3);
    if (p >= 1) { node.nodeValue = original; return; }
    node.nodeValue = before + fmt(target * e) + after;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
const COUNTERS = '.award-value, #board td.r .big, .pl-tiles .stat b, .mh-card-score .score, .h2h-score, .pk-total, .rules-dates dd';

// Lines of the charts are drawn left to right.
function drawLines(root) {
  root.querySelectorAll('svg path.g-line:not(.est):not(.dash)').forEach((path, i) => {
    if (done.has(path)) return;
    done.add(path);
    let len = 0;
    try { len = path.getTotalLength(); } catch { return; }
    if (!len) return;
    path.style.strokeDasharray = `${len}`;
    const a = path.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
      { duration: 1100, delay: 150 + i * 60, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'backwards' });
    a.onfinish = a.oncancel = () => { path.style.strokeDasharray = ''; };
  });
}

// The result of a match is stamped on.
function stamp(el) {
  el.animate([
    { opacity: 0, transform: 'scale(2.4) rotate(-10deg)' },
    { opacity: 1, transform: 'scale(.9) rotate(2deg)', offset: .6 },
    { transform: 'scale(1) rotate(0deg)' },
  ], { duration: 520, delay: 60, easing: OUT, fill: 'backwards' });
}

// Bars that report a share grow from zero.
function grow(list) {
  let i = 0;
  for (const el of list) {
    el.style.transformOrigin = 'left center';
    el.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: 650, delay: 200 + Math.min(i * 25, 400), easing: OUT, fill: 'backwards' });
    i++;
  }
}

function entrance(root) {
  const fresh = sel => [...root.querySelectorAll(sel)].filter(el => !done.has(el) && (done.add(el), true));
  climb(root);
  const rows = fresh('#board tbody tr');
  if (rows.length) deal(rows);
  fresh('.mh-title .mh-res').forEach(stamp);
  slap(fresh(STICKERS).filter(inView));
  grow(fresh('.hbar > span, .role i > span, .tr-bar > span, .duel-bar').filter(inView));
  drawLines(root);
  root.querySelectorAll(COUNTERS).forEach((el, i) => { if (inView(el)) countUp(el, 250 + Math.min(i * 60, 500)); else done.add(el); });
}

// Outside an entrance window everything new is only marked, so a refresh does not replay it.
function settle(root) {
  root.querySelectorAll(`${STICKERS}, ${COUNTERS}, .lane-track, #board tbody tr, .mh-title .mh-res, svg path.g-line`)
    .forEach(el => done.add(el));
}

/* ---------- the cover: clock sticker and the time bar, once per page load ---------- */
function cover() {
  const clock = document.getElementById('clock');
  const fill = document.querySelector('.tl-fill');
  if (clock && clock.childElementCount) {
    slap([clock]);
  }
  if (fill) {
    fill.style.transformOrigin = 'left center';
    fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 1000, delay: 200, easing: OUT, fill: 'backwards' });
  }
}

/* ---------- wiring ---------- */
let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    paintAwards(main);
    paintPlayer(main);
    if (reduce.matches) return;
    if (performance.now() < windowEnd) entrance(main);
    else settle(main);
  });
}

function onRoute() {
  const k = routeKey();
  if (reduce.matches || animatedRoutes.has(k)) windowEnd = 0;
  else { animatedRoutes.add(k); windowEnd = performance.now() + 2000; }
  schedule();
}

new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
addEventListener('hashchange', onRoute);
onRoute();

// The masthead fills in after the first data load.
const head = document.querySelector('.masthead');
if (head) {
  const mo = new MutationObserver(() => {
    if (!firstPaint || !document.querySelector('#clock')?.childElementCount) return;
    firstPaint = false;
    mo.disconnect();
    if (!reduce.matches) requestAnimationFrame(cover);
  });
  mo.observe(head, { childList: true, subtree: true });
}

// Answer to the user: a tab, a segment or a "show more" opens a short window in which the new
// content enters too, and the control itself gives a little bounce.
document.addEventListener('click', e => {
  if (reduce.matches) return;
  const ctl = e.target.closest('[role="tab"], .seg, .btn-link, button.link, .rchip, .clip-filter, .pk-pill');
  if (!ctl) return;
  ctl.animate([{ transform: 'scale(.9)' }, { transform: 'scale(1.06)', offset: .6 }, { transform: 'none' }],
    { duration: 320, easing: OUT });
  if (ctl.matches('[role="tab"], .seg, .btn-link, button.link')) windowEnd = Math.max(windowEnd, performance.now() + 700);
});
