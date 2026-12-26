// A spreadsheet folded from card, lit like the paper poster on the homepage and drawn with the
// same method: true soft shadows for each picture, and light that bounces from sheet to sheet,
// gathered once. It draws only when it is asked to.

const COLUMNS = 256
const TAU = Math.PI * 2
const mix = (a, b, t) => a + (b - a) * t
const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * x * (x * (x * 6 - 15) + 10) }
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
const linear = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2)

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l) }
const along = (o, ...steps) => steps.reduce((p, [axis, d]) => p.map((v, i) => v + axis[i] * d), o)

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

const CARD = .02
// Columns B to E stand as strips in a flat frame. Row 2 is at the back, row 5 at the front.
export const CELL = [.74, .56]
export const EDGE = {left: .98, right: .1, front: .46, back: .12}
export const SHEET = [EDGE.left + 4 * CELL[0] + EDGE.right, EDGE.front + 4 * CELL[1] + EDGE.back]
const SIDE = SHEET[0] - EDGE.right
const depths = [.06, ...Array(4).fill(CELL[1]), .06]

const editions = {
  day: {ground: '#1f45dc', frame: '#2a52ee', strip: '#2f59f5', edit: '#ff6414', page: '#f8f5f0',
    lamp: [-5.4, 5, 5.6], aim: [2, 1.4, .2], radius: .5, key: [1.42, 1.36, 1.2], zenith: [.25, .25, .38], horizon: [.2, .19, .3], pool: [3.6, 15], spread: .42},
  night: {ground: '#0a5f59', frame: '#0f7f76', strip: '#0f7f76', edit: '#ffb21a', page: '#ffe2c6',
    lamp: [-3.6, 3.6, 4.2], aim: [2, 1.3, .2], radius: .36, key: [2, 1.45, .95], zenith: [.08, .08, .19], horizon: [.12, .07, .17], pool: [2.2, 7.4], spread: .62},
}

function build() {
  const pieces = [], add = piece => { pieces.push({lift: CARD / 2, thick: CARD, phi: 0, s0: 0, s1: 1, stretch: 1, ...piece}); return pieces.length - 1 }
  add({name: 'ground', quads: sheet([-16, -12, 20, 22], [40, 40]), s0: -16, s1: 20, lift: -CARD / 2, ground: true, box: [-3, -3, 7, 6], texels: [300, 270]})
  add({name: 'frame', quads: sheet([0, 0, ...SHEET], [3, 3], [[EDGE.left, EDGE.front, SIDE, EDGE.front + 4 * CELL[1]]]), box: [0, 0, ...SHEET], s1: SHEET[0], paint: 'frame'})
  // Each fold takes 20 places in a profile: 9 along the top, 9 up the front and 2 for the corners.
  const place = i => i / (COLUMNS - 1), end = place(5 * 20 + FOLD - 1)
  for (let c = 0; c < 4; c++) {
    const strip = add({name: 'strip' + c, quads: sheet([0, .005, end, CELL[0] - .005], [place(1), 1]), box: [0, 0, end, CELL[0]], texels: [5 * 20 + FOLD, 14], stretch: 0, paint: 'strip'})
    // A cell of another colour is a second sheet, glued over the front and the top.
    const glue = (name, row, paint) => add({name, quads: sheet([place((5 - row) * 20 + 9.4), .005, place((6 - row) * 20 + FOLD), CELL[0] - .005], [place(1), 1]), like: strip, lift: CARD * 1.5 + .001, stretch: 0, paint})
    if (c === 0) glue('input', 2, 'edit')
    if (c === 3) for (const row of [2, 3, 4, 5]) glue('wrong' + row, row, 'page')
  }
  return pieces
}

