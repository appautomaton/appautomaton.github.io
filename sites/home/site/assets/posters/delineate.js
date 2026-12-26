// A garden in pen and watercolour, seen from the ground: irises by day, crinum lilies by night.
//
// The plants are delineate's own drawings (delineate.json, made by delineate.make.ts). Everything is
// drawn in one pass, back to front, into two layers: pigment as density, so that one wash over
// another darkens the way glazes do, and ink. A second pass lays both on the paper.

export const type = {
  family: 'Gambetta',
  weight: 401, // Fontshare numbers its italics one above the upright
  size: 1.08,
  spacing: '-0.025em',
  ink: {day: '#1d2a38', night: '#eaf3ec'},
}

// ---------------------------------------------------------------- pigments
// Day: the colour of a full wash on white paper. Night: the light the same wash gives back.
// The last number is how strongly each is laid on.
const PIGMENTS = {
  ink: [[.2, .2, .3, 1], [.8, .9, .9, 1]],
  leaf: [[.37, .57, .2, .95], [.26, .6, .44, .62]],
  blade: [[.27, .54, .43, .9], [.2, .56, .56, .6]],
  young: [[.64, .77, .24, .85], [.5, .8, .5, .62]],
  fall: [[.3, .19, .66, 1.05], [.4, .34, .98, .8]],
  standard: [[.47, .34, .8, .8], [.58, .52, 1, .74]],
  arm: [[.66, .54, .88, .6], [.8, .76, 1, .8]],
  blue: [[.33, .4, .84, .9], [.42, .56, 1, .8]],
  yellow: [[1, .77, .05, .9], [1, .84, .4, .66]],
  straw: [[.8, .69, .4, .8], [.56, .68, .56, .6]],
  rust: [[.62, .37, .2, .8], [.62, .5, .42, .6]],
  white: [[.74, .8, .88, .5], [.9, .97, 1, 1]],
  rose: [[.86, .5, .62, .5], [.95, .7, .86, .6]],
  mist: [[.52, .7, .78, .5], [.12, .4, .46, .5]],
  indigo: [[.17, .24, .52, 1], [.24, .34, .86, .7]],
  plum: [[.62, .2, .56, .9], [.74, .42, .92, .7]],
  olive: [[.5, .5, .12, .9], [.42, .66, .36, .6]],
}
const NAMES = Object.keys(PIGMENTS)
const FROM_FILE = ['ink', 'leaf', 'blade', 'young', 'fall', 'standard', 'arm', 'blue', 'yellow', 'straw', 'rust', 'white', 'rose']
const PEN = [0, .34, .5, .72, 1.05]

// ---------------------------------------------------------------- geometry

const {sin, cos, PI, abs, min, max, hypot, atan2, sqrt, round, exp, floor} = Math
const lerp = (a, b, t) => a + (b - a) * t
const clamp = (x, a = 0, b = 1) => min(b, max(a, x))
const LIGHT = [-.55, -.83]

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// The spline delineate draws its paths with, through every point.
function smooth(pts, steps) {
  const out = []
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[min(pts.length - 1, i + 2)]
    for (let k = 0; k < steps; k++) {
      const f = k / steps
      out.push(b.map((_, j) => b[j] + .5 * f * (c[j] - a[j] + f * (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j] + f * (3 * (b[j] - c[j]) + d[j] - a[j])))))
    }
  }
  out.push(pts.at(-1))
  return out
}

function unpack(file) {
  const plants = {}
  for (const [name, {top, items}] of Object.entries(file)) {
    plants[name] = {top, items: items.map(([kind, pig, nv, dim, ...steps]) => {
      const last = new Array(dim).fill(0), pts = []
      for (let i = 0; i < steps.length; i += dim) pts.push(last.map((n, k) => (last[k] = n + steps[i + k])).map(n => n / 10))
      return {kind, pig: FROM_FILE[pig], nv, pts}
    })}
  }
  return plants
}

const STRIDE = 18, OBJECT = 24

function mesh() {
  let verts = new Float32Array(STRIDE * 65536), index = new Uint32Array(3 * 131072), nv = 0, ni = 0
  const objects = []
  const grown = (a, n) => { if (n <= a.length) return a; const b = new a.constructor(a.length * 2); b.set(a); return b }
  return {
    objects,
    vertex(...values) { verts = grown(verts, (nv + 1) * STRIDE); verts.set(values, nv * STRIDE); return nv++ },
    triangle(a, b, c) { index = grown(index, ni + 3); index[ni++] = a; index[ni++] = b; index[ni++] = c },
    object(values) { objects.push(values); return objects.length - 1 },
    get verts() { return verts.subarray(0, nv * STRIDE) },
    get index() { return index.subarray(0, ni) },
  }
}

// ---------------------------------------------------------------- the garden

const WASH = 0, INK = 1, PENCIL = 2, POOL = 3

