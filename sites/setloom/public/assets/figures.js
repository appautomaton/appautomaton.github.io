/* SPDX-License-Identifier: AGPL-3.0-only
 *
 * The three threads that spell the name also draw what each tool does. They come in from the left edge of the
 * page, do one thing in each figure, close up again and run on into the cloth.
 *
 * A figure is told how far along it we are and how long it is, in the units of the mark. It gives back the
 * curve that all three threads follow (`bend`), how much of it one thread follows (`with`), how far that thread
 * leaves its place (`move`, down is positive) and how thick it is there (`thin`).
 */
import {PITCH, WIDTH, piece} from './mark.js';

const step = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const stay = (x, L, n = 130) => step(x, 0, n) * (1 - step(x, L - n, L));                   // Leaves the band, and comes back to it.
const wave = (x, period) => Math.sin(2 * Math.PI * x / period);
/** A tune in steps. `turns` says where each step begins and how high it is. */
const tune = (x, turns) => turns.reduce((y, [at, by]) => y - by * step(x, at, at + 95), 0);

export const FIGURES = {
  // The song comes apart. Every thread opens into three, and they all run by themselves.
  apart: {plies: 3, move: (x, L, t, j) => (t * 64 + j * 32) * stay(x, L, 300), thin: (x, L) => 1 - .56 * stay(x, L, 300)},
  // Above, the sound of three plucked notes. Below, the notes.
  notes: {
    move: (x, L, t) => {
      const on = stay(x, L, 110), first = 130, each = (L - 2 * first) / 3, n = Math.max(0, Math.min(2, Math.floor((x - first) / each))), since = x - first - n * each;
      if (t < 0) return -42 * on + (since > 0 && x < L - first ? 56 * Math.min(1, since / 34) * Math.exp(-since / (each * .42)) * wave(since, each / Math.max(2, Math.round(each / 122))) * (1 - step(since, each * .8, each)) : 0);
      return t > 0 ? 46 * on + tune(x, [[first - 50, -26], [first + each - 50, 74], [first + 2 * each - 50, -44], [L - 135, -4]]) : 0;
    },
    thin: (x, L, t) => t < 0 ? 1 - .34 * stay(x, L) : 1,
  },
  // Two recordings of the same thing, and one of them is smaller.
  smaller: {move: (x, L, t) => t * stay(x, L) * 50 + (t ? (t < 0 ? 58 : 20) * Math.sin(Math.PI * Math.min(1, Math.max(0, x / L))) ** 1.4 * wave(x - L / 2, 128) : 0), thin: (x, L, t) => t ? 1 - .3 * stay(x, L) : 1},
  // The same tune twice. The first time a voice wanders below it. The second time it sings along.
  sing: {
    bend: (x, L) => { const s = L / 2 - 60, turns = [[0, 44], [s * .25, 44], [s * .5, -44], [s * .75, -44]]; return tune(x - 40, turns) + tune(x - 40 - L / 2, turns); },
    with: (x, L, t) => t < 1 ? 1 : step(x, L * .47, L * .55),
    move: (x, L, t) => t < 1 ? 0 : (1 - step(x, L * .43, L * .54)) * step(x, 0, 160) * (62 + 30 * wave(x + 60, 430) + 19 * wave(x, 181)),
  },
  // The shape of one note on a synthesizer: it comes in, falls back a little, holds and lets go.
  warm: {bend: (x, L) => -150 * step(x, L * .1, L * .1 + 250) + 66 * step(x, L * .1 + 290, L * .1 + 520) + 84 * step(x, L * .9 - 230, L * .9)},
  // One thread pulled out of the three.
  alone: {
    move: (x, L, t) => { if (t < 1) return 0; const z = L * .36, d = Math.hypot(x - L / 2, 30), b = 20; return 142 / (z - 30) * b * Math.log(1 + Math.exp((z - d) / b)); },
    thin: (x, L, t) => t < 1 ? 1 - .5 * stay(x, L, 220) : 1 + .25 * stay(x, L, 220),
  },
};

/**
 * One row of threads.
 * @param end     how far the row runs, from x = 0
 * @param places  [{name, from, to}] the figures on it, from left to right
 */
export function drawRow(end, places) {
  const xs = []; let x = 0;
  for (const p of [...places, {from: end, to: end}]) { while (x < p.from) { xs.push(x); x = Math.min(p.from, x + 20); } while (x < p.to) { xs.push(x); x = Math.min(p.to, x + 6); } } xs.push(end);
  const pieces = [], here = x => places.find(p => x >= p.from && x <= p.to), plies = places.some(p => FIGURES[p.name].plies) ? [-1, 1, 0] : [0];
  for (const j of plies) for (const t of [-1, 0, 1]) {
    // A ply that lies in its thread need not be drawn, so the outer two exist only where the thread is open.
    const wide = [], line = xs.map(x => {
      const p = here(x), f = p && FIGURES[p.name], u = p ? x - p.from : 0, L = p ? p.to - p.from : 1; wide.push(WIDTH / 2 * (f?.thin?.(u, L, t, j) ?? 1));
      const share = f?.bend ? f.with?.(u, L, t) ?? 1 : 0, slope = share ? share * (f.bend(u + 2, L) - f.bend(u - 2, L)) / 4 : 0, n = Math.hypot(1, slope), o = t * PITCH + (f?.move?.(u, L, t, j) ?? 0);
      return [x - slope / n * o, (share ? share * f.bend(u, L) : 0) + o / n];
    });
    const points = line.map(([px, py], i) => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy) || 1; return [px, py, -dy / n, dx / n, wide[i]]; });
    const made = piece(points.map(p => p.slice(0, 4)), t + 1); made.wide = wide;
    if (!j) { pieces.push(made); continue; }
    for (const p of places.filter(p => FIGURES[p.name].plies)) { const a = xs.findIndex(x => x >= p.from), b = xs.findLastIndex(x => x <= p.to); pieces.push({...made, points: made.points.slice(a, b + 1), wide: wide.slice(a, b + 1)}); }
  }
  return pieces;
}
