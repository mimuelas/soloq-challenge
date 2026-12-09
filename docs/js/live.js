// «Jugando ahora»: who was in a game at the last collector pass (every 2-3 min while someone plays soloQ, ~20 min otherwise), never presented
// as live: the time since the pass is always shown. Used by the home page (standings and race)
// and by the top of the history page.
import { esc, ago, champImg, queueName, liveMinute, liveChamp, playerLink, champLink, avatar } from './shared.js';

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
  };
}

// Line under the Riot ID in the standings.
export function liveLine(p) {
  if (!p.live) return '';
  const i = liveInfo(p.live);
  const queue = i.queue ? `<span class="live-queue">${esc(i.queue)}</span>` : '';
  const champ = i.row ? champLink(i.row.id, p.key, i.champ) : esc(i.champ);
  return `<div class="live" title="Dato de la última actualización (cada pocos minutos mientras alguien juega), no es en directo">${i.icon}<span class="live-label">Jugando ahora</span>${queue}<span class="live-meta">${champ}, ${esc(i.when)} · ${esc(i.seen)}</span></div>`;
}

// Short tag next to the name in the race.
export function liveChip(p) {
  if (!p.live) return '';
  const i = liveInfo(p.live);
  const title = `Jugando ahora: ${i.champ}${i.queue ? ` (${i.queue})` : ''}, ${i.when}, ${i.seen}`;
  return `<span class="live-chip" title="${esc(title)}">${i.icon}<span>${p.live.soloQ ? 'jugando' : `en ${esc(queueName(p.live.queueId))}`}</span></span>`;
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
      </div>
    </li>`;
  }).join('');
  return `<div class="live-strip"><p class="live-strip-h"><span class="live-dot on" aria-hidden="true"></span><span class="live-label">Jugando ahora</span><span class="muted">dato de la última actualización, cada pocos minutos</span></p>
    <ul class="live-cards">${cards}</ul></div>`;
}