function plant(DATA, seed) {
  const m = mesh(), r = random(7)
  const pig = n => NAMES.indexOf(n)

  // What the shader needs to know about one wash or one plant's lines.
  const object = o => m.object([
    pig(o.a ?? 'ink'), pig(o.b ?? o.a ?? 'ink'), o.tone ?? 1, o.cover ?? 1,
    (r() + seed) % 1, o.kind, o.soft ?? 0, o.loose ?? 1,
    o.root?.[0] ?? 0, o.root?.[1] ?? 560, o.flex ?? 1, o.phase ?? 0,
    o.pivot?.[0] ?? 0, o.pivot?.[1] ?? 0, o.turn ?? 0, o.tint ?? 0,
    o.grow?.[0] ?? -1, o.grow?.[1] ?? 0, o.open?.[0] ?? 0, o.open?.[1] ?? 0,
    o.open?.[2] ?? 0, o.sketch ?? 0, o.only ?? 0, o.flap ?? 0,
  ])

  // The lines of a plant: ink, and under it the pencil the drawing began with.
  const pens = o => o.ink === 0 ? 0 : [object({...o, kind: INK, a: 'ink'}), o.pencil || o.sketch ? object({...o, kind: PENCIL, a: 'ink', tint: o.sketch ? 1 : .55}) : 0]

  // One stroke of the pen. `to` is the same stroke once a flower has opened.
  function stroke(pts, width, id, {to = pts, born = [0, 1]} = {}) {
    if (pts.length < 2) return
    if (id.length) {
      if (id[1]) {
        const a = r() * 6, b = r() * 6, off = (p, i) => { const t = i / pts.length * 5; return [p[0] + .8 * sin(t + a), p[1] + .8 * sin(t * 1.3 + b), p[2] ?? 0] }
        stroke(pts.map(off), t => .3 + .16 * sin(t * 9 + a), id[1], {to: to.map(off), born})
      }
      id = id[0]
    }
    const normal = (q, i) => {
      const a = q[max(0, i - 1)], b = q[min(q.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = hypot(dx, dy) || 1
      return [-dy / l, dx / l]
    }
    let before
    pts.forEach((p, i) => {
      const t = i / (pts.length - 1), n = normal(pts, i), k = normal(to, i), q = to[i], w = width(t, n, i)
      const at = lerp(born[0], born[1], t)
      const a = m.vertex(p[0], p[1], p[2] ?? 0, q[0], q[1], q[2] ?? 0, n[0], n[1], k[0], k[1], w, 1, t, 0, at, id, 0, 0)
      const b = m.vertex(p[0], p[1], p[2] ?? 0, q[0], q[1], q[2] ?? 0, -n[0], -n[1], -k[0], -k[1], w, -1, t, 0, at, id, 0, 0)
      if (before) { m.triangle(before[0], before[1], a); m.triangle(before[1], b, a) }
      before = [a, b]
    })
  }

  // Pressure: a pen leans on the side away from the light, and lifts at both ends.
  const pressure = (w, side) => {
    const f = 3 + r() * 5, p = r() * 6
    return (t, n) => {
      const away = -(n[0] * LIGHT[0] + n[1] * LIGHT[1]) * side
      const ends = min(1, .25 + t * 9) * min(1, .12 + (1 - t) * 6)
      return w * (.42 + 1.2 * max(0, away)) * ends * (1 + .22 * sin(t * f * 6 + p))
    }
  }

  // A petal, leaf or stem: a grid of points, painted, with a margin around it for the wash to run into.
  function sheet(rows, id, {to = rows, mix = () => 0, lift = () => 0, edge, shade, born = [0, 1]} = {}) {
    const n = rows[0].length, c = (n - 1) / 2, last = rows.length - 1, MARGIN = 6
    const run = [0]
    for (let i = 1; i <= last; i++) run.push(run[i - 1] + hypot(rows[i][c][0] - rows[i - 1][c][0], rows[i][c][1] - rows[i - 1][c][1]))
    let out = [[-1, 0], [1, 0]], before
    rows.forEach((row, i) => {
      const from = [0], u = run[i] / (run[last] || 1)
      for (let j = 1; j < n; j++) from.push(from[j - 1] + hypot(row[j][0] - row[j - 1][0], row[j][1] - row[j - 1][1]))
      const width = from[n - 1]
      const away = (a, b, old) => { const dx = a[0] - b[0], dy = a[1] - b[1], l = hypot(dx, dy); return l > .4 ? [dx / l, dy / l] : old }
      out = [away(row[0], row[c], out[0]), away(row[n - 1], row[c], out[1])]
      const ids = []
      for (let j = -1; j <= n; j++) {
        const k = clamp(j, 0, n - 1), p = row[k], q = to[i][k], v = k / c - 1
        const outside = j < 0 ? out[0] : j === n ? out[1] : [0, 0]
        const e = j !== k ? -MARGIN : edge ? edge(i, v) : min(from[k], width - from[k], run[last] - run[i] + .01)
        ids.push(m.vertex(p[0], p[1], p[2] ?? 0, q[0], q[1], q[2] ?? 0, ...outside, ...outside, j === k ? 0 : MARGIN, e, u, shade(i, k, v, out), lerp(born[0], born[1], u), id, mix(u, v), lift(u, v)))
      }
      if (before) for (let j = 0; j < ids.length - 1; j++) { m.triangle(before[j], before[j + 1], ids[j]); m.triangle(before[j + 1], ids[j + 1], ids[j]) }
      before = ids
    })
  }
  // A flat leaf is folded along its midrib, so one half takes the light and the other does not.
  const folded = (i, k, v, out) => { const s = -(out[1][0] * LIGHT[0] + out[1][1] * LIGHT[1]); return clamp(s * v * 1.5, -1, 1) }

  // Two edges become rows of five points.
  const rowsOf = (pts, steps, wide = 1) => {
    const L = smooth(pts.filter((_, i) => i % 2 === 0), steps), R = smooth(pts.filter((_, i) => i % 2), steps)
    return L.map((a, i) => [0, .25, .5, .75, 1].map(t => { const k = .5 + (t - .5) * wide; return [lerp(a[0], R[i][0], k), lerp(a[1], R[i][1], k), 0] }))
  }
  const column = (rows, v) => rows.map(row => { const x = clamp((v + 1) / 2) * (row.length - 1), j = min(row.length - 2, floor(x)), f = x - j; return row[j].map((a, k) => lerp(a, row[j + 1][k], f)) })

  function flat(rows, o, id, pen) {
    sheet(rows, id, {shade: folded, mix: o.mix})
    if (!pen) return
    const ink = o.ink ?? .5
    stroke(column(rows, -1), pressure(ink, -1), pen, {born: [0, .8]})
    if (!o.half) stroke(column(rows, 1), pressure(ink, 1), pen, {born: [.1, 1]})
    for (const [i, v] of (o.veins ?? []).entries()) {
      const cut = floor(rows.length * (.6 + r() * .3)), start = floor(rows.length * r() * .12)
      stroke(column(rows, v).slice(start, cut), t => .25 * (1 - t) ** .6 * min(1, .3 + t * 8), i ? pen[0] : pen, {born: [.3, 1]})
    }
  }

  // Puts one of delineate's drawings on the page, either at `at` with a scale and an angle, or stretched
  // from its foot at `from` to its top at `to`. `bow` bends it on the way.
  function place(name, o) {
    const {top, items} = DATA[name], flip = o.flip ? -1 : 1
    let s = o.s ?? 1, a = o.angle ?? 0, origin = o.at
    const tall = hypot(...top), lean = atan2(top[1], top[0] * flip)
    if (o.to) {
      const dx = o.to[0] - o.from[0], dy = o.to[1] - o.from[1]
      s = hypot(dx, dy) / tall; a = atan2(dy, dx) - lean; origin = o.from
    }
    const ca = cos(a) * s, sa = sin(a) * s, ax = [cos(lean), sin(lean)]
    const map = ([x, y]) => {
      x *= flip
      if (o.bow) { const t = clamp((x * ax[0] + y * ax[1]) / tall, -.2, 1.2), d = o.bow * tall * 4 * t * (1 - t) * (.55 + .45 * t); x -= ax[1] * d; y += ax[0] * d }
      return [origin[0] + x * ca - y * sa, origin[1] + x * sa + y * ca]
    }
    const style = {root: origin, phase: r() * 6, ...o}, pen = pens(style), washes = {}
    for (const {kind, pig, pts} of items) {
      const q = pts.map(map)
      if (kind) {
        if (pen) stroke(smooth(q, 3), pressure(PEN[kind] * (o.line ?? 1), 1), pen, {born: [.2, 1]})
        continue
      }
      const a = o.dye?.[pig] ?? pig, size = hypot(q[0][0] - q.at(-1)[0], q[0][1] - q.at(-1)[1])
      // Leaflets too small to be painted one by one share a wash.
      const id = size < 16 && washes[a] ? washes[a] : (washes[a] = object({...style, kind: WASH, a, b: o.dye?.b?.[pig] ?? o.b ?? a}))
      const steps = size < 14 ? 2 : size < 60 ? 3 : 6
      flat(rowsOf(q, steps, o.wide), {...o, ink: size < 30 ? .3 * (o.line ?? 1) : o.ink}, id, pen)
    }
  }

  const stem = (pts, w0, w1, o) => {
    const mid = smooth(pts, 8), n = mid.length - 1
    const rows = mid.map((p, i) => {
      const a = mid[max(0, i - 1)], b = mid[min(n, i + 1)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1, w = lerp(w0, w1, i / n) / 2
      const x = -(b[1] - a[1]) / l * w, y = (b[0] - a[0]) / l * w
      return [-1, -.5, 0, .5, 1].map(v => [p[0] - x * v, p[1] - y * v, 0])
    })
    const style = {root: pts[0], phase: r() * 6, ...o}
    flat(rows, o, object({...style, kind: WASH}), pens(style))
  }

  // A leaf between two points, for the sheaths that hold a flower.
  const sheath = (from, to, w, bow, o) => {
    const dx = to[0] - from[0], dy = to[1] - from[1], l = hypot(dx, dy), nx = -dy / l, ny = dx / l
    const rows = Array.from({length: 15}, (_, i) => {
      const u = i / 14, h = lerp(o.foot ?? 0, w, sin(PI * u ** .75) ** .8) * (1 - u ** 7), b = bow * l * 4 * u * (1 - u)
      return [-1, -.5, 0, .5, 1].map(v => [from[0] + dx * u + nx * (b - h * v), from[1] + dy * u + ny * (b - h * v), 0])
    })
    flat(rows, o, object({...o, kind: WASH}), pens(o))
  }

  // ---------------------------------------------------------------- flowers in space

  function bloom(name, {at, s, yaw, pitch, roll, opens, ...o}) {
    const view = pts => pts.map(([x, y, z]) => {
      [x, z] = [x * cos(yaw) + z * sin(yaw), z * cos(yaw) - x * sin(yaw)];
      [y, z] = [y * cos(pitch) + z * sin(pitch), z * cos(pitch) - y * sin(pitch)]
      return [at[0] + (x * cos(roll) - y * sin(roll)) * s, at[1] + (x * sin(roll) + y * cos(roll)) * s, z * s]
    })
    const fine = (pts, nv) => {
      const rows = []
      for (let i = 0; i < pts.length; i += nv) rows.push(smooth(pts.slice(i, i + nv), 2))
      const cols = rows[0].map((_, j) => smooth(rows.map(row => row[j]), 3))
      return cols[0].map((_, i) => cols.map(col => col[i]))
    }
    const style = {root: [at[0], 560], phase: r() * 6, pivot: at, turn: 1, loose: 1.5, ...o}
    const petals = DATA[name].items.map((item, i) => {
      const rows = fine(view(item.pts), item.nv), to = opens ? fine(view(DATA[opens].items[i].pts), item.nv) : rows
      const depth = rows.flat().reduce((a, p) => a + p[2], 0) / rows.flat().length
      return {item, rows, to, depth: depth + (item.pig === 'arm' ? 12 * s : 0)}
    }).sort((a, b) => a.depth - b.depth)
    // Lines are worked out for the flower as it stands at rest. One that opens is still shut then.
    for (const {item, rows, to} of petals) petalOf(item, to, rows, style, s)
  }

  function petalOf(item, rows, to, o, s) {
    const n = rows[0].length, N = rows.length, isFall = item.pig === 'fall', isArm = item.pig === 'arm'
    const facing = (g, i, j) => {
      const a = g[max(0, i - 1)][j], b = g[min(N - 1, i + 1)][j], c = g[i][max(0, j - 1)], d = g[i][min(n - 1, j + 1)]
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]]
      const k = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = hypot(...k) || 1
      return k.map(x => x / l)
    }
    const wash = object({...o, kind: WASH, a: item.pig, b: isFall ? 'blue' : isArm ? 'white' : 'plum'})
    const pen = pens({...o, tint: 1})
    sheet(rows, wash, {
      to,
      shade: (i, j) => { const k = facing(to, i, j), d = abs(k[0] * -.5 + k[1] * -.68 + k[2] * .54); return clamp(1.15 - d * 2.1, -1, 1) },
      mix: (u, v) => isFall ? clamp(.95 - abs(u - .5) * 2.4) * .8 : isArm ? .3 : clamp(1 - u * 1.8) * .7,
      lift: (u, v) => isFall ? exp(-(((u - .46) / .2) ** 2) - (v / .34) ** 2) : 0,
    })
    if (isFall) {
      const gold = object({...o, kind: WASH, a: 'yellow', b: 'yellow', cover: 0, tone: 1.1, loose: .5})
      const a = floor(N * .16), z = floor(N * .62), strip = rows.slice(a, z), back = to.slice(a, z)
      const thin = g => g.map((row, i) => { const t = i / (g.length - 1), w = .26 * sin(PI * t ** .7) ** .8 * (1.25 - t * .5); return [-w, -w / 2, 0, w / 2, w].map(v => column([row], v)[0]) })
      sheet(thin(strip), gold, {to: thin(back), shade: i => .9 - i * .09})
    }

    // A stretch of line on a petal shows only where no nearer part of the petal lies over it.
    const hidden = p => {
      for (let i = 0; i < N - 1; i++) for (let j = 0; j < n - 1; j++) {
        const q = [to[i][j], to[i][j + 1], to[i + 1][j + 1], to[i + 1][j]]
        if ((q[0][2] + q[2][2]) / 2 < p[2] + 3.5 * s) continue
        let inside = false
        for (let a = 0, b = 3; a < 4; b = a++) if ((q[a][1] > p[1]) !== (q[b][1] > p[1]) && p[0] < (q[b][0] - q[a][0]) * (p[1] - q[a][1]) / (q[b][1] - q[a][1]) + q[a][0]) inside = !inside
        if (inside) return true
      }
      return false
    }
    const shown = (a, b, width, born, lines = pen) => {
      let run = []
      const flush = () => {
        const i = run[0], j = run.at(-1)
        if (run.length > 2) stroke(a.slice(i, j + 1), (t, normal) => width(lerp(i, j, t) / (a.length - 1), normal), lines, {to: b.slice(i, j + 1), born})
        run = []
      }
      a.forEach((_, i) => hidden(b[i]) ? flush() : run.push(i))
      flush()
    }
    const heavy = .7 * min(1.25, sqrt(s)), edge = v => [column(rows, v), column(to, v)]
    // Veins first, so that the contour closes over them.
    const veins = isArm ? 3 : isFall ? 15 : 8
    for (let k = 0; k < veins; k++) {
      const v0 = ((k + .5) / veins * 2 - 1) * .92 + (r() - .5) * .06
      const start = floor(N * (isFall ? .3 + r() * .1 - .1 * abs(v0) : .06 + r() * .1)), end = floor(N * (1 - .1 * r() - (isFall ? .3 : .42) * abs(v0) ** 1.4 - (k % 2) * .16))
      const [a, b] = edge(v0)
      shown(a.slice(start, end), b.slice(start, end), t => heavy * .42 * (1 - t) ** .55 * min(1, .4 + t * 6), [.35, 1], o.sketch && k % 4 === 1 ? pen : pen[0])
    }
    for (const side of [-1, 1]) {
      const [a, b] = edge(side), i = floor(N / 2), mid = column(rows, 0)[i]
      const outward = Math.sign((a[i][1] - a[i + 1][1]) * (a[i][0] - mid[0]) + (a[i + 1][0] - a[i][0]) * (a[i][1] - mid[1])) || 1
      shown(a, b, pressure(heavy, outward), [0, .9])
    }
    // Where the petal turns away from the reader its outline is a fold, found cell by cell.
    const z = to.map((row, i) => row.map((_, j) => facing(to, i, j)[2]))
    const cuts = []
    for (let i = 0; i < N - 1; i++) for (let j = 0; j < n - 1; j++) {
      const ring = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]], hit = []
      for (let k = 0; k < 4; k++) {
        const [a, b] = ring[k], [c, d] = ring[(k + 1) % 4], A = z[a][b], B = z[c][d]
        if (A * B < 0) { const f = A / (A - B); hit.push([lerp(a, c, f), lerp(b, d, f)]) }
      }
      if (hit.length === 2) cuts.push(hit)
    }
    const on = (g, [i, j]) => { const a = min(N - 2, floor(i)), b = min(n - 2, floor(j)), f = i - a, h = j - b; return g[a][b].map((_, k) => lerp(lerp(g[a][b][k], g[a][b + 1][k], h), lerp(g[a + 1][b][k], g[a + 1][b + 1][k], h), f)) }
    while (cuts.length) {
      const chain = cuts.pop()
      for (let more = true; more;) {
        more = false
        for (let k = 0; k < cuts.length; k++) for (const e of [0, 1]) for (const end of [0, 1]) {
          const tip = end ? chain.at(-1) : chain[0], c = cuts[k]?.[e]
          if (c && abs(c[0] - tip[0]) + abs(c[1] - tip[1]) < 1e-6) { const other = cuts.splice(k, 1)[0][1 - e]; end ? chain.push(other) : chain.unshift(other); more = true }
        }
      }
      if (chain.length > 9) shown(chain.map(c => on(rows, c)), chain.map(c => on(to, c)), pressure(heavy * .8, 1), [.2, 1])
    }
  }

  // A round pool of wash, or one drop of it.
  function pool(x, y, rx, ry, o) {
    const id = object({root: [x, 900], flex: 0, ...o, kind: o.kind ?? POOL})
    const rows = Array.from({length: 25}, (_, i) => {
      const a = i / 24 * PI, h = sin(a)
      return [-1, -.5, 0, .5, 1].map(v => [x + v * h * rx, y - cos(a) * ry, 0])
    })
    sheet(rows, id, {shade: () => 0, edge: (i, v) => min(rx, ry) * (1 - hypot(cos(i / 24 * PI), v * sin(i / 24 * PI)))})
  }

  // ---------------------------------------------------------------- the composition
  // At rest the poster shows 157 to 662 across and 16 to 427 down. Grown it runs on to 30, 790 and 468.
  // While another poster is grown only 220 to 600 and 57 to 386 are left, and the name ends near 417
  // with its top at 263, so the flower keeps clear of that corner.

  const FAR = {soft: 1, ink: 0, cover: 0, flex: .6}
  const SWORD = {loose: 1.7, b: 'young', veins: [-.45, .1, .5], mix: (u, v) => clamp(1.15 - u * 2) + .3 * v, ink: .55}

  pool(560, 200, 170, 150, {a: 'mist', b: 'arm', tone: .36})
  pool(720, 300, 170, 190, {a: 'young', b: 'mist', tone: .36})
  // Dark behind the stems, painted round the leaves, so that they stand in the light.
  pool(640, 452, 190, 96, {a: 'leaf', b: 'indigo', tone: .62})
  pool(700, 500, 190, 90, {a: 'indigo', b: 'leaf', tone: .52})

  for (const [k, x, y, tx, ty, w, tone, dye] of [[3, 560, 540, 420, 84, 1.7, .3, 'mist'], [5, 610, 540, 560, 20, 1.9, .34, 'blade'], [7, 640, 540, 716, 44, 1.8, .34, 'mist'], [5, 720, 540, 770, -20, 2.1, .3, 'blade'], [3, 520, 540, 366, 176, 1.4, .24, 'blade'], [9, 720, 540, 818, 96, 1.9, .3, 'young']])
    place(`sword${k}`, {...FAR, from: [x, y], to: [tx, ty], wide: w, bow: (x - tx) * .0009, tone, dye: {blade: dye}, b: 'young'})

  // Drops off the brush.
  for (let k = 0; k < 14; k++) {
    const a = r() * 6.3, d = 92 + 70 * r() ** 2, x = 474 + d * cos(a) * 1.25, y = 172 + d * sin(a) * .95, q = 1 + 2 * r() ** 3
    if (x > 390) pool(x, y, q, q * (1 + r() * .3), {kind: WASH, a: k % 3 ? 'standard' : 'young', tone: .5 + r() * .5, cover: 0, loose: .25})
  }

  // Grasses, bending out into the light.
  for (const [k, x, tx, ty, bow, flip] of [[4, 566, 556, 52, -.11, 1], [2, 540, 398, 84, .11, 0], [6, 706, 756, 44, .1, 0]])
    place(`grass${k}`, {from: [x, 540], to: [tx, ty], bow, flip, line: .85, wide: .9, cover: .6, b: 'rust', pencil: 1, flex: 1.5})

  // Bracken, further in.
  const FERN = {wide: .62, half: 1, b: 'young', cover: .85, line: .72}
  place('fern', {...FERN, at: [724, 400], s: .92, angle: .3, tone: .7})
  place('fern', {...FERN, at: [664, 436], s: .72, angle: -.22, tone: .8, b: 'olive'})
  place('fern', {...FERN, at: [790, 470], s: .8, angle: .02, tone: .9, b: 'olive'})

  place('sword7', {...SWORD, from: [606, 540], to: [680, 70], wide: 1.2, bow: -.09, pencil: 1})
  place('sword3', {...SWORD, from: [560, 540], to: [404, 150], wide: 1.05, bow: .09, tone: .85, pencil: 1})
  place('sword9', {...SWORD, from: [690, 540], to: [800, 128], wide: 1.3, bow: -.13})

  // The second iris, further back and still opening.
  const second = [620, 144]
  stem([[644, 540], [646, 400], [636, 276], second], 6, 4.4, {a: 'blade', b: 'young', ink: .5, mix: () => .6})
  sheath([632, 240], [616, 140], 6, -.05, {foot: 2.4, a: 'young', b: 'plum', ink: .5, mix: u => u * .7, root: [620, 560]})
  bloom('irisUp', {at: second, s: .56, yaw: .5, pitch: .16, roll: .06, opens: 'iris', open: [1, 0, .3]})

  // The lily: shut by day, open at night.
  const lily = [588, 292]
  stem([[598, 540], [604, 440], [598, 360], lily], 7.5, 5.6, {a: 'young', b: 'rose', ink: .55, mix: u => u * .8})
  const spray = {pivot: lily, turn: .5, root: [594, 560]}
  pool(590, 284, 120, 110, {a: 'mist', b: 'arm', tone: 1.1, only: 2})
  for (const [angle, s] of [[-1.5, .36], [1.72, .38], [-.72, .4], [.98, .41], [.2, .42]])
    place('lily', {...spray, at: lily, angle, s, line: .8, ink: .45, loose: .5, dye: {b: {white: 'rose'}}, mix: u => clamp(.42 - u * .9), only: 2})
  for (const [x, y, bow] of [[-44, 10, .34], [40, 22, -.36], [-27, -34, .2], [34, -26, -.24], [6, -46, .1]]) {
    const neck = [lily[0] + x * .52, lily[1] + y * .5 - 9], o = {...spray, a: 'white', b: 'rose', only: 1, tone: 1.1}
    stem([lily, [lily[0] + x * .3, lily[1] + y * .4 - 7], neck], 2.6, 2.8, {...o, a: 'young', ink: .4})
    sheath(neck, [lily[0] + x * 1.25, lily[1] + y * 1.2 + 6], 5.6, bow * .5, {...o, ink: .5, foot: 1.4, veins: [-.3, .35], mix: (u, v) => .85 - u * .9 + v * .2})
  }

  place('sword5', {...SWORD, from: [536, 540], to: [517, 214], wide: 1.05, bow: .05, tone: .9})

  // The flower.
  const first = [470, 176]
  stem([[560, 540], [546, 420], [509, 296], first], 7.5, 5.2, {a: 'blade', b: 'young', ink: .6, pencil: 1, mix: u => .9 - u})
  sheath([515, 310], [468, 172], 7.4, .05, {foot: 3, a: 'young', b: 'plum', ink: .55, mix: u => u * .8, root: [470, 560]})
  bloom('iris', {at: first, s: .89, yaw: -.32, pitch: .2, roll: -.07, pencil: 1})

  // Star grass, low in the light.
  for (const [x, y, s, angle, foot] of [[534, 382, .2, -.2, 572], [570, 400, .17, .3, 578], [505, 404, .15, -.4, 560], [662, 370, .18, .2, 652]]) {
    stem([[foot, 540], [lerp(foot, x, .6), y + 60], [x, y]], 2.4, 1.6, {a: 'leaf', ink: .35})
    place('star', {at: [x, y], s, angle, line: .9, ink: .4, b: 'straw', dye: {b: {yellow: 'olive'}}, mix: u => clamp(.45 - u * 1.4), pivot: [x, y], turn: .6, root: [x, 560]})
  }

  // Leaves at the reader's feet.
  const NEAR = {loose: 2.1, veins: [-.6, -.3, .35, .65], ink: .72, mix: (u, v) => .5 + .5 * v - .2 * u}
  place('strap4', {...NEAR, from: [688, 566], to: [498, 392], wide: 1.05, b: 'olive', dye: {blade: 'leaf'}, bow: .05})
  place('strap8', {...NEAR, from: [652, 566], to: [846, 338], wide: 1.1, b: 'indigo', bow: -.04, mix: (u, v) => .34 + .5 * v - .1 * u})

  place('butterfly', {at: [340, 106], s: .8, angle: -.12, b: 'olive', line: .9, ink: .42, veins: [-.6, -.2, .2, .6], mix: u => clamp(.5 - u * 1.6), only: 1, flap: 1, pivot: [336, 108], flex: 0})
  place('moth', {at: [340, 110], s: .9, angle: 1.95, b: 'mist', line: .9, ink: .46, veins: [-.5, .1, .6], mix: (u, v) => clamp(.9 - u + .5 * v), only: 2, flap: 2, pivot: [340, 110], flex: 0})

  // The next flower is only pencil until someone comes near.
  const next = [262, 166], NEXT = {sketch: .37, grow: [.05, .95]}
  stem([[478, 540], [434, 410], [350, 288], next], 6, 4.4, {...NEXT, a: 'blade', b: 'young', ink: .55, mix: u => .9 - u})
  sheath([317, 246], [261, 162], 5.6, .06, {foot: 2.6, ...NEXT, a: 'young', b: 'plum', ink: .5, mix: u => u * .8, root: [262, 560]})
  bloom('iris', {...NEXT, at: next, s: .6, yaw: .45, pitch: .24, roll: -.2})
  place('sword3', {...SWORD, ...NEXT, from: [462, 540], to: [176, 250], wide: .95, bow: .13})

  return m
}

