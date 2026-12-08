// Hash router: #/, #/partidas, #/partida/<id>, #/jugador/<clave>, #/pickem, #/normas.
// Each page is { title?, mount(root, params), update(root, params), unmount?() }.
import { esc, store, DEMO } from './shared.js';
import { homePage, playerPage } from './home.js';
import { rulesPage } from './rules.js';

function soon(title, text) {
  const page = {
    title,
    mount(root) {
      root.innerHTML = `<section class="block soon" aria-labelledby="soon-h">
        <div class="block-head"><h2 id="soon-h">${esc(title)}</h2></div>
        <p class="empty">Próximamente. ${esc(text)} <a href="#/">Volver a la portada</a></p>
      </section>`;
    },
    update() { /* nothing to refresh */ },
  };
  return page;
}

const notFound = {
  title: 'Página no encontrada',
  mount(root) {
    root.innerHTML = `<section class="block"><div class="block-head"><h2>Página no encontrada</h2></div>
      <p class="empty">Esta dirección no existe en la web del reto. <a href="#/">Volver a la portada</a></p></section>`;
  },
  update() {},
};

const ROUTES = [
  { name: 'home', nav: 'home', re: /^\/?$/, page: homePage },
  { name: 'partidas', nav: 'partidas', re: /^\/partidas\/?$/, page: soon('Partidas', 'Aquí estará el historial completo de partidas del reto, con filtros por jugador, campeón, rol y resultado.') },
  { name: 'partida', nav: 'partidas', re: /^\/partida\/([^/]+)\/?$/, keys: ['id'], page: soon('Partida', 'Aquí verás el detalle de cada partida: los diez jugadores, estadísticas, gráficas y la repetición en el minimapa.') },
  { name: 'jugador', nav: null, re: /^\/jugador\/([^/]+)\/?$/, keys: ['key'], page: playerPage },
  { name: 'pickem', nav: 'pickem', re: /^\/pickem\/?$/, page: soon('Pickem', 'Aquí se votarán las apuestas del reto y se verá quién va acertando.') },
  { name: 'normas', nav: 'normas', re: /^\/normas\/?$/, page: rulesPage },
];

function resolve() {
  const raw = location.hash.replace(/^#/, '').split('?')[0];
  let path;
  try { path = decodeURIComponent(raw); } catch { path = raw; } // malformed %-escapes in a hand-typed URL
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (m) {
      const params = {};
      (r.keys || []).forEach((k, i) => { params[k] = m[i + 1]; });
      return { route: r, params };
    }
  }
  return { route: { name: 'notfound', nav: null, page: notFound }, params: {} };
}

let current = null;
let root = null;

function setTitle() {
  const base = store.view?.challenge?.name || 'SoloQ Challenge';
  const page = current?.route.page;
  const name = page?.title && current.route.name !== 'jugador' ? `${page.title} · ${base}` : base;
  const player = current?.route.name === 'jugador'
    ? store.view?.players.find(p => String(p.key || '').toLowerCase() === String(current.params.key || '').toLowerCase())
    : null;
  const full = player ? `${player.name} · ${base}` : name;
  document.title = DEMO ? `${full} (demo)` : full;
}

function markNav(nav) {
  document.querySelectorAll('[data-nav]').forEach(a => {
    if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function go() {
  const next = resolve();
  if (current?.route.page.unmount) current.route.page.unmount();
  current = next;
  root.dataset.route = next.route.name;
  markNav(next.route.nav);
  next.route.page.mount(root, next.params);
  setTitle();
  window.scrollTo(0, 0);
}

// Repaints the current page with fresh data (called after every load or recompute).
export function refresh() {
  if (!current) return;
  current.route.page.update(root, current.params);
  setTitle();
}

export function startRouter(el) {
  root = el;
  window.addEventListener('hashchange', go);
  go();
}
