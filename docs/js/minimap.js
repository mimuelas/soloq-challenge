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

export const mapUrl = () => (dd.version ? `${DDRAGON}/cdn/${encodeURIComponent(dd.version)}/img/map/map11.png` : '');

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
  return `<svg class="mm-svg" viewBox="0 0 ${S} ${S}" role="img" aria-label="${esc(opts.label || 'Minimapa')}">${out.join('')}</svg>`;
}