// ---------------------------------------------------------------- shaders

const HEAD = '#version 300 es\nprecision highp float;precision highp int;\n'

const TRIANGLE = HEAD + 'void main(){vec2 p=vec2(gl_VertexID%2*4-1,gl_VertexID/2*4-1);gl_Position=vec4(p,0,1);}'

// Noise that tiles: soft clouds in R and G, the tooth of cold-pressed paper in B, grain in A.
const NOISE = HEAD + `out vec4 o;
uint h(uvec2 p){uint n=p.x*1597334677u^p.y*3812015801u;n=(n^(n>>16))*2246822519u;return n^(n>>13);}
float g(ivec2 i,int n,int s,vec2 f){ivec2 q=((i%n)+n)%n;float a=float(h(uvec2(q)+uint(s*977))%6283u)*.001;return dot(vec2(cos(a),sin(a)),f);}
float noise(vec2 p,int n,int s){p*=float(n);ivec2 i=ivec2(floor(p));vec2 f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(g(i,n,s,f),g(i+ivec2(1,0),n,s,f-vec2(1,0)),u.x),mix(g(i+ivec2(0,1),n,s,f-vec2(0,1)),g(i+ivec2(1,1),n,s,f-vec2(1,1)),u.x),u.y);}
float fbm(vec2 p,int n,int s,int k){float a=.5,v=0.;for(int i=0;i<k;i++){v+=a*noise(p,n,s+i);a*=.52;n*=2;}return v;}
void main(){vec2 p=gl_FragCoord.xy/512.;vec2 w=vec2(fbm(p,4,40,3),fbm(p,4,50,3))*.12;
float tooth=noise(p+w*.3,64,7)*.5+noise(p-w*.2,109,8)*.42+noise(p,171,9)*.3+noise(p,31,11)*.3;
o=vec4(.5+fbm(p+w,4,1,6)*1.1,.5+fbm(p-w,9,20,5)*1.1,.5+tooth*.8,.5+noise(p,210,30)*.8);}`

