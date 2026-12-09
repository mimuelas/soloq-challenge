// Direction A, «Retransmisión»: broadcast choreography. Presentation only: it never changes text for good,
// never adds content and does nothing with prefers-reduced-motion.
// The page is painted by the app's JS on every route change and every data refresh, so a MutationObserver
// on #main picks up what appears; each choreography runs once per visit to a route (a refresh repaints silently).

const main = document.getElementById('main');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const WINDOW_MS = 6000; // after this long a visit counts as settled: later repaints are data refreshes
const OUT = 'cubic-bezier(.2, .8, .2, 1)';

let visitStart = performance.now();
let done = new Set();
let tabClick = 0;

/* ---------- decoration (always on, also with reduced motion) ---------- */
// The tower paints the position block in the player's colour: the colour lives on the row's avatar.
function decorate() {
  main.querySelectorAll('#board tbody tr, .pl-id').forEach(el => {
    const c = el.querySelector('.avatar')?.style.getPropertyValue('--c');
    if (c && el.style.getPropertyValue('--c') !== c) el.style.setProperty('--c', c);
  });
}

/* ---------- numbers that count up to their own text ---------- */
// Spanish formats: 8,1 · +420 · −10 · 27.687 · 74% · 16,6 k · +480 LP. Anything else is left alone.
const NUM = /^([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?(\s?%|\s?k|\s[a-zA-ZáéíóúñÁÉÍÓÚÑ ]{1,12})?$/;
function countUp(el, delay = 0, dur = 900) {
  if (el.children.length) return;
  const text = el.textContent;
  const m = text.trim().match(NUM);
  if (!m) return;
  const [, sign, intPart, dec = '', suffix = ''] = m;
  const dots = intPart.includes('.');
  const target = Number(intPart.replace(/\./g, '') + (dec ? '.' + dec : ''));
  if (!Number.isFinite(target) || target === 0) return;
  const lead = text.slice(0, text.indexOf(text.trim()));
  const fmt = v => {
    const fixed = v.toFixed(dec.length);
    let [i, d] = fixed.split('.');
    if (dots) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return lead + sign + i + (d ? ',' + d : '') + suffix;
  };
  let written = fmt(0);
  el.textContent = written;
  const t0 = performance.now() + delay;
  const step = now => {
    if (el.textContent !== written) return; // the app repainted it: hands off
    const k = Math.min(1, Math.max(0, (now - t0) / dur));
    const e = 1 - Math.pow(1 - k, 3);
    written = k >= 1 ? text : fmt(target * e);
    el.textContent = written;
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// counts once the element scrolls into view
const counter = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    counter.unobserve(en.target);
    countUp(en.target, Number(en.target.dataset.aDelay || 0));
  });
}, { threshold: .5 });
function countWhenSeen(els, delay = 0) {
  els.forEach((el, i) => { el.dataset.aDelay = String(delay + i * 40); counter.observe(el); });
}

/* ---------- captions: the slanted bar leads, the headline wipes in after it ---------- */
const captions = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    captions.unobserve(en.target);
    en.target.animate([
      { clipPath: 'inset(-20% 100% -20% -6%)' },
      { clipPath: 'inset(-20% -6% -20% -6%)' },
    ], { duration: 620, easing: 'cubic-bezier(.7, 0, .2, 1)', fill: 'backwards' });
  });
}, { threshold: .6 });

/* ---------- things that light up when their table scrolls in ---------- */
const lights = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    lights.unobserve(en.target);
    en.target._light?.();
  });
}, { threshold: .25 });
function whenSeen(el, fn) { el._light = fn; lights.observe(el); }

/* ---------- helpers ---------- */
const slideIn = (el, delay, from = -36, dur = 520) => el.animate([
  { transform: `translateX(${from}px)`, opacity: 0 },
  { transform: 'none', opacity: 1 },
], { duration: dur, delay, easing: OUT, fill: 'backwards' });

const wipe = (el, delay = 0, dur = 560) => el.animate([
  { clipPath: 'inset(0 100% 0 0)' },
  { clipPath: 'inset(0 0 0 0)' },
], { duration: dur, delay, easing: 'cubic-bezier(.7, 0, .2, 1)', fill: 'backwards' });

const grow = (el, delay, dur = 700, origin = 'left') => {
  el.style.transformOrigin = `${origin} center`;
  return el.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: dur, delay, easing: OUT, fill: 'backwards' });
};

