// A paper set, built and lit like a studio photograph. Every document is a flat cut shape
// that is bent along one direction, which is all that real card can do. The key light casts
// true soft shadows on each frame. The light that bounces from sheet to sheet is gathered
// once for each edition and then kept, because it hardly changes when a sheet moves.

export const type = {
  family: 'Cabinet Grotesk',
  weight: 800,
  size: 0.84,
  spacing: '-0.035em',
  ink: {day: '#fbf3e4', night: '#f3e0c0'},
}

const COLUMNS = 256
const TAU = Math.PI * 2
const mix = (a, b, t) => a + (b - a) * t
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const ease = x => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10) }
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
const linear = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2)

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l) }
const along = (o, ...steps) => steps.reduce((p, [axis, d]) => p.map((v, i) => v + axis[i] * d), o)

// ---------------------------------------------------------------- cutting

function steps(stops, step) {
  const sorted = [...new Set(stops.map(v => +v.toFixed(5)))].sort((a, b) => a - b), out = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i], n = Math.max(1, Math.ceil((b - a) / step - 1e-6))
    for (let k = 1; k <= n; k++) out.push(a + (b - a) * k / n)
  }
  return out
}

function sheet([u0, v0, u1, v1], [stepU, stepV], holes = []) {
  const us = steps([u0, u1, ...holes.flatMap(h => [h[0], h[2]])], stepU)
  const vs = steps([v0, v1, ...holes.flatMap(h => [h[1], h[3]])], stepV)
  const quads = []
  for (let i = 1; i < us.length; i++) for (let j = 1; j < vs.length; j++) {
    const u = (us[i] + us[i - 1]) / 2, v = (vs[j] + vs[j - 1]) / 2
    if (holes.some(h => u > h[0] && u < h[2] && v > h[1] && v < h[3])) continue
    quads.push([[us[i - 1], vs[j - 1]], [us[i], vs[j - 1]], [us[i], vs[j]], [us[i - 1], vs[j]]])
  }
  return quads
}

function sector(cu, cv, r0, r1, a0, a1, n) {
  const at = (r, i) => { const a = a0 + (a1 - a0) * i / n; return [cu + Math.cos(a) * r, cv + Math.sin(a) * r] }
  return Array.from({length: n}, (_, i) => [at(r0, i), at(r1, i), at(r1, i + 1), at(r0, i + 1)])
}

// ---------------------------------------------------------------- bending

// A profile is the side view of a bent sheet: position and direction at even steps along it.
function bend(s0, s1, angle) {
  const out = new Float32Array(COLUMNS * 4), ds = (s1 - s0) / (COLUMNS - 1)
  let x = s0, z = 0
  for (let i = 0; i < COLUMNS; i++) {
    const s = s0 + i * ds, a = angle(s)
    if (i) { const m = angle(s - ds / 2); x += Math.cos(m) * ds; z += Math.sin(m) * ds }
    out.set([x, z, Math.cos(a), Math.sin(a)], i * 4)
  }
  return out
}

// One row of the spreadsheet: a strip folded square into steps, up and down.
const FOLD = 9
function skyline(widths, heights, radius) {
  const out = new Float32Array(COLUMNS * 4), points = []
  let x = 0
  heights.forEach((h, i) => {
    const end = x + widths[i], next = heights[i + 1]
    for (let k = 0; k < FOLD; k++) points.push([mix(x + radius, end - radius, k / (FOLD - 1)), h, 1, 0])
    if (next === undefined) return
    const up = Math.sign(next - h) || 1, r = Math.min(radius, Math.abs(next - h) / 2), q = Math.SQRT1_2
    points.push([end - r * .3, h + up * r * .3, q, up * q])
    for (let k = 0; k < FOLD; k++) points.push([end, mix(h + up * r, next - up * r, k / (FOLD - 1)), 0, up])
    points.push([end + r * .3, next - up * r * .3, q, up * q])
    x = end
  })
  for (let i = 0; i < COLUMNS; i++) out.set(points[Math.min(i, points.length - 1)], i * 4)
  return {row: out, used: points.length}
}

