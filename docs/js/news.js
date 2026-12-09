// «El parte»: the headlines of the last 24 hours on the home page, written from the data the page
// already has (state.json through the view, and stats.json rows for scores and rivals). Pure: no
// DOM, so it can be tested. Each headline: { kind, emoji, html, href, weight } (higher weight first).
import { esc, sign, rankName, score, playerHref } from './shared.js';
import { champName } from './ddragon.js';
import { madridMidnight, madridDay, lpSince } from './stats.js';

const DAY = 864e5;
const HOUR = 36e5;
const dec = x => x.toFixed(1).replace('.', ',');
const matchHref = id => `#/partida/${encodeURIComponent(id)}`;
const name = p => `<b style="color:${p.color}">${esc(p.name)}</b>`;
const champ = c => esc(champName(c));
const MULTI = { 3: 'un triple', 4: 'un cuádruple', 5: 'un PENTAKILL' };

function since(ms) {
  const h = Math.floor(ms / HOUR);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24), r = h % 24;
  return `${d} ${d === 1 ? 'día' : 'días'}${r ? ` y ${r} h` : ''}`;
}

// rows: stats.json rows (newest first) or null; shift: demo date shift for those rows and clips;
// clips: clips.json entries or null.
export function headlines(view, rows = null, now = Date.now(), shift = 0, clips = null) {
  const out = [];
  const add = (kind, emoji, html, href, weight) => out.push({ kind, emoji, html, href, weight });
  const players = view.players;
  const byKey = new Map(players.map(p => [String(p.key || '').toLowerCase(), p]));
  const dayAgo = now - DAY;
  const midnight = madridMidnight(now);

  // Streaks that are still alive.
  for (const p of players) {
    const c = p.streak?.current;
    if (!c || c.n < 3) continue;
    const last = p.games[p.games.length - 1];
    if (c.win) add('streak', '🔥', `${name(p)} lleva <b>${c.n} victorias seguidas</b>. ¿Alguien lo para?`, playerHref(p), 60 + c.n * 4);
    else add('tilt', '🧊', `${name(p)} encadena <b>${c.n} derrotas</b> seguidas: huele a tilt.`, last ? matchHref(last.id) : playerHref(p), 58 + c.n * 4);
  }

  // LP today: the best and the worst day.
  const today = players.map(p => ({ p, d: lpSince(p, midnight, view.start) })).filter(x => x.d && x.d.lp !== 0);
  if (today.length) {
    const up = today.reduce((a, b) => (b.d.lp > a.d.lp ? b : a));
    const down = today.reduce((a, b) => (b.d.lp < a.d.lp ? b : a));
    if (up.d.lp > 0) add('lpup', '📈', `${name(up.p)} es el que más sube hoy: <b class="up">${up.d.est ? '≈' : ''}${sign(up.d.lp)} LP</b>.`, playerHref(up.p), 50 + Math.min(30, up.d.lp / 10));
    if (down.d.lp < 0) add('lpdown', '📉', `${name(down.p)} se deja hoy <b class="down">${down.d.est ? '≈' : ''}${sign(down.d.lp)} LP</b>.`, playerHref(down.p), 48 + Math.min(30, -down.d.lp / 10));
  }

  // Division changes in the last 24 hours.
  for (const p of players) {
    if (p.current == null) continue;
    const before = (p.history || []).filter(h => Date.parse(h.t) <= dayAgo && score(h) != null).pop();
    if (!before) continue;
    const was = Math.floor(score(before) / 100), is = Math.floor(p.current / 100);
    if (is > was) add('promo', '⬆️', `${name(p)} sube a <b>${esc(rankName(p.rank))}</b>.`, playerHref(p), 70);
    else if (is < was) add('demo', '⬇️', `${name(p)} baja a <b>${esc(rankName(p.rank))}</b>. Duro.`, playerHref(p), 68);
  }

  // The fight for each place: neighbours in the standings within 50 LP.
  const ranked = view.order.filter(p => p.current != null);
  for (let i = 0; i + 1 < ranked.length; i++) {
    const a = ranked[i], b = ranked[i + 1];
    const gap = a.current - b.current;
    if (gap > 50) continue;
    const what = i === 0 ? 'el liderato' : b === view.lastPlace ? 'no ser el último' : `el ${i + 1}.º puesto`;
    add('gap', '⚔️', gap === 0 ? `${name(a)} y ${name(b)} están <b>empatados a LP</b>: se juegan ${what}.`
      : `${name(b)} está a <b>${gap} LP</b> de ${name(a)}: se juegan ${what}.`, playerHref(b), (i === 0 ? 66 : 52) + (50 - gap) / 5);
  }

  // Games of the last 24 hours (stats.json rows: score, rival, multikills).
  const recent = (rows || []).map(r => ({ ...r, end: r.end + shift, start: r.start + shift })).filter(r => r.end >= dayAgo && !r.remake);
  const ents = recent.flatMap(r => (r.players || []).map(e => ({ r, e, p: byKey.get(e.key) }))).filter(x => x.p);
  const scored = ents.filter(x => x.e.score != null);
  if (scored.length) {
    const best = scored.reduce((a, b) => (b.e.score > a.e.score ? b : a));
    const worst = scored.reduce((a, b) => (b.e.score < a.e.score ? b : a));
    add('best', '🏆', `Partidón de ${name(best.p)}: <b>${best.e.k}/${best.e.d}/${best.e.a}</b> con ${champ(best.e.champion)}${best.e.vs ? ` contra ${champ(best.e.vs)}` : ''} (nota ${dec(best.e.score)}).`, matchHref(best.r.id), 62);
    if (worst !== best && worst.e.score < 4) add('worst', '🤡', `${name(worst.p)} firma un <b>${worst.e.k}/${worst.e.d}/${worst.e.a}</b> con ${champ(worst.e.champion)} (nota ${dec(worst.e.score)}). Mejor no hablar de ello.`, matchHref(worst.r.id), 56);
  }
  for (const x of ents) {
    if (x.e.multi >= 3) add('multi', x.e.multi === 5 ? '💥' : '⚡', `${name(x.p)} se marca ${MULTI[x.e.multi]} con ${champ(x.e.champion)}.`, matchHref(x.r.id), 64 + x.e.multi * 3);
  }
  // Pings (games stored before pings have none): the rudest "?" and the noisiest game of the day.
  const rude = ents.filter(x => x.e.q >= 5).sort((a, b) => b.e.q - a.e.q)[0];
  if (rude) add('rude', '🤬', `${name(rude.p)} echa <b>${rude.e.q} «?»</b> a su equipo con ${champ(rude.e.champion)}. Maleducado.`, matchHref(rude.r.id), 55 + Math.min(10, rude.e.q / 2));
  const loud = ents.filter(x => x.e.pings >= 40 && x !== rude).sort((a, b) => b.e.pings - a.e.pings)[0];
  if (loud) add('loud', '📣', `${name(loud.p)} hace <b>${loud.e.pings} pings</b> en una partida con ${champ(loud.e.champion)}. Que alguien le quite el ratón.`, matchHref(loud.r.id), 53);
  const deaths = ents.filter(x => x.e.d >= 10).sort((a, b) => b.e.d - a.e.d)[0];
  if (deaths) add('feed', '💀', `${name(deaths.p)} muere <b>${deaths.e.d} veces</b> con ${champ(deaths.e.champion)}. Donante oficial.`, matchHref(deaths.r.id), 54 + deaths.e.d);

  // Face to face in the last 24 hours: two of the six on opposite teams.
  for (const r of recent) {
    const ps = (r.players || []).filter(e => byKey.has(e.key));
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], b = ps[j];
        if (a.team === b.team) continue;
        const w = a.win ? a : b, l = a.win ? b : a;
        add('h2h', '🥊', `${name(byKey.get(w.key))} gana a ${name(byKey.get(l.key))} cara a cara (${champ(w.champion)} contra ${champ(l.champion)}).`, matchHref(r.id), 65);
      }
    }
  }

  // Activity: who plays the most today, and who has gone missing.
  const todayGames = players.map(p => ({ p, n: p.games.filter(g => g.end >= midnight).length })).sort((a, b) => b.n - a.n);
  const total = todayGames.reduce((s, x) => s + x.n, 0);
  if (total) add('volume', '🎮', `Hoy van <b>${total} partidas</b>; ${name(todayGames[0].p)} lleva ${todayGames[0].n}.`, `#/partidas?desde=${madridDay(now)}`, 40);
  for (const p of players) {
    if (!p.last) {
      if (now - view.start > DAY) add('ghost', '👻', `${name(p)} aún no ha jugado ni una partida del reto.`, playerHref(p), 57);
      continue;
    }
    const gone = now - p.last;
    if (gone > DAY && !p.live) add('ghost', '👻', `${name(p)} no juega desde hace <b>${since(gone)}</b>. ¿Sigue vivo?`, playerHref(p), 45 + Math.min(20, gone / DAY * 5));
  }
  // New clips of the last 24 hours.
  for (const c of clips || []) {
    const at = Date.parse(c.at) + shift;
    if (!(at >= dayAgo)) continue;
    const who = (c.players || []).map(k => byKey.get(k)).filter(Boolean);
    const first = who[0];
    add('clip', '🎬', `Clip nuevo${who.length ? ` de ${who.map(name).join(', ')}` : ''}: <b>«${esc(c.title || 'sin título')}»</b>${c.by ? ` (lo sube ${esc(c.by)})` : ''}.`,
      first ? `#/clips?jugador=${encodeURIComponent(String(first.key).toLowerCase())}` : '#/clips', 63);
  }
  return out.sort((a, b) => b.weight - a.weight);
}
