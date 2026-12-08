// Summoner's Rift minimap: Data Dragon's map11.png with an SVG layer on top, in map units.
// Shared by the player page (heat cells of kills and deaths) and the replay (u8: points that move).
//
// Riot positions go from about (-120, -120) to (14870, 14980) (community bounds, see
// knowledge/riot-api.md), with y growing upwards (blue base bottom-left). The SVG viewBox is
// the image itself (0..SIZE on both axes, y down), so toPixel() is the only conversion.
import { DDRAGON, dd } from './ddragon.js';

export const MAP_BOUNDS = { minX: -120, minY: -120, maxX: 14870, maxY: 14980 };
export const MAP_SIZE = 512; // map11.png is 512 x 512

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Pure: Riot map coordinates -> pixel on a square map of `size` px (y flipped).
export function toPixel(x, y, size = MAP_SIZE, b = MAP_BOUNDS) {
  return [
    ((x - b.minX) / (b.maxX - b.minX)) * size,
    (1 - (y - b.minY) / (b.maxY - b.minY)) * size,
  ];
}

// Towers and inhibitors of Summoner's Rift (owner team, kind, lane, map position). Positions are the
// ones Riot writes in BUILDING_KILL events: every distinct one across the 65 stored games of the
// challenge (08/12/2026), always the same 28 points. Inhibitors respawn 5 minutes after falling.
export const STRUCTURES = [
  [100, 'OUTER_TURRET', 'TOP_LANE', 981, 10441], [100, 'INNER_TURRET', 'TOP_LANE', 1512, 6699], [100, 'BASE_TURRET', 'TOP_LANE', 1167, 4274],
  [100, 'OUTER_TURRET', 'MID_LANE', 5846, 6396], [100, 'INNER_TURRET', 'MID_LANE', 5048, 4812], [100, 'BASE_TURRET', 'MID_LANE', 3651, 3696],
  [100, 'OUTER_TURRET', 'BOT_LANE', 10504, 1029], [100, 'INNER_TURRET', 'BOT_LANE', 6919, 1483], [100, 'BASE_TURRET', 'BOT_LANE', 4281, 1253],
  [100, 'NEXUS_TURRET', 'MID_LANE', 1758, 2246], [100, 'NEXUS_TURRET', 'MID_LANE', 2177, 1807],
  [100, 'INHIBITOR', 'TOP_LANE', 1172, 3583], [100, 'INHIBITOR', 'MID_LANE', 3191, 3233], [100, 'INHIBITOR', 'BOT_LANE', 3462, 1246],
  [200, 'OUTER_TURRET', 'TOP_LANE', 4318, 13875], [200, 'INNER_TURRET', 'TOP_LANE', 7943, 13411], [200, 'BASE_TURRET', 'TOP_LANE', 10481, 13650],
  [200, 'OUTER_TURRET', 'MID_LANE', 8955, 8510], [200, 'INNER_TURRET', 'MID_LANE', 9767, 10113], [200, 'BASE_TURRET', 'MID_LANE', 11134, 11207],
  [200, 'OUTER_TURRET', 'BOT_LANE', 13861, 4516], [200, 'INNER_TURRET', 'BOT_LANE', 13327, 8226], [200, 'BASE_TURRET', 'BOT_LANE', 13624, 10572],
  [200, 'NEXUS_TURRET', 'MID_LANE', 12611, 13084], [200, 'NEXUS_TURRET', 'MID_LANE', 13052, 12612],
  [200, 'INHIBITOR', 'TOP_LANE', 11275, 13657], [200, 'INHIBITOR', 'MID_LANE', 11593, 11669], [200, 'INHIBITOR', 'BOT_LANE', 13599, 11319],
].map(([team, kind, lane, x, y]) => ({ team, kind, lane, x, y }));

// Where champions respawn (about the middle of the frame-0 positions of each team).
export const FOUNTAIN = { 100: { x: 550, y: 500 }, 200: { x: 14300, y: 14400 } };

export const mapUrl =() => (dd.version ? `${DDRAGON}/cdn/${encodeURIComponent(dd.version)}/img/map/map11.png` : '');

// Pure: heat cells [[cellX, cellY, count]] (cells of `cell` map units, as in stats.json) ->
// rectangles in pixels with an opacity that grows with the count (one hue, light -> strong).
export function cellRects(cells, cell, size = MAP_SIZE) {
  const max = Math.max(1, ...cells.map(c => c[2]));
  return cells.map(([cx, cy, n]) => {
    const [x0, y1] = toPixel(cx * cell, cy * cell, size);
    const [x1, y0] = toPixel((cx + 1) * cell, (cy + 1) * cell, size);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, n, cx, cy, alpha: 0.28 + 0.62 * (n / max) };
  });
}

// Static SVG of the map with heat cells and/or points. opts = {
//   cells: [[cx, cy, n]], cell: 500, color: 'var(--loss)', label: 'aria label',
//   points: [{ x, y, color, r?, title? }]   // map units
// }
export function minimapSvg(opts) {
  const S = MAP_SIZE;
  const url = mapUrl();
  const out = [];
  out.push(url ? `<image href="${esc(url)}" x="0" y="0" width="${S}" height="${S}" preserveAspectRatio="none"/>` : `<rect class="mm-bg" x="0" y="0" width="${S}" height="${S}"/>`);
  out.push(`<rect class="mm-shade" x="0" y="0" width="${S}" height="${S}"/>`);
  if (opts.cells?.length) {
    for (const r of cellRects(opts.cells, opts.cell || 500, S)) {
      out.push(`<rect class="mm-cell" x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" rx="3" style="fill:${opts.color};fill-opacity:${r.alpha.toFixed(2)}" data-n="${r.n}" data-cx="${r.cx}" data-cy="${r.cy}"><title>${r.n} ${r.n === 1 ? 'vez' : 'veces'}</title></rect>`);
    }
  }
  for (const p of opts.points || []) {
    const [px, py] = toPixel(p.x, p.y, S);
    out.push(`<circle class="mm-pt" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${p.r || 6}" style="fill:${p.color}">${p.title ? `<title>${esc(p.title)}</title>` : ''}</circle>`);
  }
  if (opts.layers) out.push(opts.layers); // raw SVG already in pixels (the replay's structures, markers and champions)
  return `<svg class="mm-svg${opts.cls ? ` ${esc(opts.cls)}` : ''}" viewBox="0 0 ${S} ${S}" role="img" aria-label="${esc(opts.label || 'Minimapa')}">${out.join('')}</svg>`;
}