// A path at even steps, for a strip that stands on its edge.
function trace(point) {
  const out = new Float32Array(COLUMNS * 4), fine = 1500, line = [point(0)], length = [0]
  for (let i = 1; i <= fine; i++) {
    line.push(point(i / fine))
    length.push(length[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  }
  for (let i = 0, k = 0; i < COLUMNS; i++) {
    const want = length[fine] * i / (COLUMNS - 1)
    while (k < fine - 1 && length[k + 1] < want) k++
    const a = line[k], b = line[k + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    out.set([a[0], a[1], (b[0] - a[0]) / l, (b[1] - a[1]) / l], i * 4)
  }
  return out
}

// ---------------------------------------------------------------- the two editions

const editions = {
  day: {
    ground: '#295a4a', page: '#faf5ea', text: '#17352d', ink: '#2f4f8e', grid: '#2b477e', form: '#b7ccb4', ear: '#e4eedd', edit: '#ff6414',
    fan: ['#e3cbc1', '#b68e83'], fanBack: '#edddd5', pie: '#fbf5ea',
    lamp: [-10.8, -4.2, 7.2], aim: [.2, .2, .4], radius: .6, key: [1.72, 1.62, 1.44],
    zenith: [.42, .43, .48], horizon: [.44, .42, .38], pool: [3, 24], spread: .32,
    // Another visit finds slightly different stock on the shelf.
    other: {fan: ['#e1c9b8', '#b38c77'], form: '#c0cdae', ear: '#e8edd6', grid: '#2c4f74', ground: '#2a5a52'},
  },
  night: {
    ground: '#1a392f', page: '#ffe9cf', text: '#24382f', ink: '#3f66a6', grid: '#264a80', form: '#7ea38b', ear: '#c0d5bd', edit: '#ff8a2e',
    fan: ['#c09c91', '#714c44'], fanBack: '#d2b4aa', pie: '#ffe9cf',
    lamp: [-4.4, -1.9, 4.3], aim: [.3, .2, .3], radius: .3, key: [1.66, 1.32, .96],
    zenith: [.06, .085, .11], horizon: [.075, .08, .075], pool: [1.6, 6.8], spread: .78,
    other: {fan: ['#c99b84', '#7d503f'], form: '#8aa57c', ear: '#cad6b2', grid: '#27566e', ground: '#193734'},
  },
}

// ---------------------------------------------------------------- the set

const CARD = .018
const PAGE = [1.7, 3.46], LINE = .085, CUT = 2.31, WEAVE = 2.08, STRIP = .2, LONG = 2.72, SLITS = [.13, .46, .86, 1.26, 1.59]
const CELL = [.28, .272], DEEP = 4, ACROSS = 5, TOTAL = 1, SHEET = [.2 + DEEP * CELL[0] + .07, ACROSS * CELL[1] + .24]
const SLIDE = [1.72, 1.0], SLIDES = 7, PIN = .13
const FORM = [1.36, 1.95], EAR = .3
// The set as the camera sees it: its width and height, and where its middle is from the aim.
const SET = {wide: 4.95, high: 2.8, x: .3, y: .36}

// `applied` pieces lie on the sheet named by `like` and bend with it. `stretch` turns the first
// coordinate into length for the grain of the paper, and 0 lets the grain follow the folds.
function build() {
  const pieces = []
  const add = piece => { pieces.push({lift: CARD / 2, thick: CARD, phi: 0, s0: 0, s1: 1, stretch: 1, ...piece}); return pieces.length - 1 }
  add({name: 'ground', quads: sheet([-16, -12, 16, 22], [40, 40]), s0: -16, s1: 16, lift: -CARD / 2, ground: true, box: [-4.6, -3.4, 5.2, 4.4], texels: [392, 312]})

  // The contract. One line of text is cut out, and a new one is woven through slits below it.
  const slits = SLITS.map(u => [u - .014, WEAVE - STRIP / 2 - .012, u + .014, WEAVE + STRIP / 2 + .012])
  const page = add({name: 'page', quads: sheet([0, 0, ...PAGE], [.32, .045], [...slits, [.2, CUT - LINE / 2, 1.52, CUT + LINE / 2]]), box: [0, 0, ...PAGE], phi: Math.PI / 2 + .13, s0: -.3, s1: 3.6})
  const lines = [], ends = [.95, 1.5, 1.38, 1.52, 1.44, 1.52]
  ends.forEach((end, i) => { const v = .96 + i * .17; lines.push(...sheet([.2, v - LINE / 2, end, v + LINE / 2], [.3, .045])) })
  for (const [i, end] of [1.44, 1.52, 1.48, 1.1].entries()) { const v = CUT + .19 + i * .17; lines.push(...sheet([.2, v - LINE / 2, end, v + LINE / 2], [.3, .045])) }
  add({name: 'text', quads: lines, like: page, lift: CARD + .004, thick: .01, applied: true})
  add({name: 'strip', quads: sheet([0, -STRIP / 2, LONG, STRIP / 2], [.02, 1]), box: [0, -STRIP / 2, LONG, STRIP / 2], s1: LONG, edit: true})
  add({name: 'signature', quads: sheet([0, 0, 1, .15], [1 / 255, 1]), box: [0, 0, 1, .15], texels: [250, 6], stretch: 4})
  add({name: 'scrap', quads: sheet([0, 0, 1.5, LINE], [.02, 1]), box: [0, 0, 1.5, LINE], s1: 1.5})

  // The spreadsheet. The frame lies flat and the rows step up from it.
  const [gu, gv] = [.2, .12]
  add({name: 'frame', quads: sheet([0, 0, ...SHEET], [3, 3], [[gu, gv, gu + DEEP * CELL[0], gv + ACROSS * CELL[1]]]), box: [0, 0, ...SHEET], s1: SHEET[0]})
  const end = (stepped(Array(DEEP).fill(0)).used - 1) / (COLUMNS - 1)
  for (let r = 0; r < ACROSS; r++) {
    const row = add({name: 'row' + r, quads: sheet([0, .004, end, CELL[1] - .004], [1 / (COLUMNS - 1), 1]), box: [0, 0, end, CELL[1]], texels: [Math.round(end * (COLUMNS - 1)) + 1, 10], stretch: 0})
    if (r === TOTAL) add({name: 'total', quads: sheet([(FOLD * 7 + 7) / (COLUMNS - 1), .004, (FOLD * 9 + 8) / (COLUMNS - 1), CELL[1] - .004], [1 / (COLUMNS - 1), 1]), like: row, lift: CARD * 1.5 + .001, stretch: 0, edit: true})
  }

  // The deck, opened like a hand of cards.
  const card = [PIN - SLIDE[0], -PIN, PIN, SLIDE[1] - PIN]
  for (let i = 0; i < SLIDES; i++) add({name: 'slide' + i, quads: sheet(card, [.1, 2]), box: card, s0: card[0], s1: card[2]})
  const first = pieces.findIndex(p => p.name === 'slide0')
  for (let i = 0; i < SLIDES; i++) add({name: 'title' + i, quads: sheet([-1.36, .62, -.62 - .1 * (i % 3), .7], [.1, 2]), like: first + i, lift: CARD + .004, thick: .01, applied: true})
  add({name: 'pie', quads: sector(-.9, .22, 0, .27, TAU * .25, TAU, 40), like: first, lift: CARD + .01, applied: true})
  add({name: 'wedge', quads: sector(-.865, .255, 0, .27, 0, TAU * .25, 14), like: first, lift: CARD + .05, applied: true, edit: true})

  // The form, with windows cut in it, and a tick folded from one strip.
  const windows = [0, 1, 2].flatMap(i => { const v = 1.52 - i * .42; return [[.18, v, .42, v + .24], [.56, v, i ? 1.18 : 1.0, v + .24]] })
  const [fw, fh] = FORM, ear = steps([fw - EAR, fw], .06)
  const form = add({name: 'form', box: [0, 0, ...FORM], s1: fw, quads: [
    ...sheet([0, 0, ...FORM], [.06, .5], [...windows, [fw - EAR, fh - EAR, fw, fh]]),
    ...ear.slice(1).map((u, i) => [[ear[i], fh - EAR], [u, fh - EAR], [u, fh - EAR + fw - u], [ear[i], fh - EAR + fw - ear[i]]]),
  ]})
  // The corner is folded over, which is how anyone knows a document.
  add({name: 'ear', like: form, lift: CARD * 2, applied: true, quads: ear.slice(1).map((u, i) => [[ear[i], fh - EAR + fw - ear[i]], [ear[i], fh - EAR], [u, fh - EAR], [u, fh - EAR + fw - u]])})
  add({name: 'tick', quads: sheet([0, -.1, 1, .12], [1 / 60, 1]), box: [0, -.1, 1, .12], texels: [60, 8], edit: true, stretch: .7})
  return pieces
}

// Loops that shrink as the pen speeds up, then a flourish.
const scribble = trace(t => {
  if (t > .74) { const k = (t - .74) / .26; return [.74 * 1.16 + k * .5, .2 - .16 * Math.sin(k * 2.6) + .1 * k] }
  const a = t / .74 * TAU * 3.25 + .4
  return [t * 1.16 - .15 * mix(1.3, .7, t) * Math.sin(a), .24 - .2 * mix(1.38, .6, ease(t / .6)) * Math.cos(a)]
})
const tickFold = trace(t => t < .33 ? [mix(-.12, 0, t / .33), mix(.07, -.1, t / .33)] : [mix(0, .3, (t - .33) / .67), mix(-.1, .36, (t - .33) / .67)])

const stepped = heights => skyline([.06, ...Array(DEEP).fill(CELL[0]), .06], [0, ...heights, 0], .014)
const cells = Array.from({length: 5}, (_, set) => Array.from({length: ACROSS}, (_, r) => Array.from({length: DEEP}, (_, c) =>
  set ? .08 + c * (.21 - r * .02) + (.12 + c * .1) * (hash(set * 91 + r * 13 + c * 5 + 3) - .3) : [[.12, .26, .4, .56], [.2, .24, .54, 1.02], [.08, .42, .52, .76], [.26, .34, .62, .7], [.12, .3, .4, .5]][r][c])))

// A point on a bent sheet, and its three directions there.
function touch({axes: [x, y, z], origin, profile, phi, s0, s1}, u, v) {
  const c = Math.cos(phi), s = Math.sin(phi), k = Math.round((u * c + v * s - s0) / (s1 - s0) * (COLUMNS - 1)) * 4
  const [px, pz, tx, tz] = profile.slice(k, k + 4), a = along([0, 0, 0], [x, c], [y, s]), b = along([0, 0, 0], [x, -s], [y, c])
  const t = along([0, 0, 0], [a, tx], [z, tz])
  return [along(origin, [a, px], [b, v * c - u * s], [z, pz]), along([0, 0, 0], [t, c], [b, -s]), along([0, 0, 0], [t, s], [b, c]), along([0, 0, 0], [a, -tz], [z, tx])]
}

// Where everything stands. At rest `near` is 0, and then the time makes no difference.
function pose(pieces, {time, near}) {
  const by = Object.fromEntries(pieces.map(p => [p.name, p]))
  const yaw = a => [[Math.cos(a), Math.sin(a), 0], [-Math.sin(a), Math.cos(a), 0], [0, 0, 1]]
  const upright = (a, lean) => { const [x, y, z] = yaw(a), up = along([0, 0, 0], [y, Math.sin(lean)], [z, Math.cos(lean)]); return [x, up, cross(x, up)] }
  const set = (name, axes, origin, profile) => Object.assign(by[name], {axes, origin, profile})
  const breathe = (speed, shift) => near * Math.sin(time * speed + shift)
  const flat = (a, b) => bend(a, b, () => 0)

  set('ground', yaw(0), [0, 0, 0], flat(-16, 16))

  const curl = 3.7 + .3 * breathe(.9, 0) + .15 * near, lean = 1.44 + .05 * breathe(.7, 1)
  const pageAxes = yaw(-.27), pageAt = [-.95, -.42, 0]
  set('page', pageAxes, pageAt, bend(-.3, 3.6, s => lean * ease((s - .72) / 1.0) + .07 * Math.sin((s - 1.72) * 4) * ease((s - 1.2) / .5) + curl * ease((s - 2.42) / 1.2)))

  // The strip follows the page at the height of the slits.
  const [ex, ey, ez] = pageAxes, [origin, across, upward, outward] = touch(by.page, 0, WEAVE)
  const start = -.52 + .12 * near * Math.sin(time * .8)
  set('strip', [across, upward, outward], along(origin, [outward, CARD / 2], [across, start]), weave(start, near, time))
  set('signature', [ex, ez, ey], along(pageAt, [ex, .32], [ey, .2], [ez, CARD]), scribble)
  set('scrap', [yaw(.5)[0], ez, along([0, 0, 0], [yaw(.5)[1], -1])], [-2.05, -.55, .002], bend(0, 1.5, s => .35 - 1.5 * s * s * (1 + .1 * breathe(1.2, 0))))

  const gridAxes = yaw(Math.PI / 2 + .09), gridAt = [2.69, -.68, .004]
  set('frame', gridAxes, gridAt, flat(0, SHEET[0]))
  const beat = time / 2.6, n = Math.floor(beat), f = beat - n
  const heights = cells[0].map((row, r) => row.map((still, c) => mix(still, mix(cells[n % 5][r][c], cells[(n + 1) % 5][r][c], ease((f - .05 * (c + r)) / .45)), near)))
  // The last cell of one row is the total of all the others, so it rises when they do.
  heights[TOTAL][DEEP - 1] = 0
  heights[TOTAL][DEEP - 1] = heights.flat().reduce((sum, h) => sum + h) * .134
  heights.forEach((row, r) => set('row' + r, gridAxes, along(gridAt, [gridAxes[0], .2 - .06], [gridAxes[1], .12 + r * CELL[1]]), stepped(row).row))

  const fan = upright(-.12, .2)
  // The slides flex almost together, or they would pass through one another.
  for (let i = 0; i < SLIDES; i++) {
    const a = (3 - mix(17.5, 20.5 + 1.2 * Math.sin(time * .9 - i * .35), near) * i) * Math.PI / 180
    const u = along([0, 0, 0], [fan[0], Math.cos(a)], [fan[1], Math.sin(a)]), v = along([0, 0, 0], [fan[0], -Math.sin(a)], [fan[1], Math.cos(a)])
    set('slide' + i, [u, v, fan[2]], along([-.74, .74, .225], [fan[2], -.082 * i]), bend(PIN - SLIDE[0], PIN, s => (.12 + .025 * breathe(1.1, -i * .15)) * s))
  }

  const form = upright(-.1, .1), formAt = [.86, 1.3, 0]
  const arch = bend(0, FORM[0], s => .28 - .35 * s)
  set('form', form, formAt, arch)
  const drop = near * .2 * Math.max(0, Math.sin(time * 1.4)) ** 2
  set('tick', [form[0], form[2], form[1]], along(formAt, [form[0], .3], [form[1], 1.64], [form[2], .08 + drop]), tickFold)

  for (const p of pieces) if (p.like !== undefined) { const {axes, origin, profile} = pieces[p.like]; Object.assign(p, {axes, origin, profile}) }
}

function weave(start, near, time) {
  const crossings = SLITS.map(u => u - start), depth = .042, last = crossings[4] + .12
  const height = s => {
    let side = 1, h = 0
    for (const c of crossings) { h += side * -2 * ease((s - c + .1) / .2); side = -side }
    return depth * (1 + h)
  }
  const slope = s => Math.atan((height(s + .004) - height(s - .004)) / .008), loose = .25 * near * Math.sin(time * 1.3)
  const out = bend(0, LONG, s => slope(s) - (1.5 + loose) * ease(1 - s / .5) + (3.4 + loose) * ease((s - last) / (LONG - last)))
  // Bending starts at one end, so move the strip back to lie level in its slits.
  const i = Math.round(crossings[2] / LONG * (COLUMNS - 1)) * 4, dx = crossings[2] - out[i], dz = -out[i + 1]
  for (let k = 0; k < out.length; k += 4) { out[k] += dx; out[k + 1] += dz }
  return out
}

// ---------------------------------------------------------------- shaders

const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp sampler2DShadow;
uniform sampler2D profiles, pieces;
vec4 piece(int o, int k) { return texelFetch(pieces, ivec2(k, o), 0); }
float run; vec3 V;
// Take a point of a flat sheet, bend it, and stand it in the set.
void place(int o, vec2 uv, float h, out vec3 p, out vec3 n, out vec3 u) {
  vec4 a = piece(o, 0), b = piece(o, 1), c = piece(o, 2), e = piece(o, 3);
  float s = dot(uv, e.xy), t = dot(uv, vec2(-e.y, e.x)), f = clamp((s - e.z) * e.w, 0., 1.) * ${COLUMNS - 1}.;
  int i = min(int(f), ${COLUMNS - 2});
  vec4 q = mix(texelFetch(profiles, ivec2(i, o), 0), texelFetch(profiles, ivec2(i + 1, o), 0), f - float(i));
  q.zw = normalize(q.zw); run = q.x + q.y;
  vec3 N = vec3(-q.w, 0, q.z), P = vec3(q.x, t, q.y) + N * h, U = vec3(q.z, 0, q.w) * e.x - vec3(0, e.y, 0);
  mat3 m = transpose(mat3(a.xyz, b.xyz, c.xyz));
  p = m * P + vec3(a.w, b.w, c.w); n = m * N; u = m * U; V = m * (vec3(q.z, 0, q.w) * e.y + vec3(0, e.x, 0));
}`

const lighting = `
uniform sampler2D depths; uniform sampler2DShadow shadows; uniform mat4 lamp, lampPlane;
uniform vec3 lampAt, key, aim; uniform vec2 pool; uniform vec4 soft;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
vec2 spiral(int i, float n, float turn) { float r = sqrt((float(i) + .5) / n), a = float(i) * 2.39996323 + turn; return r * vec2(cos(a), sin(a)); }
// How much of the lamp a point can see. First find what stands in the way, then blur by its
// distance. The search looks harder near its centre, or a thin strip could slip through.
float seen(vec3 p, vec3 n, vec2 pixel) {
  vec4 q = lamp * vec4(p, 1); vec3 s = q.xyz / q.w * .5 + .5;
  if (any(greaterThan(abs(s.xy - .5), vec2(.497))) || s.z >= 1.) return 1.;
  vec4 plane = lampPlane * vec4(n, -dot(n, p));
  vec2 slope = clamp(-plane.xy / (abs(plane.z) < 1e-6 ? 1e-6 : plane.z), -2., 2.);
  float turn = grain(pixel) * 6.2831853, wide = soft.x * max(s.z - soft.y, 0.), sum = 0., hits = 0.;
  for (int i = 0; i < 14; i++) {
    vec2 o = spiral(i, 14., turn); o *= length(o) * wide; float d = textureLod(depths, s.xy + o, 0.).r, r = s.z + dot(slope, o) - soft.z;
    if (d < r) { sum += r - d; hits++; }
  }
  if (hits < .5) return 1.;
  float blur = max(soft.x * sum / hits, soft.w), lit = 0.;
  for (int i = 0; i < 24; i++) { vec2 o = spiral(i, 24., turn) * blur; lit += texture(shadows, vec3(s.xy + o, s.z + dot(slope, o) - soft.z)); }
  return lit / 24.;
}
// The lamp weakens with distance, and its beam fades towards the rim.
float falloff(vec3 p) {
  vec3 d = p - aim, b = aim - lampAt, l = p - lampAt, a = normalize(b); d -= a * dot(d, a);
  return dot(b, b) / dot(l, l) * (1. - smoothstep(pool.x, pool.y, length(d)));
}
// Light on a surface from the lamp. Card lets a little through from behind.
vec3 direct(vec3 p, vec3 g, vec3 n, float thin, vec2 pixel) {
  vec3 l = normalize(lampAt - p); float side = dot(g, l), facing = dot(n, l);
  float lit = seen(p + (side > 0. ? g : -g * 2.5) * .012, side > 0. ? g : -g, pixel) * falloff(p);
  return key * lit * (side > 0. ? max(facing, 0.) * smoothstep(0., .06, side) : thin * -side);
}`

const quadVertex = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`

const shaders = {
  photo: [`${head}
layout(location = 0) in vec4 a; layout(location = 1) in vec2 wall;
uniform mat4 camera; centroid out vec3 P, N, U; centroid out vec2 sheetAt, bounceAt; flat out vec4 paint; flat out vec2 cut;
void main() {
  int o = int(a.w + .5); vec4 m = piece(o, 4); vec3 n, u;
  place(o, a.xy, m.x + a.z * m.y * .5, P, n, u);
  float edge = step(.01, dot(wall, wall));
  N = edge > .5 ? u * wall.x + V * wall.y : n * a.z; U = u;
  vec4 chart = piece(o, a.z > 0. || edge > .5 ? 5 : 6); bounceAt = a.xy * chart.xy + chart.zw;
  paint = piece(o, a.z > 0. && edge < .5 ? 7 : 8); sheetAt = vec2(m.z > 0. ? a.x * m.z : run, a.y) + float(o) * vec2(.37, .71); cut = vec2(edge, m.w);
  gl_Position = camera * vec4(P, 1);
}`, `${head}${lighting}
centroid in vec3 P, N, U; centroid in vec2 sheetAt, bounceAt; flat in vec4 paint; flat in vec2 cut; out vec4 color;
uniform sampler2D fibre, bounce, bounceNear; uniform float near, sharp; uniform vec3 eye; uniform vec4 floorChart;
float focus(float d) { return .5 + .5 * sign(d) * min(max(abs(d) - .5, 0.) * .3, 1.); }
void main() {
  vec3 g = normalize(N), u = normalize(U - g * dot(U, g)), v = cross(g, u);
  vec4 f = texture(fibre, sheetAt * .42);
  vec3 n = cut.x > .5 ? g : normalize(g - (u * (f.r - .5) + v * (f.g - .5)) * .65);
  vec3 albedo = paint.rgb * (1. + (f.b - .5) * .28);
  albedo *= 1. + (f.a - .5) * .16; albedo = mix(albedo, vec3(1), cut.x * .24);
  vec3 light = direct(P, g, n, paint.a, gl_FragCoord.xy);
  vec2 b = cut.y > .5 ? clamp(bounceAt, floorChart.xy, floorChart.zw) : bounceAt;
  light += mix(texture(bounce, b).rgb, texture(bounceNear, b).rgb, near) * (1. + dot(n - g, vec3(-.3, -.2, .9)));
  vec3 c = albedo * light;
  // Bright paper rolls off without a change of hue, as a careful retoucher would keep it.
  float top = max(c.r, max(c.g, c.b)), kept = top > .7 ? 1. - .3 * exp((.7 - top) / .3) : top;
  c *= kept / top;
  color = vec4(pow(c, vec3(1. / 2.2)), focus(distance(P, eye) - sharp));
}`],
  // A lens has one sharp distance. Alpha carries how far each point is from it.
  lens: [quadVertex, `#version 300 es
precision highp float; uniform sampler2D plate; uniform float reach; out vec4 color;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main() {
  vec2 size = vec2(textureSize(plate, 0)), at = gl_FragCoord.xy / size; vec4 c = texture(plate, at); float own = abs(c.a - .5) * 2.;
  vec3 sum = c.rgb * c.rgb; float n = 1., turn = grain(gl_FragCoord.xy) * 6.2831853;
  for (int i = 0; i < 20; i++) {
    float r = sqrt((float(i) + .5) / 20.), a = float(i) * 2.39996323 + turn; vec4 s = texture(plate, at + vec2(cos(a), sin(a)) * r * reach / size);
    float blur = abs(s.a - .5) * 2.; if (s.a > c.a) blur = min(blur, own);
    float w = smoothstep(r - .15, r + .15, blur * 1.0001); sum += s.rgb * s.rgb * w; n += w;
  }
  color = vec4(sqrt(sum / n) + (grain(gl_FragCoord.yx + 7.) - .5) * .012, 1);
}`],
  shadow: [`${head}
layout(location = 0) in vec4 a; uniform mat4 camera;
void main() { int o = int(a.w + .5); vec4 m = piece(o, 4); vec3 p, n, u; place(o, a.xy, m.x + a.z * m.y * .5, p, n, u); gl_Position = camera * vec4(p, 1); }`,
  `#version 300 es
precision highp float; void main() {}`],

  // Every place in the bounce map: where it is, which way it faces, what colour it has.
  chart: [`${head}
layout(location = 0) in vec4 a; layout(location = 1) in vec2 b; out vec2 uv; flat out ivec2 id;
void main() { uv = a.zw; id = ivec2(b + vec2(.5, 0)); gl_Position = vec4(a.xy, 0, 1); }`, `${head}
in vec2 uv; flat in ivec2 id; layout(location = 0) out vec4 at; layout(location = 1) out vec4 facing; layout(location = 2) out vec4 paint;
void main() { vec3 p, n, u; vec4 m = piece(id.x, 4); place(id.x, uv, m.x + float(id.y) * m.y * .5, p, n, u); at = vec4(p, 1); facing = vec4(n * float(id.y), 1); paint = piece(id.x, id.y > 0 ? 7 : 8); }`],
  glow: [quadVertex, `${head}${lighting}
uniform sampler2D at, facing, paint, bounce; out vec4 color;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy); vec4 p = texelFetch(at, i, 0), c = texelFetch(paint, i, 0); if (p.w < .5) discard;
  vec3 n = texelFetch(facing, i, 0).xyz;
  color = vec4(c.rgb * (direct(p.xyz, n, n, c.a, gl_FragCoord.xy) + texelFetch(bounce, i, 0).rgb), 1);
}`],
  // The set seen along one direction, one layer of paper at a time, with the glow of both sides.
  peel: [`${head}
layout(location = 0) in vec4 a; uniform mat3 view; uniform vec4 crop; out float d; out vec2 front, back; out vec3 n;
void main() {
  int o = int(a.w + .5); vec4 m = piece(o, 4), f = piece(o, 5), b = piece(o, 6); vec3 p, u; place(o, a.xy, m.x, p, n, u);
  vec3 q = p * view; d = q.z; front = a.xy * f.xy + f.zw; back = a.xy * b.xy + b.zw; gl_Position = vec4((q.xy - crop.xy) * crop.zw, d / 9., 1);
}`, `${head}
in float d; in vec2 front, back; in vec3 n; uniform mat3 view; uniform sampler2D glow, before;
layout(location = 0) out vec4 near; layout(location = 1) out vec4 far; layout(location = 2) out vec4 depth;
void main() {
  if (d < texelFetch(before, ivec2(gl_FragCoord.xy), 0).r + 1e-3) discard;
  vec3 f = textureLod(glow, front, 0.).rgb, b = textureLod(glow, back, 0.).rgb; bool toward = dot(n, view[2]) < 0.;
  near = vec4(toward ? f : b, d); far = vec4(toward ? b : f, 1); depth = vec4(d);
}`],
  gather: [quadVertex, `${head}
uniform sampler2D at, facing, glow; uniform sampler2DArray nears, fars; uniform mat3 view; uniform vec4 crop, groundChart; uniform vec3 zenith, horizon; uniform float weight; uniform int layers;
out vec4 color;
vec3 studio(vec3 d) { return mix(horizon, zenith, smoothstep(0., .9, d.z)); }
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy); vec4 p = texelFetch(at, i, 0); if (p.w < .5) discard;
  vec3 n = texelFetch(facing, i, 0).xyz, w = view[2]; float c = dot(n, w);
  vec3 q = (p.xyz + n * .02) * view; ivec2 size = textureSize(nears, 0).xy, t = ivec2(((q.xy - crop.xy) * crop.zw * .5 + .5) * vec2(size));
  float slack = min(.008 + .012 * sqrt(max(1. - c * c, 0.)) / max(abs(c), .05), .1); vec3 found = vec3(-1);
  if (all(greaterThanEqual(t, ivec2(0))) && all(lessThan(t, size))) {
    if (c > 0.) { for (int k = 0; k < layers; k++) { vec4 s = texelFetch(nears, ivec3(t, k), 0); if (s.a > 90.) break; if (s.a > q.z + slack) { found = s.rgb; break; } } }
    else { int hit = -1; for (int k = 0; k < layers; k++) { if (texelFetch(nears, ivec3(t, k), 0).a > q.z - slack) break; hit = k; } if (hit >= 0) found = texelFetch(fars, ivec3(t, hit), 0).rgb; }
  }
  if (found.x < 0.) {
    if (c > 0.) found = studio(w);
    else { vec3 g = p.xyz - w * max(p.z, 0.) / max(w.z, .02); found = textureLod(glow, clamp(g.xy, vec2(-4.5, -3.3), vec2(5.1, 4.3)) * groundChart.xy + groundChart.zw, 0.).rgb; }
  }
  color = vec4(found * abs(c) * weight, 1);
}`],
  // Card stock: drawn fibres over a soft cloud of pulp, stored as slope, tone and fibre.
  pulp: [quadVertex, `#version 300 es
precision highp float; uniform sampler2D strands; out vec4 color;
float h(ivec2 p, int m) { p = ((p % m) + m) % m; uint n = uint(p.x) * 1597334673u ^ uint(p.y) * 3812015801u ^ uint(m) * 2798796415u; n = (n ^ (n >> 15)) * 2246822519u; return float((n ^ (n >> 13)) & 65535u) / 65535.; }
float noise(vec2 p, int m) { p *= float(m); ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f *= f * (3. - 2. * f); return mix(mix(h(i, m), h(i + ivec2(1, 0), m), f.x), mix(h(i + ivec2(0, 1), m), h(i + 1, m), f.x), f.y); }
float height(vec2 p) { return texture(strands, p).r * .9 + noise(p, 340) * .34 + noise(p, 150) * .3 + noise(p, 61) * .2; }
void main() {
  vec2 p = gl_FragCoord.xy / 1024.; float e = 1. / 1024., a = height(p);
  float tone = noise(p, 23) * .35 + noise(p, 61) * .3 + noise(p, 190) * .35;
  color = vec4(.5 + (height(p + vec2(e, 0)) - a) * .8, .5 + (height(p + vec2(0, e)) - a) * .8, tone, .5 + (texture(strands, p).r - .3) * .8);
}`],
}

// ---------------------------------------------------------------- matrices, by column

const times = (a, b) => Array.from({length: 16}, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + i % 4] * b[(i >> 2) * 4 + k], 0))
function look(from, to) {
  const z = unit(along(from, [to, -1])), x = unit(cross([0, 0, 1], z)), y = cross(z, x)
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, from), -dot(y, from), -dot(z, from), 1]
}
const lens = (fx, fy, n, f) => [fx, 0, 0, 0, 0, fy, 0, 0, 0, 0, (n + f) / (n - f), -1, 0, 0, 2 * n * f / (n - f), 0]
function inverse(m) {
  const a = Array.from({length: 4}, (_, r) => [0, 1, 2, 3, 4, 5, 6, 7].map(c => c < 4 ? m[c * 4 + r] : +(c - 4 === r)))
  for (let i = 0; i < 4; i++) {
    let p = i; for (let r = i; r < 4; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r
    const row = a[p], d = row[i]; a[p] = a[i]; a[i] = row.map(v => v / d)
    for (let r = 0; r < 4; r++) if (r !== i) { const k = a[r][i]; a[r] = a[r].map((v, c) => v - k * a[i][c]) }
  }
  return Array.from({length: 16}, (_, i) => a[i % 4][4 + (i >> 2)])
}
const transpose = m => m.map((_, i) => m[(i % 4) * 4 + (i >> 2)])

// ---------------------------------------------------------------- the poster

const MAP = 512, SHADOW = 2048, LAYERS = 8, VIEW = 224

export async function poster({canvas, seed}) {
  const gl = canvas.getContext('webgl2', {antialias: false, alpha: false, powerPreference: 'high-performance'})
  gl.drawingBufferColorSpace = 'display-p3'
  gl.getExtension('EXT_color_buffer_float')
  gl.getExtension('OES_texture_float_linear')
  const wide = gl.getExtension('EXT_texture_filter_anisotropic')

  const programs = {}
  for (const [name, sources] of Object.entries(shaders)) {
    const program = gl.createProgram()
    sources.forEach((source, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s) })
    gl.linkProgram(program); programs[name] = {program, at: {}}
  }
  for (const p of Object.values(programs)) if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p.program) + gl.getAttachedShaders(p.program).map(s => gl.getShaderInfoLog(s)).join('\n'))
  let current
  const use = name => { current = programs[name]; gl.useProgram(current.program) }
  const where = name => current.at[name] === undefined ? current.at[name] = gl.getUniformLocation(current.program, name) : current.at[name]
  const send = values => { for (const [name, v] of Object.entries(values)) {
    const l = where(name)
    if (typeof v === 'number') gl.uniform1f(l, v)
    else if (v.length === 16) gl.uniformMatrix4fv(l, false, v)
    else if (v.length === 9) gl.uniformMatrix3fv(l, false, v)
    else gl[`uniform${v.length}fv`](l, v)
  } }
  const bind = textures => { let i = 0; for (const [name, t] of Object.entries(textures)) {
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(t.kind ?? gl.TEXTURE_2D, t.texture); gl.bindSampler(i, t.sampler ?? null); gl.uniform1i(where(name), i++)
  } }
  const texture = (format, w, h, {filter = gl.NEAREST, wrap = gl.CLAMP_TO_EDGE, depth, levels = 1} = {}) => {
    const kind = depth ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(kind, t)
    depth ? gl.texStorage3D(kind, 1, format, w, h, depth) : gl.texStorage2D(kind, levels, format, w, h)
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter); gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(kind, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(kind, gl.TEXTURE_WRAP_T, wrap)
    return {texture: t, kind, w, h}
  }
  const target = (colors, depth) => {
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    colors.forEach((c, i) => c.layer === undefined ? gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, c.texture, 0) : gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, c.texture, 0, c.layer))
    if (depth?.texture) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth.texture, 0)
    else if (depth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
    gl.drawBuffers(colors.length ? colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE])
    return f
  }

  // Cut the paper.
  const pieces = build(), points = [], groups = {bodies: [], rest: [], ground: []}
  pieces.forEach((piece, id) => {
    const seen = [new Map(), new Map()], edges = new Map()
    const vertex = ([u, v], side, wall) => {
      const put = () => points.push(u, v, side, id, ...(wall ?? [0, 0])) / 6 - 1
      if (wall) return put()
      const known = seen[side > 0 ? 0 : 1], k = `${u.toFixed(4)},${v.toFixed(4)}`
      if (!known.has(k)) known.set(k, put())
      return known.get(k)
    }
    const face = piece.ground ? groups.ground : piece.applied ? groups.rest : groups.bodies
    for (const quad of piece.quads) {
      const f = quad.map(p => vertex(p, 1)); face.push(f[0], f[1], f[2], f[0], f[2], f[3])
      if (piece.ground) continue
      const b = quad.map(p => vertex(p, -1)); groups.rest.push(b[0], b[2], b[1], b[0], b[3], b[2])
      f.forEach((a, i) => {
        const z = f[(i + 1) % 4]; if (a === z) return
        const back = `${z},${a}`; edges.has(back) ? edges.delete(back) : edges.set(`${a},${z}`, [quad[i], quad[(i + 1) % 4]])
      })
    }
    for (const [a, b] of edges.values()) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), wall = [(b[1] - a[1]) / l, (a[0] - b[0]) / l]
      const w = [vertex(a, 1, wall), vertex(b, 1, wall), vertex(b, -1, wall), vertex(a, -1, wall)]
      groups.rest.push(w[0], w[2], w[1], w[0], w[3], w[2])
    }
  })
  const indices = new Uint32Array([...groups.bodies, ...groups.rest, ...groups.ground])
  const counts = {bodies: groups.bodies.length, paper: groups.bodies.length + groups.rest.length, all: indices.length}
  const layout = (data, sizes) => {
    const array = gl.createVertexArray(); gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW)
    let offset = 0; const stride = sizes.reduce((a, b) => a + b) * 4
    sizes.forEach((size, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset); offset += size * 4 })
    return array
  }
  const paper = layout(points, [4, 2])
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)

  // Give each side of each piece its own field in the bounce map.
  const charts = []; let x = 0, y = 0, shelf = 0
  const fields = pieces.flatMap((p, id) => p.box ? [1, ...(p.ground ? [] : [-1])].map(side => ({p, id, side, size: p.texels ?? [0, 1].map(k => Math.ceil((p.box[k + 2] - p.box[k]) * 34) + 2)})) : [])
  for (const {p, id, side, size: [w, h]} of fields.sort((a, b) => b.size[1] - a.size[1])) {
    if (x + w > MAP) { x = 0; y += shelf; shelf = 0 }
    shelf = Math.max(shelf, h)
    const [u0, v0, u1, v1] = p.box, du = (u1 - u0) / (w - 1), dv = (v1 - v0) / (h - 1)
    p[side > 0 ? 'front' : 'back'] = [1 / du / MAP, 1 / dv / MAP, (x + .5 - u0 / du) / MAP, (y + .5 - v0 / dv) / MAP]
    p.edges ??= [(x + 1) / MAP, (y + 1) / MAP, (x + w - 1) / MAP, (y + h - 1) / MAP]
    const corner = (i, j) => charts.push((x + i * w) / MAP * 2 - 1, (y + j * h) / MAP * 2 - 1, u0 + du * (i * w - .5), v0 + dv * (j * h - .5), id, side)
    corner(0, 0); corner(1, 0); corner(1, 1); corner(0, 0); corner(1, 1); corner(0, 1)
    x += w
  }
  for (const p of pieces) if (p.like !== undefined) { const {front, back, phi, s0, s1} = pieces[p.like]; Object.assign(p, {front, back, phi, s0, s1}) }
  for (const p of pieces) p.back ??= p.front
  const chartArray = layout(charts, [4, 2]), empty = gl.createVertexArray()

  // Make the stock.
  const pulp = texture(gl.RGBA8, 1024, 1024, {filter: gl.LINEAR, wrap: gl.REPEAT, levels: 11})
  {
    const drawing = new OffscreenCanvas(1024, 1024), c = drawing.getContext('2d'); let k = 1
    const next = () => hash(k++)
    c.fillRect(0, 0, 1024, 1024); c.lineCap = 'round'
    for (let i = 0; i < 2600; i++) {
      const px = next() * 1024, py = next() * 1024, a = next() * TAU, l = 8 + next() * 34, b = (next() - .5) * 1.6
      c.strokeStyle = `rgba(255,255,255,${.12 + next() * .4})`; c.lineWidth = .8 + next() * 1.3; c.beginPath()
      for (const ox of [0, -1024]) for (const oy of [0, -1024]) {
        const sx = px + (px + 60 > 1024 ? ox : 0), sy = py + (py + 60 > 1024 ? oy : 0)
        c.moveTo(sx, sy); c.quadraticCurveTo(sx + Math.cos(a) * l * .5, sy + Math.sin(a) * l * .5, sx + Math.cos(a + b) * l, sy + Math.sin(a + b) * l)
      }
      c.stroke()
    }
    const strands = texture(gl.RGBA8, 1024, 1024, {filter: gl.LINEAR, wrap: gl.REPEAT})
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, drawing)
    const f = target([pulp]); gl.viewport(0, 0, 1024, 1024); gl.bindVertexArray(empty); use('pulp'); bind({strands}); gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pulp.texture); gl.generateMipmap(gl.TEXTURE_2D)
    if (wide) gl.texParameterf(gl.TEXTURE_2D, wide.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    gl.deleteFramebuffer(f); gl.deleteTexture(strands.texture)
  }

  const profileMap = texture(gl.RGBA32F, COLUMNS, pieces.length), pieceMap = texture(gl.RGBA32F, 9, pieces.length)
  const profileData = new Float32Array(COLUMNS * 4 * pieces.length), pieceData = new Float32Array(36 * pieces.length)
  const shadowMap = texture(gl.DEPTH_COMPONENT32F, SHADOW, SHADOW), shadowTarget = target([], shadowMap)
  const sampler = filter => {
    const s = gl.createSampler()
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.samplerParameteri(s, wrap, gl.CLAMP_TO_EDGE)
    for (const scale of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.samplerParameteri(s, scale, filter)
    return s
  }
  const compare = sampler(gl.LINEAR), plain = sampler(gl.NEAREST)
  gl.samplerParameteri(compare, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.samplerParameteri(compare, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
  const tables = {profiles: profileMap, pieces: pieceMap}
  const lampTextures = {depths: {...shadowMap, sampler: plain}, shadows: {...shadowMap, sampler: compare}}

  const colorsOf = look => {
    const stock = (name, k) => {
      const [a, b] = [look, look.other].map(from => from[name] === undefined ? undefined : linear(k === undefined ? from[name] : from[name][k]))
      return b ? a.map((v, i) => mix(v, b[i], hash(seed * 977 + name.length) * Math.min(1, seed * 20))) : a
    }
    return ({name, edit}) => {
      const kind = name.replace(/\d/, ''), order = +name.slice(kind.length) / (SLIDES - 1)
      if (edit) return [stock('edit'), stock('edit'), .1]
      if (kind === 'slide') { const last = stock('fan', 1); return [stock('fan', 0).map((v, i) => mix(v, last[i], order)), stock('fanBack'), .08] }
      if (kind === 'scrap') return [stock('text'), stock('page'), .05]
      const own = stock({row: 'grid', frame: 'grid', signature: 'ink', title: 'pie'}[kind] ?? kind)
      return [own, own, {page: .16, row: .03, frame: .03}[kind] ?? .08]
    }
  }

  function arrange(edition, state) {
    pose(pieces, state)
    pieces.forEach((p, i) => {
      const c = Math.cos(p.phi), s = Math.sin(p.phi), [x, y, z] = p.axes
      const turned = [along([0, 0, 0], [x, c], [y, s]), along([0, 0, 0], [x, -s], [y, c]), z], [front, back, thin] = edition.paint[i]
      for (let k = 0; k < 3; k++) pieceData.set([turned[0][k], turned[1][k], turned[2][k], p.origin[k]], i * 36 + k * 4)
      pieceData.set([c, s, p.s0, 1 / (p.s1 - p.s0), p.lift, p.thick, p.stretch, p.ground ? 1 : 0, ...p.front, ...p.back, ...front, thin, ...back, thin], i * 36 + 12)
      profileData.set(p.profile, i * COLUMNS * 4)
    })
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, profileMap.texture); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COLUMNS, pieces.length, gl.RGBA, gl.FLOAT, profileData)
    gl.bindTexture(gl.TEXTURE_2D, pieceMap.texture); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 9, pieces.length, gl.RGBA, gl.FLOAT, pieceData)
  }

  // Set the lamp, and draw what it sees.
  function light(edition, x, y) {
    const turn = x * .16, [ax, ay, az] = edition.aim, [dx, dy, dz] = edition.lamp.map((v, i) => v - edition.aim[i])
    const at = [ax + dx * Math.cos(turn) - dy * Math.sin(turn), ay + dx * Math.sin(turn) + dy * Math.cos(turn), az + dz * (1 - y * .14)]
    const far = Math.hypot(dx, dy, dz) + 6, near = Math.max(far - 13, .8), half = edition.spread
    const view = times(lens(1 / half, 1 / half, near, far), look(at, edition.aim)), k = edition.radius * (far - near) / (far * near) / half / 2
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget); gl.viewport(0, 0, SHADOW, SHADOW)
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.bindVertexArray(paper); use('shadow'); bind(tables); send({camera: view}); gl.drawElements(gl.TRIANGLES, counts.paper, gl.UNSIGNED_INT, 0)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    const depthOf = d => far / (far - near) - far * near / (far - near) / d
    const lampLength = Math.hypot(dx, dy, dz)
    return {lamp: view, lampPlane: transpose(inverse(view)), lampAt: at, key: edition.key, aim: edition.aim, pool: edition.pool, soft: [k, depthOf(Math.max(lampLength - 2.6, near)), depthOf(lampLength) - depthOf(lampLength - .012), 1 / SHADOW]}
  }

  // Gather the light that comes from the studio and from other sheets. The set is seen from many
  // sides, and each point of paper takes the glow of whatever it faces along that direction.
  function openStudio() {
    const at = texture(gl.RGBA32F, MAP, MAP), facing = texture(gl.RGBA16F, MAP, MAP), paint = texture(gl.RGBA16F, MAP, MAP), glow = texture(gl.RGBA16F, MAP, MAP, {filter: gl.LINEAR}), rough = texture(gl.RGBA16F, MAP, MAP)
    const nears = texture(gl.RGBA16F, VIEW, VIEW, {depth: LAYERS}), fars = texture(gl.RGBA16F, VIEW, VIEW, {depth: LAYERS}), before = [0, 1].map(() => texture(gl.R32F, VIEW, VIEW))
    const depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, VIEW, VIEW)
    const charts = target([at, facing, paint]), glowTarget = target([glow]), roughTarget = target([rough]), start = target([before[1]])
    const layers = Array.from({length: LAYERS}, (_, layer) => target([{...nears, layer}, {...fars, layer}, before[layer % 2]], depth))
    return {at, facing, paint, glow, rough, nears, fars, before, charts, glowTarget, roughTarget, start, layers, close() {
      for (const t of [at, facing, paint, glow, rough, nears, fars, ...before]) gl.deleteTexture(t.texture)
      for (const f of [charts, glowTarget, roughTarget, start, ...layers]) gl.deleteFramebuffer(f)
      gl.deleteRenderbuffer(depth)
    }}
  }
  function bounce(edition, s) {
    const result = texture(gl.RGBA16F, MAP, MAP, {filter: gl.LINEAR}), resultTarget = target([result]), rest = light(edition, 0, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.charts); gl.viewport(0, 0, MAP, MAP); gl.disable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bindVertexArray(chartArray); use('chart'); bind(tables); gl.drawArrays(gl.TRIANGLES, 0, charts.length / 6)
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.roughTarget); gl.clear(gl.COLOR_BUFFER_BIT)
    const shine = previous => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.glowTarget); gl.viewport(0, 0, MAP, MAP); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(empty)
      use('glow'); bind({...tables, ...lampTextures, at: s.at, facing: s.facing, paint: s.paint, bounce: previous}); send(rest); gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const collect = (into, n) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, into); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
      for (let i = 0; i < n; i++) {
        const z = (i + .5) / n, a = i * 2.39996323 + n, r = Math.sqrt(1 - z * z), w = [r * Math.cos(a), r * Math.sin(a), z]
        const spin = hash(i + n) * TAU, side = unit(cross(w, Math.abs(z) < .9 ? [0, 0, 1] : [1, 0, 0])), other = cross(w, side)
        const e = along([0, 0, 0], [side, Math.cos(spin)], [other, Math.sin(spin)]), g = cross(w, e), view = [...e, ...g, ...w], middle = [.1, .2, .9]
        const crop = [dot(e, middle) + hash(i * 3) * .02, dot(g, middle) + hash(i * 7) * .02, 1 / 2.9, 1 / 2.9]
        gl.bindFramebuffer(gl.FRAMEBUFFER, s.start); gl.clearBufferfv(gl.COLOR, 0, [-99, 0, 0, 0])
        gl.viewport(0, 0, VIEW, VIEW); gl.enable(gl.DEPTH_TEST); gl.bindVertexArray(paper); use('peel'); send({view, crop})
        for (let k = 0; k < LAYERS; k++) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, s.layers[k])
          gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 99]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 2, [99, 0, 0, 0]); gl.clearBufferfv(gl.DEPTH, 0, [1])
          bind({...tables, glow: s.glow, before: s.before[(k + 1) % 2]}); gl.drawElements(gl.TRIANGLES, counts.bodies, gl.UNSIGNED_INT, 0)
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, into); gl.viewport(0, 0, MAP, MAP); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
        gl.bindVertexArray(empty); use('gather'); bind({at: s.at, facing: s.facing, glow: s.glow, nears: s.nears, fars: s.fars}); gl.uniform1i(where('layers'), LAYERS)
        send({view, crop, groundChart: pieces[0].front, zenith: edition.zenith, horizon: edition.horizon, weight: 2 / n}); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND)
      }
    }
    shine(s.rough); collect(s.roughTarget, 24); shine(s.rough); collect(resultTarget, 96)
    gl.deleteFramebuffer(resultTarget)
    return result
  }

  const prepared = {}
  function prepare(look) {
    const edition = {...look, paint: pieces.map(colorsOf(look))}, studio = openStudio()
    // A poster that never grows can use the light of its resting pose throughout.
    const [still, alive = still] = (grown === rest ? [0] : [0, 1]).map(near => { arrange(edition, {time: near * 1.2, near}); return bounce(edition, studio) })
    studio.close()
    return {edition, still, alive}
  }

  let width = 820, height = 480, rest, grown, plates
  return {
    size(w, h, density) {
      width = w; height = h
      const W = canvas.width = Math.round(w * density), H = canvas.height = Math.round(h * density)
      if (plates) { gl.deleteTexture(plates.plate.texture); plates.buffers.forEach(b => gl.deleteRenderbuffer(b)); gl.deleteFramebuffer(plates.exposed); gl.deleteFramebuffer(plates.developed) }
      const plate = texture(gl.RGBA8, W, H, {filter: gl.LINEAR}), developed = target([plate]), exposed = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, exposed)
      const buffers = [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([format, place]) => {
        const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, W, H)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, b); return b
      })
      plates = {plate, developed, exposed, buffers, W, H, reach: 3.4 * density}
      // The set stands clear above the name. A large canvas is cropped at rest, most of all when
      // another poster has grown. When this one grows the whole canvas shows, so the camera can
      // come closer. A small canvas is never cropped.
      const name = Math.max(110, h * .225), cropped = w >= 544
      const fit = (wide, top, bottom) => { const k = Math.min(wide / SET.wide, (bottom - top) / SET.high); return [k, 2 * k * SET.x / w, (h - top - bottom - 2 * k * SET.y) / h] }
      rest = cropped ? fit(w * .62, h * .1, h * .834 - name) : fit(w, 8, h - name)
      grown = cropped ? fit(w * .84, h * .04, h - name) : rest
    },
    draw({time, near, x, y, night}) {
      const {edition, still, alive} = prepared[night] ??= prepare(editions[night ? 'night' : 'day'])
      arrange(edition, {time, near})
      const lamp = light(edition, x, y)
      const rise = .47 - y * .02, turn = x * .03, far = 10, aim = [0, 0, .6]
      const eye = along(aim, [[Math.sin(turn) * Math.cos(rise), -Math.cos(turn) * Math.cos(rise), Math.sin(rise)], far])
      // The poster grows faster than `near` does, and the square keeps the set behind its edge.
      const [scale, slide, lift] = rest.map((v, i) => mix(v, grown[i], near * near)), film = lens(2 * scale * far / width, 2 * scale * far / height, 3, 40)
      // A shifted lens sets the picture above the name and keeps every upright straight.
      film[8] = slide; film[9] = -lift
      const camera = times(film, look(eye, aim))
      const {W, H} = plates
      gl.bindFramebuffer(gl.FRAMEBUFFER, plates.exposed); gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST)
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.bindVertexArray(paper); use('photo'); bind({...tables, ...lampTextures, fibre: pulp, bounce: still, bounceNear: alive})
      send({camera, ...lamp, near, floorChart: pieces[0].edges, eye, sharp: far + .1}); gl.drawElements(gl.TRIANGLES, counts.all, gl.UNSIGNED_INT, 0)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, plates.exposed); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, plates.developed)
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT])
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(empty)
      use('lens'); bind({plate: plates.plate}); send({reach: plates.reach}); gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