const VERTEX = HEAD + `
layout(location=0) in vec3 aPos;layout(location=1) in vec3 aTo;layout(location=2) in vec4 aOut;layout(location=3) in vec4 aEdge;layout(location=4) in vec4 aMore;
uniform highp sampler2D uObjects;uniform vec4 uView;uniform float uPx;uniform vec4 uLive;uniform vec2 uPointer;
out vec4 vA;out vec4 vB;out vec2 vP;flat out vec4 fA;flat out vec4 fB;flat out vec2 fC;
vec4 obj(int i){return texelFetch(uObjects,ivec2(i,int(aMore.y)),0);}
void main(){
  fA=obj(0);fB=obj(1);vec4 root=obj(2),turn=obj(3),grow=obj(4);
  float time=uLive.x,near=uLive.y,garden=uLive.z,night=uLive.w;
  float made=grow.x<0.?1.:clamp((garden-grow.x)/max(grow.y,.01),0.,1.);
  vec4 more=obj(5);if(more.z>.5&&(more.z>1.5)!=(night>.5)){gl_Position=vec4(9);return;}
  made=max(made,more.y);
  float open=mix(mix(grow.z,grow.w,smoothstep(0.,1.,near*min(1.,time*.7))),more.x,night);
  vec3 p=mix(aPos,aTo,open);vec2 n=mix(aOut.xy,aOut.zw,open);
  vP=p.xy;
  if(more.w>0.){
    float beat=more.w>1.5?.5-.5*cos(time*46.):.5-.5*cos(time*7.);
    vec2 q=p.xy-turn.xy;
    // The butterfly folds towards its body, the moth along its span.
    if(more.w>1.5){vec2 span=vec2(-.37,.93);q-=span*dot(q,span)*beat*near*.4;}else{q.x+=q.y*beat*near*.4;q.y*=1.-beat*near*.45;}
    p.xy=turn.xy+q+near*vec2(sin(time*.9)*14.+sin(time*2.1)*4.,sin(time*1.7)*9.);
  }
  if(turn.z>0.){
    vec3 q=p-vec3(turn.xy,0);vec2 aim=clamp((uPointer-turn.xy)/260.,-1.,1.)*near*turn.z;
    float a=aim.x*.42,b=-aim.y*.3;
    q=vec3(q.x*cos(a)+q.z*sin(a),q.y,q.z*cos(a)-q.x*sin(a));q=vec3(q.x,q.y*cos(b)-q.z*sin(b),q.z*cos(b)+q.y*sin(b));
    q.xy+=aim*vec2(7,4);p=q+vec3(turn.xy,0);
  }
  float reach=distance(p.xy,root.xy)/420.,bend=reach*sqrt(reach)*root.z*near;
  float gust=sin(time*1.15+root.w-p.x*.006)+.45*sin(time*2.7+root.w*2.3-p.y*.01);
  p.x+=bend*(gust*7.+(uPointer.x-410.)*.03);p.y+=bend*gust*gust*.8;
  if(fB.y>.5&&fB.y<2.5){
    float w=aEdge.x*smoothstep(0.,.08,(fB.y>1.5?made*3.2:(made-.4)*2.)-aMore.x)*uPx;
    p.xy+=n*(w+1.)/uPx;vA=vec4(aEdge.y*(w+1.),w,aEdge.z,0);
  }else{p.xy+=n*aEdge.x;vA=vec4(aEdge.y,0,aEdge.z,aEdge.w);}
  vB=vec4(aMore.x,aMore.z,aMore.w,0);fC=vec2(made,turn.w);
  gl_Position=vec4((p.xy*uView.xy+uView.zw)*vec2(1,-1),0,1);
}`

