// «Jugando ahora»: who was in a game at the last collector pass (every 2-3 min while someone plays soloQ, ~20 min otherwise), never presented
// as live: the time since the pass is always shown. Used by the home page (standings and race)
// and by the top of the history page.
import { esc, ago, champImg, queueName, liveMinute, liveChamp, playerLink, champLink, avatar } from './shared.js';
import { DDRAGON } from './ddragon.js';

// #/directo/<gameId>: the analysis of the ten players (docs/js/live-game.js). Entries written before the
// collector stored the game id have no page.
export const liveHref = e => (e?.gameId ? `#/directo/${encodeURIComponent(e.gameId)}` : '');

export function liveInfo(e) {
  const row = liveChamp(e);
  const min = liveMinute(e);
  return {
    row,
    champ: row ? row.name : 'campeón por cargar',
    icon: row ? champImg(row.id, 'live-champ', 22) : '',
    when: min == null ? 'en la pantalla de carga' : `min ${min} aprox.`,
    seen: `visto ${ago(e.seen)}`,
    queue: e.soloQ ? '' : `${queueName(e.queueId)}, no cuenta`,
    href: liveHref(e),
  };
}

// Line under the Riot ID in the standings.
export function liveLine(p) {
  if (!p.live) return '';
  const i = liveInfo(p.live);
  const queue = i.queue ? `<span class="live-queue">${esc(i.queue)}</span>` : '';
  const champ = i.row ? champLink(i.row.id, p.key, i.champ) : esc(i.champ);
  const go = i.href ? `<a class="live-go" href="${esc(i.href)}">Analizar la partida</a>` : '';
  return `<div class="live" title="Dato de la última actualización (cada pocos minutos mientras alguien juega), no es en directo">${i.icon}<span class="live-label">Jugando ahora</span>${queue}<span class="live-meta">${champ}, ${esc(i.when)} · ${esc(i.seen)}</span>${go}</div>`;
}

// Short tag next to the name in the race.
export function liveChip(p) {
  if (!p.live) return '';
  const i = liveInfo(p.live);
  const title = `Jugando ahora: ${i.champ}${i.queue ? ` (${i.queue})` : ''}, ${i.when}, ${i.seen}`;
  const inner = `${i.icon}<span>${p.live.soloQ ? 'jugando' : `en ${esc(queueName(p.live.queueId))}`}</span>`;
  return i.href
    ? `<a class="live-chip" href="${esc(i.href)}" title="${esc(`${title}. Ver el análisis de la partida`)}">${inner}</a>`
    : `<span class="live-chip" title="${esc(title)}">${inner}</span>`;
}

// Strip for the top of the history: one card per player in a game, or one quiet line.
export function liveStrip(v) {
  const now = (v?.order || []).filter(p => p.live);
  if (!now.length) return '<p class="live-none"><span class="live-dot" aria-hidden="true"></span>Ahora mismo no está jugando nadie del reto.</p>';
  const cards = now.map(p => {
    const i = liveInfo(p.live);
    const champ = i.row ? champLink(i.row.id, p.key, i.champ) : esc(i.champ);
    return `<li class="live-card" style="--c:${p.color}">
      ${playerLink(p, avatar(p), 'live-av')}
      <div class="live-card-main">
        <span class="live-card-name">${playerLink(p)}${i.queue ? ` <span class="live-queue">${esc(i.queue)}</span>` : ''}</span>
        <span class="live-card-sub">${i.icon}${champ} · ${esc(i.when)}</span>
        <small>${esc(i.seen)}</small>
        ${i.href ? `<a class="live-go" href="${esc(i.href)}">Analizar la partida</a>` : ''}
      </div>
    </li>`;
  }).join('');
  return `<div class="live-strip"><p class="live-strip-h"><span class="live-dot on" aria-hidden="true"></span><span class="live-label">Jugando ahora</span><span class="muted">dato de la última actualización, cada pocos minutos</span></p>
    <ul class="live-cards">${cards}</ul></div>`;
}

// Home: one card per live game (several challenge players in one game share it), linking to its analysis.
export function liveGames(v) {
  const games = new Map();
  for (const p of v?.order || []) {
    if (!p.live?.gameId) continue;
    if (!games.has(p.live.gameId)) games.set(p.live.gameId, []);
    games.get(p.live.gameId).push(p);
  }
  if (!games.size) return '';
  const cards = [...games.entries()].map(([id, ps]) => {
    const e = ps[0].live;
    const i = liveInfo(e);
    const row = i.row;
    const bg = row ? `${DDRAGON}/cdn/img/champion/splash/${row.id}_0.jpg` : '';
    const who = ps.map(p => {
      const c = liveChamp(p.live);
      return `<span class="lgc-p" style="--c:${p.color}">${avatar(p)}<span><b>${esc(p.name)}</b><small>${esc(c ? c.name : '')}</small></span></span>`;
    }).join('');
    return `<li><a class="lgc" href="${esc(liveHref(e))}"${bg ? ` style="--splash:url('${esc(bg)}')"` : ''}>
      <span class="lgc-top"><span class="live-dot on" aria-hidden="true"></span><span class="live-label">En directo</span><span class="lgc-meta">${esc(e.soloQ ? 'soloQ' : queueName(e.queueId))} · ${esc(i.when)}</span></span>
      <span class="lgc-who">${who}</span>
      <span class="lgc-go">Ver el análisis de los 10 jugadores →</span>
    </a></li>`;
  }).join('');
  return `<ul class="lgc-list" aria-label="Partidas en directo">${cards}</ul>`;
}
