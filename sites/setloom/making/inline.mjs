// Writes the name into the page as an SVG, so it is there before any script has run.   node making/inline.mjs public/index.html
// Every thread is made of straights and true arcs, so each piece fits in a line of text.
import {readFileSync, writeFileSync} from 'node:fs'; import {Band, drawMark} from '../public/assets/mark.js';
const n = v => +v.toFixed(1), points = Band.prototype.points, colours = ['#5fe3ff', '#a58bff', '#ff4fa3'], night = '#070912', drawn = [];
Band.prototype.points = function (o, spacing) {
  let [x, y, h] = this.from; const r = Math.PI / 180, at = () => `${n(x - o * Math.sin(h * r))} ${n(y + o * Math.cos(h * r))}`; let d = `M${at()}`;
  for (const [side, size, degrees] of this.steps) {
    if (!side) { x += Math.cos(h * r) * size; y += Math.sin(h * r) * size; d += `L${at()}`; continue; }
    const cx = x - side * size * Math.sin(h * r), cy = y + side * size * Math.cos(h * r), a = h + side * degrees; x = cx + side * size * Math.sin(a * r); y = cy - side * size * Math.cos(a * r); h = a;
    d += `A${n(size - side * o)} ${n(size - side * o)} 0 0 ${side > 0 ? 1 : 0} ${at()}`;
  }
  const out = points.call(this, o, spacing); drawn.push([out[0], out.at(-1), d]); return out;
};
const m = drawMark({lead: 400, tail: b => b.go(43)}), same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < .1;
const path = p => { const a = p.points[0], b = p.points.at(-1), hit = drawn.find(([from, to]) => p.cover ? same(from, a) && !same(to, b) : same(from, a) && same(to, b) || same(from, b) && same(to, a)); if (!hit) throw new Error('A thread has no outline.'); return hit[2]; };
const svg = `<svg viewBox="0 ${m.top} ${m.right} ${m.foot - m.top}" fill="none" aria-hidden="true">${m.pieces.filter(p => p.cover !== 2).map(p => `<path d="${path(p)}" stroke="${p.cover ? night : colours[p.thread]}" stroke-width="${p.half * 2}"/>`).join('')}</svg>`;
const page = readFileSync(process.argv[2], 'utf8'); writeFileSync(process.argv[2], page.replace(/<!-- mark -->(?:<svg[\s\S]*?<\/svg>)?/, `<!-- mark -->${svg}`)); console.log('mark', svg.length, 'bytes');