/* ---------- choreographies, one per thing on screen ---------- */
const STEPS = [
  // home: the timing tower builds row by row, cell after cell, like a TV graphic
  ['tower', () => main.querySelectorAll('#board tbody tr'), rows => {
    rows.forEach((tr, i) => {
      [...tr.children].forEach((td, j) => slideIn(td, 120 + i * 85 + j * 18, j ? -24 : -48, j ? 460 : 520));
    });
    countWhenSeen([...main.querySelectorAll('#board .big')], 300);
  }],
  // home: the climb, each avatar travels from where it started to where it is now
  ['race', () => main.querySelectorAll('.race .lane-track .avatar'), avatars => {
    avatars.forEach((av, i) => {
      const track = av.closest('.lane-track');
      const start = track.querySelector('.lane-start');
      const bar = track.querySelector('.lane-bar');
      const tag = track.querySelector('.lane-tag');
      const delay = 200 + i * 90;
      if (start && av.style.left) {
        av.animate([{ left: start.style.left }, { left: av.style.left }], { duration: 1100, delay, easing: OUT, fill: 'backwards' });
      }
      if (bar) {
        const down = bar.classList.contains('down');
        bar.animate([
          { clipPath: down ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' },
          { clipPath: 'inset(0 0 0 0)' },
        ], { duration: 1100, delay, easing: OUT, fill: 'backwards' });
      }
      if (tag) tag.animate([{ opacity: 0, translate: '-8px 0' }, { opacity: 1, translate: '0 0' }], { duration: 380, delay: delay + 900, easing: OUT, fill: 'backwards' });
    });
  }],
  // home: the breaking-news bar
  ['lead', () => main.querySelectorAll('.news-item.lead a'), els => els.forEach(el => wipe(el, 150, 700))],
  // the evolution chart lines draw themselves
  ['lines', () => main.querySelectorAll('#chart .g-line, .chart .g-line'), lines => {
    whenSeen(lines[0].closest('.chart') || lines[0], () => lines.forEach((l, i) => {
      const len = l.getTotalLength?.() || 0;
      if (!len) return;
      l.animate([{ strokeDasharray: `${len} ${len}`, strokeDashoffset: len }, { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 }],
        { duration: 1300, delay: i * 70, easing: 'cubic-bezier(.4, 0, .2, 1)' });
    }));
  }],
  // award values and other big figures count up when seen
  ['awards', () => main.querySelectorAll('.award-value, .pl-tiles .stat b, .pl-swing b, .mm-total b, .pk-total'), els => countWhenSeen([...els])],
  // history: the first rows slide in
  ['mrows', () => main.querySelectorAll('.mlist > li, .mlist > .mrow, .recent > li'), rows => {
    [...rows].slice(0, 12).forEach((r, i) => slideIn(r, 80 + i * 45, -20, 420));
  }],
  // match: the scoreboard numbers and the two team sheets
  ['match-head', () => main.querySelectorAll('.mh-card'), cards => {
    cards.forEach((c, i) => wipe(c, 250 + i * 90, 600));
    countWhenSeen([...main.querySelectorAll('.mh-card .score')], 500);
  }],
  // pickem: the order builds like the tower
  ['pk', () => main.querySelectorAll('.pk-order .pk-row'), rows => rows.forEach((r, i) => slideIn(r, 100 + i * 70, -30, 460))],
  // compare: the best value of each row flashes purple when its table scrolls in; heat cells fill in a diagonal wave
  ['cmp', () => main.querySelectorAll('.cmp-table'), tables => tables.forEach(t => whenSeen(t, () => {
    t.querySelectorAll('tbody tr').forEach((tr, i) => tr.querySelectorAll('td.best').forEach(td => td.animate([
      { boxShadow: 'inset 0 0 0 80px var(--best)', color: '#fff' },
      { boxShadow: 'inset 3px 0 0 var(--best)' },
    ], { duration: 900, delay: 120 + i * 45, easing: 'ease-out', fill: 'backwards' })));
  }))],
  ['heat', () => main.querySelectorAll('.heat'), tables => tables.forEach(t => whenSeen(t, () => {
    t.querySelectorAll('tbody tr').forEach((tr, r) => tr.querySelectorAll('td').forEach((td, c) => td.animate([
      { opacity: 0, transform: 'scaleY(.2)' }, { opacity: 1, transform: 'none' },
    ], { duration: 360, delay: (r + c) * 22, easing: OUT, fill: 'backwards' })));
  }))],
  ['duel', () => main.querySelectorAll('.duel-bar i'), bars => bars.forEach((b, i) => grow(b, 100 + i * 25, 600, i % 2 ? 'right' : 'left'))],
  // player page: trend bars grow
  ['trends', () => main.querySelectorAll('.tr-bar > span, .role i span'), bars => {
    const host = bars[0].closest('.block') || bars[0];
    whenSeen(host, () => bars.forEach((b, i) => grow(b, i * 20, 650)));
  }],
];

// after a tab click on the match page, the new panel wipes in plate by plate
function panelIn() {
  const panel = main.querySelector('#m-panel');
  if (!panel) return;
  [...panel.children].slice(0, 6).forEach((el, i) => wipe(el, i * 70, 480));
}

function captionsIn() {
  main.querySelectorAll('h2:not([data-a-cap]), .chart-block h3:not([data-a-cap])').forEach(h => {
    h.dataset.aCap = '1';
    captions.observe(h);
  });
}

/* ---------- driver ---------- */
let queued = false;
function run() {
  queued = false;
  decorate();
  if (reduce.matches) return;
  const now = performance.now();
  if (tabClick && now - tabClick < 800) { tabClick = 0; panelIn(); }
  if (now - visitStart > WINDOW_MS) return;
  if (main.querySelector('.loading')) return; // skeleton still up: wait for the real content
  captionsIn();
  for (const [key, find, fn] of STEPS) {
    if (done.has(key)) continue;
    const els = find();
    if (!els.length) continue;
    done.add(key);
    try { fn([...els]); } catch (e) { /* decoration must never break the page */ }
  }
}
const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };

new MutationObserver(schedule).observe(main, { childList: true, subtree: true });
window.addEventListener('hashchange', () => {
  // a tab inside the match page rewrites the hash with replaceState (no event), so this is a real navigation
  visitStart = performance.now();
  done = new Set();
  schedule();
});
main.addEventListener('click', e => {
  if (e.target.closest('.mtabs [role="tab"]')) tabClick = performance.now();
});

// the light sweep across the masthead, once per page load
if (!reduce.matches) document.querySelector('.masthead')?.classList.add('swept');
schedule();