const FRAGMENT = HEAD + `
in vec4 vA;in vec4 vB;in vec2 vP;flat in vec4 fA;flat in vec4 fB;flat in vec2 fC;
uniform sampler2D uNoise;uniform vec4 uPigment[${NAMES.length}];uniform float uPx;uniform vec4 uLive;
layout(location=0) out vec4 oWash;layout(location=1) out vec4 oInk;
void main(){
  oWash=vec4(0);oInk=vec4(0);
  float night=uLive.w;
  if(fB.y>.5&&fB.y<2.5){
    float c=clamp(vA.y+.5-abs(vA.x),0.,1.)*min(1.,vA.y*1.6+.25);
    if(fB.y>1.5){oInk=vec4(0,c*fC.y,0,0);return;}
    float dry=texture(uNoise,vP/90.).g;c*=mix(1.,.55,smoothstep(.56,.72,dry));
    oInk=vec4(c,0,c*fC.y,c);return;
  }
  vec4 n=texture(uNoise,vP/430.+fB.x),k=texture(uNoise,vP/110.+fB.x*7.);
  float px=1./uPx,wob=(n.g-.5)*4.+(k.r-.5)*1.5+(k.g-.5)*.6,shade=vA.w;
  vec4 A=uPigment[int(fA.x)],B=uPigment[int(fA.y)];
  float e,cov,rim,tone,cover;
  if(fB.y>2.5){
    // A pool laid wet: hard where the paper was dry, nothing at all where it was not.
    e=vA.x*.8-30.+((n.r-.5)*250.+(n.g-.5)*70.+(k.g-.5)*18.)*min(1.,vA.x/60.);float dry=smoothstep(.45,.62,texture(uNoise,vP/520.+fB.x*3.).g);
    float s=mix(46.,1.2,dry);cov=smoothstep(-s,s,e);rim=dry*exp(-max(e,0.)/1.7)*.9;tone=.45+n.g*1.1;cover=0.;
  }else{
    float loose=fB.w;
    e=vA.x+.25+wob*.85*loose-shade*.6*loose;
    float s=max(px*.8,fB.z*3.2);cov=smoothstep(-s,s,e);
    float inside=smoothstep(-px,px,vA.x);cover=max(inside,cov*.6)*fA.w;
    rim=(exp(-max(e,0.)/.85)*.62+exp(-max(e,0.)/3.6)*.34)*(1.-fB.z*.8);
    float side=smoothstep(-.9,1.,shade+(k.r-.5)*1.1);side=mix(side,1.-side,night);
    tone=mix(mix(.2,.42,night),1.12,side*side*.4+side*.6)*mix(.5,1.5,smoothstep(.2,.8,n.r));
    // Backruns: water dropped into a wash that was nearly dry pushes the pigment out to a crinkled rim.
    float b=n.g*.88+k.r*.12,back=smoothstep(.6,.68,b),ring=(b-.604)/.016;
    back*=min(1.,loose);tone*=1.-.42*back;rim+=.16*min(1.,loose)*exp(-ring*ring);
  }
  float mixed=smoothstep(.25,.85,vB.y+(n.g-.5)*1.3+(k.r-.5)*.5);
  vec3 pigment=mix(A.rgb*A.a,B.rgb*B.a,mixed);
  // Paper left bare is the lightest thing by day. By night that takes white.
  float bare=smoothstep(.25,.7,vB.z+(k.g-.5)*.3);
  pigment=mix(pigment,uPigment[${NAMES.indexOf('white')}].rgb*.62,bare*night);
  tone=(tone+rim*.8)*fA.z*(1.-.93*bare*(1.-night));
  // A wash follows its pen line, and its wet front runs ahead unevenly.
  float front=(fC.x-.6)*4.2-vB.x*.8-n.g*.5,wet=smoothstep(0.,.05,front);
  tone*=1.+.7*exp(-max(front,0.)/.06)*(1.-smoothstep(.9,1.,fC.x));
  oWash=vec4(pigment*tone*cov*wet,cover);oInk=vec4(0,0,0,cover);
}`