// `heights` has a row for each of the rows 2 to 5, with the heights of B to E.
function pose(pieces, {heights, wrong}) {
  const flat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], back = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]]
  for (const p of pieces) {
    if (p.like !== undefined) { const {axes, origin, profile} = pieces[p.like]; Object.assign(p, {axes, origin, profile}); if (p.name.startsWith('wrong')) { p.lift = wrong ? CARD * 1.5 + .001 : 0 }; continue }
    if (!p.name.startsWith('strip')) { Object.assign(p, {axes: flat, origin: [0, 0, p.name === 'frame' ? .002 : 0], profile: p.profile ?? bend(p.s0, p.s1, () => 0)}); continue }
    const c = Number(p.name.slice(5))
    p.axes = back; p.origin = [EDGE.left + (c + 1) * CELL[0], EDGE.front - depths[0], .004]
    p.profile = skyline(depths, [0, ...[3, 2, 1, 0].map(r => heights[r][c]), 0], .014).row
  }
}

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
uniform sampler2D fibre, bounce; uniform float sharp; uniform vec3 eye; uniform vec4 floorChart;
float focus(float d) { return .5 + .5 * sign(d) * min(max(abs(d) - .5, 0.) * .3, 1.); }
void main() {
  vec3 g = normalize(N), u = normalize(U - g * dot(U, g)), v = cross(g, u);
  vec4 f = texture(fibre, sheetAt * .42);
  vec3 n = cut.x > .5 ? g : normalize(g - (u * (f.r - .5) + v * (f.g - .5)) * .65);
  vec3 albedo = paint.rgb * (1. + (f.b - .5) * .28);
  albedo *= 1. + (f.a - .5) * .16; albedo = mix(albedo, vec3(1), cut.x * .24);
  vec3 light = direct(P, g, n, paint.a, gl_FragCoord.xy);
  vec2 b = cut.y > .5 ? clamp(bounceAt, floorChart.xy, floorChart.zw) : bounceAt;
  light += texture(bounce, b).rgb * (1. + dot(n - g, vec3(-.3, -.2, .9)));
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
    else { vec3 g = p.xyz - w * max(p.z, 0.) / max(w.z, .02); found = textureLod(glow, clamp(g.xy, vec2(-2.9, -2.9), vec2(6.9, 5.9)) * groundChart.xy + groundChart.zw, 0.).rgb; }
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

// ---------------------------------------------------------------- the drawing

const MAP = 512, SHADOW = 2048, LAYERS = 8, VIEW = 224

export function folded(canvas) {
  const gl = canvas.getContext('webgl2', {antialias: false, alpha: false})
  if (!gl) return null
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

  const colorsOf = look => ({name, paint}) => { const own = linear(look[paint ?? name]); return [own, own, .04] }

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
  function light(edition) {
    const at = edition.lamp, [dx, dy, dz] = at.map((v, i) => v - edition.aim[i])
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
    const result = texture(gl.RGBA16F, MAP, MAP, {filter: gl.LINEAR}), resultTarget = target([result]), rest = light(edition)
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
        const e = along([0, 0, 0], [side, Math.cos(spin)], [other, Math.sin(spin)]), g = cross(w, e), view = [...e, ...g, ...w], middle = [2, 1.4, .4]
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
  function prepare(look, state) {
    const edition = {...look, paint: pieces.map(colorsOf(look))}, studio = openStudio()
    arrange(edition, {...state, wrong: false})
    const still = bounce(edition, studio)
    studio.close()
    return {edition, still}
  }

  let width = 820, height = 480, plates, camera, room
  return {
    // `space` is where the sheet may stand in the picture: left, top, width, height.
    size(w, h, density, space) {
      width = w; height = h; room = space
      const W = canvas.width = Math.round(w * density), H = canvas.height = Math.round(h * density)
      if (plates) { gl.deleteTexture(plates.plate.texture); plates.buffers.forEach(b => gl.deleteRenderbuffer(b)); gl.deleteFramebuffer(plates.exposed); gl.deleteFramebuffer(plates.developed) }
      const plate = texture(gl.RGBA8, W, H, {filter: gl.LINEAR}), developed = target([plate]), exposed = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, exposed)
      const buffers = [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([format, place]) => {
        const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, W, H)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, place, gl.RENDERBUFFER, b); return b
      })
      plates = {plate, developed, exposed, buffers, W, H, reach: 1.6 * density}
    },
    draw({heights, wrong, night}) {
      const {edition, still} = prepared[night] ??= prepare(editions[night ? 'night' : 'day'], {heights})
      arrange(edition, {heights, wrong})
      const lamp = light(edition)
      const rise = .84, turn = .07, far = 11, aim = [SHEET[0] / 2, SHEET[1] / 2, .22]
      const eye = along(aim, [[Math.sin(turn) * Math.cos(rise), -Math.cos(turn) * Math.cos(rise), Math.sin(rise)], far])
      const [left, top, wide, high] = room, scale = Math.min(wide / 4.35, high / 2.9), film = lens(2 * scale * far / width, 2 * scale * far / height, 3, 40)
      // A shifted lens moves the sheet to its place and keeps every upright straight.
      film[8] = 1 - 2 * (left + wide / 2) / width; film[9] = 2 * (top + high / 2) / height - 1
      camera = times(film, look(eye, aim))
      const {W, H} = plates
      gl.bindFramebuffer(gl.FRAMEBUFFER, plates.exposed); gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST)
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.bindVertexArray(paper); use('photo'); bind({...tables, ...lampTextures, fibre: pulp, bounce: still})
      send({camera, ...lamp, floorChart: pieces[0].edges, eye, sharp: far + .1}); gl.drawElements(gl.TRIANGLES, counts.all, gl.UNSIGNED_INT, 0)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, plates.exposed); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, plates.developed)
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT])
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(empty)
      use('lens'); bind({plate: plates.plate}); send({reach: plates.reach}); gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    // The matrix that lays an element on the paper. `at` is its top left corner, `across` and
    // `down` are the directions of its sides, and `unit` is the size of one CSS pixel.
    lay(at, across, down, unit) {
      const own = [...across.map(v => v * unit), 0, ...down.map(v => v * unit), 0, 0, 0, 0, 0, ...at, 1]
      const m = times([width / 2, 0, 0, 0, 0, -height / 2, 0, 0, 0, 0, 1, 0, width / 2, height / 2, 0, 1], times(camera, own))
      for (const i of [2, 6, 8, 9, 11, 14]) m[i] = 0
      m[10] = 1
      return `matrix3d(${m.map(v => +(v / m[15]).toFixed(8))})`
    },
    // How many pixels one unit of height takes on the screen.
    rise: () => Math.min(room[2] / 4.35, room[3] / 2.9) * Math.cos(.84),
  }
}
