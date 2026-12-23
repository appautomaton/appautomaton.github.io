/* SPDX-License-Identifier: AGPL-3.0-only
 *
 * The Setloom mark: three threads that run side by side and spell the name. A band is one middle line made
 * of straights and quarter turns. Moving it sideways keeps every thread a true arc, so the three never touch.
 * The last stroke of the m doesn't stop at the foot of the letter. It goes on wherever the page needs it.
 */
export const WIDTH = 22, PITCH = 32, GAP = 9, HALF = PITCH + WIDTH / 2, R = 61, TOP = 134, MID = 256, BASE = 378, ASC = TOP - 128;

export class Band {
  constructor(x, y, heading) { this.from = [x, y, heading]; this.steps = []; }
  go(n) { if (n > 0) this.steps.push([0, n]); return this; }
  left(r = R, degrees = 90) { this.steps.push([-1, r, degrees]); return this; }
  right(r = R, degrees = 90) { this.steps.push([1, r, degrees]); return this; }
  /** Points along the thread that lies o to the right of travel, each with the direction across it. */
  points(o, spacing = 5) {
    let [x, y, h] = this.from; const out = [], rad = Math.PI / 180;
    const add = (px, py, angle) => { const nx = -Math.sin(angle * rad), ny = Math.cos(angle * rad); out.push([px + o * nx, py + o * ny, nx, ny]); };
    add(x, y, h);
    for (const [side, size, degrees] of this.steps) {
      if (!side) {
        const n = Math.max(1, Math.ceil(size / 24)), dx = Math.cos(h * rad), dy = Math.sin(h * rad);
        for (let i = 1; i <= n; i++) add(x + dx * size * i / n, y + dy * size * i / n, h);
        x += dx * size; y += dy * size;
      } else {
        const cx = x - side * size * Math.sin(h * rad), cy = y + side * size * Math.cos(h * rad), n = Math.max(4, Math.ceil(size * degrees * rad / spacing));
        for (let i = 1; i <= n; i++) { const a = h + side * degrees * i / n; add(cx + side * size * Math.sin(a * rad), cy - side * size * Math.cos(a * rad), a); }
        h += side * degrees; x = cx + side * size * Math.sin(h * rad); y = cy - side * size * Math.cos(h * rad);
      }
    }
    return out;
  }
}

/** Turn points into a piece of thread. `cover` 1 clears room around it, 2 is the shadow it throws. */
export function piece(points, thread, start = 0, {cover = 0, half = WIDTH / 2, ring = false} = {}) {
  let along = start; const line = points.map((p, i) => { if (i) along += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]); return [...p, along - (ring ? start : 0)]; });
  return {thread, half, cover, ring: ring ? along - start : 0, points: line, end: along};
}

/**
 * @param lead   how far the threads run in from the left before the s
 * @param tail   (band) => band, what the last stroke does below the foot of the m
 * @param shade  how much of that stroke lies on something and throws a shadow
 * @returns {pieces, end, right, top, foot} in the units of the drawing, the first letter starting at x = 0
 */
export function drawMark({lead = 200, tail = band => band.go(HALF), shade = 0} = {}) {
  const pieces = [], sides = [PITCH, 0, -PITCH]; let order = 0, x = 0;
  const thread = (points, which, start, options) => { const p = piece(points, which, start, options); pieces.push(p); return p.end; };
  // Thread 0 is the outer one on the right of travel. `back` draws a band that was laid out from its far end.
  const band = (b, {back = false, start = order, flip = 1, ring = false} = {}) => Math.max(...sides.map((o, i) => { const p = b.points(o * flip); return thread(back ? p.reverse() : p, i, start, {ring}); }));
  const space = 34;
  let xl = HALF + R, xr = xl + 52;                                                         // s
  order = band(new Band(xr + R + 8, TOP, 180).go(xr + R + 8 - xl).left().left().go(xr - xl).right().right().go(xr + lead), {back: true, start: 0}) - 420; x = xr + R + HALF + space;
  let c = x + HALF + 122; const bar = c - 52, turn = c + 14;                               // e
  band(new Band(bar, MID, 0).go(turn - bar).left().left().go(turn - c).left(122).left(122).go(14 + R + HALF - 8)); order += 300; x = turn + R + HALF + space;
  let stem = x + 54 + HALF; const x0 = x, x1 = stem + R + 34, head = ASC + 40, cut = PITCH / 2;   // t, woven over and under
  sides.forEach((ox, i) => {
    const tx = stem - ox; let y = head;
    sides.forEach((oy, j) => { if ((i + j) % 2) { const cy = TOP - oy; thread(new Band(tx, y, 90).go(cy - cut - y).points(0), i, order + y - head); y = cy + cut; } });
    thread(new Band(stem, y, 90).go(BASE - R - y).left().go(34).points(ox), i, order + y - head);
  });
  sides.forEach((oy, j) => {
    const y = TOP - oy; let from = x0;
    sides.forEach((ox, i) => { if ((i + j) % 2 === 0) { const cx = stem - ox; thread(new Band(from, y, 0).go(cx - cut - from).points(0), j, order + from - x0 + 120); from = cx + cut; } });
    thread(new Band(from, y, 0).go(x1 - from).points(0), j, order + from - x0 + 120);
  });
  order += 300; x = x1 + space; stem = x + HALF;                                           // l
  band(new Band(stem, ASC - 40, 90).go(BASE - R - ASC + 40).left().go(24)); order += 250; x = stem + R + 24 + space;
  for (let i = 0; i < 2; i++) {                                                            // o o
    c = x + HALF + 122; band(new Band(c, TOP, 180).left(122).left(122).left(122).left(122), {ring: true}); order += 300; x = c + 122 + HALF + space;
  }
  const a = x + HALF, b = a + 126; c = a + 252;                                            // m
  band(new Band(b, BASE + HALF, 270).go(BASE + HALF - TOP), {start: order + 260});
  const last = tail(new Band(a, BASE + HALF, 270).go(BASE + HALF - TOP - R).right().go(c - a - 2 * R).right().go(BASE - TOP - R));
  sides.forEach((o, i) => {
    const line = last.points(-o), all = piece(line, i, order), foot = all.points.findIndex((p, k) => k > 8 && p[1] > BASE);
    pieces.push({...piece(line.slice(0, foot), i, order, {cover: 1, half: WIDTH / 2 + GAP})});
    if (shade) pieces.push({...all, cover: 2, half: WIDTH, points: all.points.filter(p => p[4] > all.end - shade - 24).map(p => [p[0] + 7, p[1] + 5, ...p.slice(2)])});
  });
  const end = Math.max(...sides.map((o, i) => thread(last.points(-o), i, order)));
  return {pieces, end, right: c + HALF, top: ASC - 40, foot: BASE + HALF};
}