const PAGE = HEAD + `
uniform sampler2D uWash;uniform sampler2D uInk;uniform sampler2D uNoise;uniform float uPx;uniform vec4 uLive;uniform vec2 uSize;out vec4 o;
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy);vec3 d=texelFetch(uWash,i,0).rgb*2.2;vec4 k=texelFetch(uInk,i,0);
  vec2 p=gl_FragCoord.xy/uPx*2.;
  float tooth=texture(uNoise,p/512.).b,lit=tooth-texture(uNoise,(p+vec2(-1.6,1.6))/512.).b;
  float cloud=texture(uNoise,p/1500.).r,grain=texture(uNoise,p/300.).a;
  float line=k.r*mix(.86,1.,smoothstep(.7,.3,tooth)),tint=k.b/max(k.r,.01);
  float lead=k.g*mix(.38,1.,smoothstep(.62,.4,tooth+(grain-.5)*.5));
  // Pigment settles in the hollows of the paper.
  d*=1.+(.5-tooth)*.75+(grain-.5)*.4;
  vec3 c;
  if(uLive.w<.5){
    c=vec3(.968,.978,.988)+(cloud-.5)*.012;
    c*=exp(-d);
    c*=mix(vec3(1),mix(vec3(.13,.17,.21),vec3(.2,.13,.38),tint),line*.92);
    c*=1.-lead*.4*vec3(.9,.86,.8);
    c+=lit*.024;
  }else{
    vec2 q=gl_FragCoord.xy/uSize;
    c=mix(vec3(.018,.085,.112),vec3(.05,.2,.235),smoothstep(1.05,.05,distance(q,vec2(.36,.9))))*(.93+cloud*.14);
    c=c*(1.-.4*clamp(max(d.r,max(d.g,d.b)),0.,1.))+d*.62;
    c=mix(c,mix(vec3(.78,.9,.88),vec3(.86,.84,1),tint),line*.62);
    c+=lead*vec3(.16,.22,.23);
    c+=lit*.02;
  }
  o=vec4(c,1);
}`

