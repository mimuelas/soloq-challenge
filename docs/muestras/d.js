// Direction D ("Premium") motion layer. Presentation only: it reads the DOM the app paints (and the
// shared store for the leader's colour) and never changes data or text for good. Every animated number
// ends on exactly its original text. With prefers-reduced-motion nothing moves.
import { store, subscribe } from '../js/shared.js';

const root = document.documentElement;
const main = document.getElementById('main');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.16, 1, .3, 1)';

/* ---------- the leader leads the aurora ---------- */
function syncLead() {
  const v = store.view;
  const leader = v && v.order && v.order.find(p => p.pos === 1);
  if (leader && leader.color) root.style.setProperty('--lead', leader.color);
}
subscribe(syncLead);
syncLead();

/* ---------- sliding pill under the page tabs ---------- */
const tabs = document.querySelector('.tabs-inner');
if (tabs) {
  const pill = document.createElement('span');
  pill.className = 'nav-pill';
  pill.setAttribute('aria-hidden', 'true');
  tabs.prepend(pill);
  tabs.classList.add('has-pill');
  let placed = false;
  const place = () => {
    const a = tabs.querySelector('a[aria-current="page"]');
    if (!a) { pill.style.opacity = '0'; return; }
    const jump = !placed || still.matches;
    if (jump) pill.style.transition = 'none';
    pill.style.opacity = '1';
    pill.style.width = a.offsetWidth + 'px';
    pill.style.transform = `translateX(${a.offsetLeft}px)`;
    if (jump) { void pill.offsetWidth; pill.style.transition = ''; }
    placed = true;
  };
  new MutationObserver(place).observe(tabs, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
  addEventListener('resize', place);
  document.fonts?.ready.then(place);
  place();
}

/* ---------- the tab bar is clear over the aurora and frosts once it sticks ---------- */
const bar = document.querySelector('.tabs');
const head = document.querySelector('.masthead');
if (bar && head && 'IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => bar.classList.toggle('at-top', e.isIntersecting), { threshold: 0 }).observe(head);
}

/* ---------- pointer spotlight on raised surfaces ---------- */
const SPOT = '.award, .news-item a, .pcard, .pl-group, .pl-trend, .cmp-card, .mh-card, .roster-item, .clip, .pk-card, .pk-bet, .live-card, .race, .duel-games a, .pl-recs a, .beef-duels a, .pair-titles li';
document.addEventListener('pointermove', e => {
  const el = e.target.closest?.(SPOT);
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${e.clientX - r.left}px`);
  el.style.setProperty('--my', `${e.clientY - r.top}px`);
}, { passive: true });

/* ---------- numbers that count up to their original text ---------- */
// Accepts the Spanish formats the app writes: 8,1 · +420 · −10 LP · 16,6 k · 27.687 · 74% · 2.76.
function parseNum(text) {
  const m = text.match(/^([^\d+\-−]*)([+\-−]?)([\d.,]+)(\D*)$/);
  if (!m) return null;
  const [, pre, sign, num, post] = m;
  let value, dec = 0, group = false, sep = ',';
  if (/^\d{1,3}(\.\d{3})+$/.test(num)) { value = +num.replace(/\./g, ''); group = true; }
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(num)) { const [i, d] = num.split(','); value = +(i.replace(/\./g, '') + '.' + d); dec = d.length; group = true; }
  else if (/^\d+,\d+$/.test(num)) { value = +num.replace(',', '.'); dec = num.split(',')[1].length; }
  else if (/^\d+\.\d{1,2}$/.test(num)) { value = +num; dec = num.split('.')[1].length; sep = '.'; }
  else if (/^\d+$/.test(num)) { value = +num; }
  else return null;
  if (!Number.isFinite(value)) return null;
  const minGroup = group && num.split(/[.,]/)[0].length <= 4 ? 4 : 5;
  const fmt = x => {
    let [i, d] = x.toFixed(dec).split('.');
    if (group && i.length >= minGroup) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return pre + sign + i + (dec ? sep + d : '') + post;
  };
  return { value, fmt };
}

function countUp(el, { delay = 0, dur = 1100 } = {}) {
  if (!el || el.dataset.dCounted) return;
  if (el.childNodes.length !== 1 || el.firstChild.nodeType !== 3) return;
  const original = el.textContent;
  const n = parseNum(original.trim());
  if (!n || n.value === 0) return;
  el.dataset.dCounted = '1';
  const lead = original.match(/^\s*/)[0], tail = original.match(/\s*$/)[0];
  const t0 = performance.now() + delay;
  el.textContent = lead + n.fmt(0) + tail;
  const step = now => {
    if (!el.isConnected) return;
    const t = Math.min(1, Math.max(0, (now - t0) / dur));
    const k = 1 - Math.pow(1 - t, 4);
    if (t >= 1) { el.textContent = original; return; }
    el.textContent = lead + n.fmt(n.value * k) + tail;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- small helpers ---------- */
const $$ = (sel, box = main) => [...box.querySelectorAll(sel)];
const anim = (el, frames, opts) => el && el.animate(frames, { easing: EASE, fill: 'backwards', ...opts });
const grow = (el, delay, dur = 900, axis = 'X') =>
  anim(el, [{ transform: `scale${axis}(0)` }, { transform: `scale${axis}(1)` }], { delay, duration: dur });
const inView = el => { const r = el.getBoundingClientRect(); return r.top < innerHeight * 1.2 && r.bottom > -40; };

function drawLines(box, base = 0) {
  if (!box) return;
  $$('.g-line', box).forEach((p, i) => {
    if (p.classList.contains('est') || p.classList.contains('dash')) {
      anim(p, [{ opacity: 0 }, { opacity: getComputedStyle(p).opacity }], { delay: base + 900 + i * 60, duration: 700 });
      return;
    }
    let len = 0;
    try { len = p.getTotalLength(); } catch { return; }
    if (!len) return;
    p.style.strokeDasharray = `${len} ${len}`;
    const a = p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
      { duration: 1700, delay: base + i * 90, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'backwards' });
    const clear = () => { p.style.strokeDasharray = ''; };
    a.onfinish = clear; a.oncancel = clear;
  });
  $$('.g-area', box).forEach(a => anim(a, [{ opacity: 0 }, { opacity: getComputedStyle(a).opacity }], { delay: base + 600, duration: 1200 }));
  $$('.g-dot', box).forEach((d, i) => anim(d, [{ opacity: 0 }, { opacity: 1 }], { delay: base + 1500 + i * 60, duration: 400 }));
}

/* ---------- choreography: one entrance per screen, only the first paint after navigating ---------- */
function climb() {
  $$('#race .lane').forEach((lane, i) => {
    const d = 140 + i * 110;
    const bar = lane.querySelector('.lane-bar');
    const av = lane.querySelector('.lane-track .avatar');
    const tag = lane.querySelector('.lane-tag');
    const start = lane.querySelector('.lane-start');
    anim(start, [{ opacity: 0 }, { opacity: getComputedStyle(start || lane).opacity }], { delay: d, duration: 400 });
    if (bar) {
      const down = bar.classList.contains('down');
      const w = bar.offsetWidth;
      anim(bar, [{ clipPath: down ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { delay: d, duration: 1300 });
      anim(av, [{ translate: `${down ? w : -w}px 0` }, { translate: '0 0' }], { delay: d, duration: 1300 });
    } else {
      anim(av, [{ opacity: 0, scale: .6 }, { opacity: 1, scale: 1 }], { delay: d, duration: 700 });
    }
    if (tag) {
      anim(tag, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { delay: d + 700, duration: 600 });
      countUp(tag, { delay: d, dur: 1300 });
    }
  });
}

function standings() {
  $$('#board tbody tr').forEach((tr, i) => {
    const d = 80 + i * 70;
    grow(tr.querySelector('.lp-bar span'), d + 200, 1000);
    countUp(tr.querySelector('.big'), { delay: d });
    tr.querySelectorAll('td.r').forEach(td => countUp(td, { delay: d + 80 }));
  });
}

function awards() {
  $$('#awards .award-value, #awards .award-value .clink').forEach((el, i) => countUp(el, { delay: 120 + i * 70, dur: 1200 }));
}

function history() {
  $$('.mlist .game-stripe').slice(0, 40).forEach((s, i) => {
    if (inView(s)) grow(s, 60 + i * 35, 700, 'Y');
  });
}

function matchHead() {
  const t = main.querySelector('.mh-title');
  anim(t, [{ clipPath: 'inset(0 0 100% 0)', transform: 'translateY(.35em)' }, { clipPath: 'inset(0 0 -10% 0)', transform: 'none' }], { duration: 900, delay: 60 });
  $$('.mh-card .score').forEach((s, i) => countUp(s, { delay: 200 + i * 80 }));
}

function panel(box) {
  if (!box) return;
  $$('.prow:not(.prow-h)', box).forEach((r, i) => {
    grow(r.querySelector('.hbar span'), 120 + i * 45, 900);
    countUp(r.querySelector('.c-score .score'), { delay: 120 + i * 45, dur: 900 });
  });
  $$('.chart-block', box).forEach((c, i) => drawLines(c, i * 200));
  if (box.querySelector('.rp-stage')) anim(box.querySelector('.rp-map'), [{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 800 });
}

function compare() {
  // best and worst cells light up in a sweep, column by column
  $$('.cmp-table').forEach(tb => {
    if (!inView(tb)) return;
    tb.querySelectorAll('tbody tr').forEach((tr, ri) => {
      [...tr.children].forEach((td, ci) => {
        if (!td.matches('td.best, td.worst, td.hot')) return;
        const bg = getComputedStyle(td).backgroundColor;
        anim(td, [{ backgroundColor: 'rgba(0,0,0,0)', boxShadow: 'inset 0 0 0 0 transparent' }, { backgroundColor: bg }], { delay: 200 + ci * 70 + ri * 18, duration: 900 });
      });
    });
  });
  $$('.cmp-card').forEach((c, i) => anim(c, [{ opacity: 0, transform: 'translateY(6px) scale(.985)' }, { opacity: 1, transform: 'none' }], { delay: i * 45, duration: 700 }));
}

function duel() {
  $$('.duel-row').forEach((r, i) => r.querySelectorAll('.duel-bar i').forEach((b, k) =>
    anim(b, [{ flexGrow: 0, width: '0%' }, { width: getComputedStyle(b).width }], { delay: 100 + i * 30, duration: 900 })));
}

function heat() {
  $$('.heat tbody tr').forEach((tr, ri) => [...tr.querySelectorAll('td')].forEach((td, ci) =>
    anim(td, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { delay: (ri + ci) * 22, duration: 500 })));
}

function player() {
  $$('.pl-tiles .stat b').forEach((b, i) => countUp(b, { delay: 80 + i * 60 }));
  $$('.tr-bar > span, .role i span').forEach((s, i) => grow(s, 200 + i * 25, 900));
  drawLines(main.querySelector('.chart'));
}

function rules() {
  $$('.rule').forEach((r, i) => anim(r.querySelector('.rule-n'), [{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], { delay: 80 + i * 60, duration: 600 }));
}

const ACTS = [
  { route: 'home', sel: '#race .lane .lane-track', run: climb },
  { route: 'home', sel: '#board tbody tr', run: standings },
  { route: 'home', sel: '#chart svg .g-line', run: () => drawLines(main.querySelector('#chart'), 150) },
  { route: 'home', sel: '#awards .award', run: awards },
  { route: 'partidas', sel: '.mlist .mrow', run: history },
  { route: 'partida', sel: '.mh-title', run: matchHead },
  { route: 'partida', sel: '#m-panel > *', run: () => panel(main.querySelector('#m-panel')) },
  { route: 'comparar', sel: '.cmp-table tbody td', run: compare },
  { route: 'comparar', sel: '.duel-row', run: duel },
  { route: 'comparar', sel: '.heat td', run: heat },
  { route: 'jugador', sel: '.pl-tiles .stat', run: player },
  { route: 'normas', sel: '.rule', run: rules },
];

// done: act -> the element it animated. A screen often paints twice on arrival (cached first, then the
// fresh data): if the act's element was replaced within GRACE ms of arriving, it plays again on the new one.
// Later repaints (data refreshes) never animate.
const GRACE = 2500;
let done = new Map();
let navAt = performance.now();
let panelPending = false;
let raf = 0;
addEventListener('hashchange', () => { done = new Map(); navAt = performance.now(); panelPending = false; });

function tick() {
  raf = 0;
  if (still.matches) return;
  const route = main.dataset.route;
  const fresh = performance.now() - navAt < GRACE;
  for (const act of ACTS) {
    if (act.route !== route) continue;
    const el = main.querySelector(act.sel);
    if (!el) continue;
    if (done.has(act) && (done.get(act) === el || !fresh)) continue;
    done.set(act, el);
    try { act.run(); } catch (e) { /* decoration must never break the page */ }
  }
  if (panelPending) {
    const box = main.querySelector('#m-panel');
    if (box && box.children.length) {
      panelPending = false;
      anim(box, [{ opacity: 0, filter: 'blur(6px)', transform: 'translateY(6px)' }, { opacity: 1, filter: 'blur(0)', transform: 'none' }], { duration: 520 });
      try { panel(box); } catch (e) { /* idem */ }
    }
  }
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(tick); };
new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
schedule();

// a match tab is the user's own action: the new panel gets its entrance every time
main.addEventListener('click', e => {
  const t = e.target.closest?.('.mtabs [role="tab"]');
  if (t && t.getAttribute('aria-selected') !== 'true') panelPending = true;
}, true);

/* ---------- the timeline fills once on arrival ---------- */
(function timeline() {
  if (still.matches) return;
  const tl = document.getElementById('timeline');
  const ob = new MutationObserver(() => {
    const f = tl.querySelector('.tl-fill');
    if (!f) return;
    ob.disconnect();
    anim(f, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 -20px 0 0)' }], { duration: 1600, delay: 200 });
  });
  ob.observe(tl, { childList: true });
})();