// ---------------------------------------------------------------- the poster

export async function poster({canvas, base, seed}) {
  const DATA = unpack(await (await fetch(new URL('delineate.json', base))).json())
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false})
  if (!gl) throw new Error('WebGL 2 is not available')
  const garden = plant(DATA, seed)

  const program = (vertex, fragment) => {
    const p = gl.createProgram()
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(kind)
      gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    }
    gl.linkProgram(p)
    const at = {}
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const {name} = gl.getActiveUniform(p, i); at[name.replace('[0]', '')] = gl.getUniformLocation(p, name) }
    return {p, at}
  }
  const texture = (unit, filter, wrap = gl.CLAMP_TO_EDGE) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    return t
  }

  const paint = program(VERTEX, FRAGMENT), page = program(TRIANGLE, PAGE)
  const target = gl.createFramebuffer(), empty = gl.createVertexArray()

  // Texture units: 0 noise, 1 objects, 2 wash, 3 ink.
  const noise = texture(0, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT)
  gl.texStorage2D(gl.TEXTURE_2D, 10, gl.RGBA8, 512, 512)
  gl.bindFramebuffer(gl.FRAMEBUFFER, target)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, noise, 0)
  gl.viewport(0, 0, 512, 512)
  gl.useProgram(program(TRIANGLE, NOISE).p)
  gl.bindVertexArray(empty)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  gl.generateMipmap(gl.TEXTURE_2D)

  texture(1, gl.NEAREST)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, OBJECT / 4, garden.objects.length, 0, gl.RGBA, gl.FLOAT, new Float32Array(garden.objects.flat()))

  const shape = gl.createVertexArray(), {verts, index} = garden
  gl.bindVertexArray(shape)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW)
  for (const [i, n, at] of [[0, 3, 0], [1, 3, 3], [2, 4, 6], [3, 4, 10], [4, 4, 14]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, at * 4) }

  // Every visit mixes the violets a little bluer or a little redder.
  const palette = [0, 1].map(night => new Float32Array(NAMES.flatMap(name => {
    const towards = PIGMENTS[seed < .5 ? 'blue' : 'plum'][night], f = /fall|standard|arm/.test(name) ? abs(seed - .5) * .5 : 0
    const [x, y, z, a] = PIGMENTS[name][night].map((v, i) => i < 3 ? lerp(v, towards[i], f) : v)
    return night ? [x * .8, y * .8, z * .8, a] : [...[x, y, z].map(v => -Math.log(max(v, .02)) / 2.2), a]
  })))
  let layers = [], W = 1, H = 1, px = 1, view = [1, 1, 0, 0], half = 410

  return {
    size(width, height, density) {
      W = canvas.width = round(width * density); H = canvas.height = round(height * density)
      // The grown canvas is cropped to its middle at rest. A phone shows all of it.
      const wide = width / height > 1.4, s = wide ? min(width / 758, height / 494) : min(width / 480, height / 375)
      px = s * density
      const foot = wide ? height * .917 : height
      view = [2 * s / width, 2 * s / height, -2 * s * 410 / width, 2 * (foot - 427 * s) / height - 1]
      half = width / 2 / s
      layers.forEach(t => gl.deleteTexture(t))
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      layers = [2, 3].map((unit, i) => {
        const t = texture(unit, gl.NEAREST)
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)
        return t
      })
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
    },
    draw({time, near, x, y, night}) {
      const live = [time, near, near * min(1, 1.12 * (1 - exp(-time * .75))), night ? 1 : 0]
      gl.viewport(0, 0, W, H)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.useProgram(paint.p); gl.bindVertexArray(shape)
      gl.uniform1i(paint.at.uNoise, 0); gl.uniform1i(paint.at.uObjects, 1)
      gl.uniform4fv(paint.at.uPigment, palette[night ? 1 : 0]); gl.uniform4fv(paint.at.uLive, live)
      gl.uniform4fv(paint.at.uView, view); gl.uniform1f(paint.at.uPx, px)
      gl.uniform2f(paint.at.uPointer, 410 + x * half, 240 + y * 220)
      gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_INT, 0)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.disable(gl.BLEND)
      gl.useProgram(page.p); gl.bindVertexArray(empty)
      gl.uniform1i(page.at.uNoise, 0); gl.uniform1i(page.at.uWash, 2); gl.uniform1i(page.at.uInk, 3)
      gl.uniform4fv(page.at.uLive, live); gl.uniform1f(page.at.uPx, px); gl.uniform2f(page.at.uSize, W, H)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
