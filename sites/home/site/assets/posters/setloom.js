// ALTUM, a song written by an agent, as a piece of knitting photographed very close in low sun.
// Every coloured stitch is a note: time runs along the row and pitch runs up the cloth.
// The tune is not knitted in. It is one loose thread, stitched into the wool at every note it sings.

export const type = {
  family: 'Chubbo',
  weight: 500,
  size: 1.1,
  spacing: '-0.02em',
  ink: {day: '#fff3dc', night: '#e9f7ea'},
}

const COLS = 76, ROWS = 76, RISE = .74          // One stitch is one unit wide and RISE high.
const TAU = Math.PI * 2
const FIBRES = 76, HAIRS = 7500

/* Small vector helpers */

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const sub = (a, b) => add(a, b, -1)
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const mix = (a, b, k) => a + (b - a) * k
const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k) }
const linear = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2)
const random = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }

/* The song */

async function readSong(url) {
  const packed = await (await fetch(url)).blob(), first = new Uint8Array(await packed.slice(0, 1).arrayBuffer())[0]
  // Some servers unpack the file on the way.
  const buffer = await (first === 0x1f ? new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))) : packed).arrayBuffer()
  const n = new DataView(buffer).getUint32(0, true)
  const start = new Uint16Array(buffer, 4, n), length = new Uint16Array(buffer, 4 + 2 * n, n)
  const part = new Uint8Array(buffer, 4 + 4 * n, n), pitch = new Uint8Array(buffer, 4 + 5 * n, n), loud = new Uint8Array(buffer, 4 + 6 * n, n)
  return Array.from({length: n}, (_, i) => ({at: start[i] / 8, length: length[i] / 8, part: part[i], pitch: pitch[i], loud: loud[i] / 127}))
}

/* The cloth */

// The folds are curves of constant length, so the stitches keep their size on the way up and down a fold.
function drape() {
  const step = .5, nu = COLS / step + 1, nv = Math.ceil(ROWS * RISE / step) + 1
  const points = new Float64Array(nu * nv * 3)
  for (let i = 0; i < nu; i++) {
    const u = i * step - COLS / 2
    let y = 0, z = 0
    const line = []
    for (let j = 0; j < nv; j++) {
      const v = j * step - ROWS * RISE / 2
      const bend = v + u * .38 + 2.4 * Math.sin(u * .12 + .6)
      const steep = .95 + .25 * Math.sin(u * .09 + v * .05 + .8)
      const angle = steep * Math.sin(bend * .28 + 1.5) + .24 * Math.sin(bend * .71 - u * .16 + 2.6)
      line.push([y, z])
      y += Math.sin(angle) * step
      z += Math.cos(angle) * step
    }
    // Each column is centred on its own mean, or the integration would drift along the cloth.
    const middle = line[(nv - 1) / 2 | 0], mean = line.reduce((s, p) => s + p[0], 0) / nv
    line.forEach((p, j) => {
      const at = (j * nu + i) * 3
      points[at] = u; points[at + 1] = p[0] - mean; points[at + 2] = -(p[1] - middle[1])
    })
  }
  const at = (i, j, k) => points[(Math.min(nv - 1, Math.max(0, j)) * nu + Math.min(nu - 1, Math.max(0, i))) * 3 + k]
  const weights = f => [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6]
  return (u, v) => {
    const a = (u + COLS / 2) / step, b = (v + ROWS * RISE / 2) / step, i = Math.floor(a), j = Math.floor(b)
    const wa = weights(a - i), wb = weights(b - j), p = [0, 0, 0]
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) for (let k = 0; k < 3; k++) p[k] += wa[x] * wb[y] * at(i + x - 1, j + y - 1, k)
    return p
  }
}

/* Shaders */

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
const float TAU = 6.2831853;
`

// Everything that moves the cloth lives here, so that the wool, its shadow and the loose thread move as one.
const MOTION = `
uniform mat4 view, sun;
uniform vec4 pointer;            // xy in clip space, z the strength, w the aspect
uniform float time, near;
// How far a place on the cloth is from the bar being played, in stitches.
float beat(vec2 at) { return mod(time * 9. + 18., 64.) - 34. - at.x - at.y * .12; }
float played(vec2 at) { float b = beat(at); return near * exp(-b * b * .35); }
vec3 swell(vec3 p, vec3 n, vec2 at) {
  float breath = sin(at.x * .21 + at.y * .13 - time * 1.1) * .5 + .5, b = beat(at);
  vec4 c = view * vec4(p, 1);
  vec2 d = (c.xy / c.w - pointer.xy) * vec2(pointer.w, 1);
  return p + n * near * (breath * .25 + exp(-b * b * .05) * .75 + exp(-dot(d, d) * 9.) * pointer.z * 1.1);
}
float ply(float angle, float along) { return .95 - .09 * cos(TAU * (angle * 3. + along * 5.)); }
`

const LOOP = `
layout(location=2) in vec4 iP;    // where the stitch is, w its place along the row
layout(location=3) in vec4 iU;    // the slope of the cloth along the row, w its place up the cloth
layout(location=4) in vec4 iV;    // the slope up the cloth, w a random number
layout(location=5) in vec4 iUU;   // the bend of the cloth, w how much sky the stitch sees
layout(location=6) in vec3 iUV;
layout(location=7) in vec3 iVV;
layout(location=8) in vec4 iYarn; // the yarn of each of the three plies, w 1 for a note
const float A = .19, B = .60, C = .15;
vec3 loop(float t) { return vec3(t / TAU + A * sin(2. * t), B * cos(t), -C * cos(2. * t)); }
vec3 slope(float t) { return vec3(1. / TAU + 2. * A * cos(2. * t), -B * sin(t), 2. * C * sin(2. * t)); }
float hash(float n) { return fract(sin(n * 91.345 + iV.w * 47.31) * 43758.5453); }
void frame(float t, out vec3 centre, out mat3 basis, out vec3 up, out float radius) {
  float free = .5 + .5 * cos(t);
  vec3 q = loop(t), s = normalize(slope(t));
  q.x += (hash(1.) - .5) * .09 * free;
  q.y += (hash(2.) - .5) * .10 * free;
  q.z += iYarn.w * .07 * free;
  vec3 P = iP.xyz + q.x * iU.xyz + q.y * iV.xyz + .5 * q.x * q.x * iUU.xyz + q.x * q.y * iUV + .5 * q.y * q.y * iVV;
  vec3 U = normalize(iU.xyz + q.x * iUU.xyz + q.y * iUV);
  vec3 V = iV.xyz + q.x * iUV + q.y * iVV;
  vec3 N = normalize(cross(U, V));
  V = cross(N, U);
  // A note opens its loop as the music passes.
  centre = swell(P + N * (q.z + played(vec2(iP.w, iU.w)) * iYarn.w * .5 * free), N, vec2(iP.w + q.x, iU.w + q.y));
  vec3 T = normalize(U * s.x + V * s.y + N * s.z);
  vec3 side = normalize(cross(T, N));
  basis = mat3(side, cross(side, T), T);
  up = N;
  radius = (.236 + .02 * cos(2. * t + 3.14) + (hash(3.) - .5) * .024) * (1. + iYarn.w * .05);
}
`

const KNIT = HEAD + MOTION + `
uniform float puff;
layout(location=0) in vec3 corner;    // place in the loop, angle in turns, distance along the yarn
` + LOOP + `
out vec3 wP, wN, wT, wUp;
out vec4 wSun;
out vec3 wYarn;    // angle in turns, distance along the yarn, a random number
flat out vec3 wPly;
out vec3 wShade;   // how much sky it sees, height in the loop, how much it is being played
void main() {
  vec3 c, up; mat3 m; float r;
  frame(corner.x, c, m, up, r);
  float a = corner.y * TAU;
  vec3 n = m[0] * sin(a) + m[1] * cos(a);
  r *= ply(corner.y, corner.z) * (1. + puff);
  wP = c + n * r; wN = n; wT = m[2]; wUp = up;
  wSun = sun * vec4(wP + n * .02, 1);
  wYarn = vec3(corner.y, corner.z, iV.w);
  wPly = iYarn.xyz;
  wShade = vec3(iUU.w, -C * cos(2. * corner.x) + r * dot(n, up), played(vec2(iP.w, iU.w)) * iYarn.w);
  gl_Position = view * vec4(wP, 1);
}`

const KNIT_SHADOW = HEAD + MOTION + `
layout(location=0) in vec3 corner;
` + LOOP + `
void main() {
  vec3 c, up; mat3 m; float r;
  frame(corner.x, c, m, up, r);
  float a = corner.y * TAU;
  gl_Position = sun * vec4(c + (m[0] * sin(a) + m[1] * cos(a)) * r * .96, 1);
}`

const THREAD_INPUT = `
layout(location=0) in vec3 centre;
layout(location=1) in vec3 along;
layout(location=2) in vec3 outward;
layout(location=3) in vec4 place;    // angle in turns, distance, and where on the cloth
layout(location=4) in vec4 cloth;    // the normal of the cloth, w how far it has come undone
vec3 ride() { return cloth.xyz * (played(place.zw) * .55 + near * .16); }    // Keeps it clear of the loops that open beneath it.
`

const THREAD = HEAD + MOTION + THREAD_INPUT + `
uniform float puff, gauge;
out vec3 wP, wN, wT, wUp;
out vec4 wSun;
out vec3 wYarn;
flat out vec3 wPly;
out vec3 wShade;
void main() {
  wN = outward; wT = along; wUp = cloth.xyz;
  wP = swell(centre + outward * gauge * (1. - .7 * cloth.w) * ply(place.x, place.y) * (1. + puff), cloth.xyz, place.zw) + ride();
  wSun = sun * vec4(wP + outward * .02, 1);
  wYarn = vec3(place.xy, .5);
  wPly = vec3(4);
  wShade = vec3(2.8, .2 + .16 * dot(outward, cloth.xyz), 0);
  gl_Position = view * vec4(wP, 1);
}`

const THREAD_SHADOW = HEAD + MOTION + THREAD_INPUT + `
uniform float gauge;
void main() { gl_Position = sun * vec4(swell(centre + outward * gauge * (.96 - .7 * cloth.w), cloth.xyz, place.zw) + ride(), 1); }`

const LIGHT = `
uniform vec3 yarn[5], sunlight, sky, bounce, toSun, eye;
uniform mediump sampler2DShadow shadow;
uniform float focus, aperture;
// Something outside the picture keeps the sun off the near left corner, where the name is.
float window(vec3 p) { return smoothstep(-1., 1.8, 2.9 + p.x * .3 - p.z); }
float lit(vec3 s) {
  vec2 e = vec2(1. / 2048.);
  float z = s.z - .0016, sum = 0.;
  sum += texture(shadow, vec3(s.xy + e * vec2(-.7, -.3), z));
  sum += texture(shadow, vec3(s.xy + e * vec2(.4, -.8), z));
  sum += texture(shadow, vec3(s.xy + e * vec2(.8, .5), z));
  sum += texture(shadow, vec3(s.xy + e * vec2(-.3, .7), z));
  return sum * .25;
}
// Bright values are folded below one before the samples are averaged, and unfolded by the lens.
vec3 fold(vec3 c) { return c / (1. + max(c.r, max(c.g, c.b))); }
`

const WOOL = HEAD + LIGHT + `
uniform sampler2D grain;
in vec3 wP, wN, wT, wUp;
in vec4 wSun;
in vec3 wYarn;
flat in vec3 wPly;
in vec3 wShade;
out vec4 colour;
void main() {
  vec3 N = normalize(wN), T = normalize(wT), V = normalize(eye - wP), side = cross(N, T);
  // Three plies wound around each other. Their direction leans away from the yarn by the twist.
  float turn = wYarn.x * 3. + wYarn.y * 5.;
  float k = floor(turn), p = (turn - k) * 2. - 1.;
  float which = mod(k, 3.);
  vec3 F = normalize(T - side * .85);
  vec3 across = normalize(cross(N, F));
  float groove = smoothstep(.45, 1., abs(p));
  vec2 strand = vec2(p * .075 + which * .37 + wYarn.z, wYarn.y * .5 + p * .03 + wYarn.z * 3.);
  vec4 g = texture(grain, strand), g2 = texture(grain, strand * vec2(2.1, 1.7) + .37);
  vec3 n = normalize(N + across * (p * 1.2 - (g.y - .5) * 1.5 - (g2.y - .5) * 1.2) + F * (g.a - .5) * .6);

  float index = which < .5 ? wPly.x : which < 1.5 ? wPly.y : wPly.z;
  vec3 base = yarn[int(index + .5)];
  base *= (.62 + .5 * g.r + .26 * g2.r) * (.86 + .28 * g.b);

  float deep = smoothstep(-.32, .30, wShade.y);
  float shelter = mix(.05, 1., deep) * (1. - .65 * groove) * wShade.x;
  float s = lit(wSun.xyz) * window(wP);
  float nl = dot(n, toSun);
  float wrap = max(0., (nl + .28) / 1.28);
  float nv = max(0., dot(N, V));
  vec3 H = normalize(toSun + V);
  float th = dot(F, H);
  float shine = pow(max(0., 1. - th * th), 24.) * max(0., nl + .2);
  float rim = pow(1. - nv, 3.);

  // Light that enters wool comes out more saturated, which keeps the shadows warm.
  vec3 rich = base * mix(vec3(1), base / (dot(base, vec3(.33)) + .05), .35);
  vec3 c = base * sunlight * s * wrap * (1. - .72 * groove);
  c += rich * sky * shelter * (.55 + .45 * dot(n, wUp));
  c += rich * bounce * shelter * (.6 + .4 * dot(n, -toSun));
  c += sunlight * s * (shine * .07 * mix(vec3(1), base, .5) + rim * base * .35);
  c *= (1. + wShade.z * .9) * (1. - .3 * groove * groove);
  colour = vec4(fold(c), clamp((distance(wP, eye) - focus) * aperture, -1., 1.) * .5 + .5);
}`

// The soft edge of the yarn: a wider tube that shows only where one looks along it, broken up by stray wool.
const DOWN = HEAD + LIGHT + `
uniform sampler2D grain;
in vec3 wP, wN;
in vec4 wSun;
in vec3 wYarn;
flat in vec3 wPly;
in vec3 wShade;
out vec4 colour;
void main() {
  vec3 N = normalize(wN), V = normalize(eye - wP);
  float nv = abs(dot(N, V)), s = lit(wSun.xyz) * window(wP);
  vec2 q = vec2(wYarn.x * .9 + wYarn.y * .7, wYarn.y * 1.1 - wYarn.x * .8);
  float hair = texture(grain, q + wYarn.z).r * .55 + texture(grain, q.yx * vec2(1.3, .9) + wYarn.z * 2.).r * .55;
  float edge = smoothstep(.95, .25, nv) * smoothstep(.0, .22, nv);
  vec3 base = yarn[int(wPly.x + .5)];
  float through = pow(max(0., dot(-V, toSun)) + .35, 1.5);
  vec3 c = base * (sunlight * s * (.35 + .5 * max(0., dot(N, toSun)) + through) + (sky + bounce) * wShade.x * smoothstep(-.3, .3, wShade.y));
  colour = vec4(fold(c), edge * smoothstep(.42, .85, hair) * .75);
}`

const FUZZ = HEAD + MOTION + `
uniform vec3 eye;
uniform float pixel;
layout(location=0) in vec3 corner;   // number of the fibre, place along it, side
` + LOOP + `
out vec4 fSun;
out vec3 fP, fDir;
out vec2 fFade;
flat out float fYarn;
void main() {
  float id = corner.x;
  float t = (hash(id * 3.1) - .5) * 5.4, a = (hash(id * 5.7) - .5) * 4.6;
  vec3 c, up; mat3 m; float r;
  frame(t, c, m, up, r);
  vec3 n = m[0] * sin(a) + m[1] * cos(a), s = m[0] * cos(a) - m[1] * sin(a);
  float h = hash(id * 7.9), size = .09 + .17 * h + .55 * pow(h, 16.);
  float q = corner.y;
  vec3 lean = m[2] * (hash(id * 2.3) - .5) * 2.4 + s * (hash(id * 9.1) - .5) * 2.2;
  vec3 curl = vec3(hash(id * 4.3), hash(id * 6.1), hash(id * 8.3)) - .5;
  vec3 dir = normalize(n + lean * .8);
  vec3 p = c + n * r * 1.01 + dir * size * q + (curl * 1.5 - n * .2) * size * q * q;
  vec3 d = normalize(dir + 2. * (curl * 1.5 - n * .2) * q);
  vec3 toEye = eye - p;
  float far = length(toEye);
  vec3 across = normalize(cross(d, toEye));
  float thick = .0065 * (1. - q * .7), least = far * pixel * .5;
  p += across * corner.z * max(thick, least);
  fFade = vec2(min(1., thick / least) * (1. - q * q * .7), iUU.w);
  fP = p; fDir = d;
  fSun = sun * vec4(p + n * .03, 1);
  float w = floor(hash(id * 1.7) * 3.);
  fYarn = w < .5 ? iYarn.x : w < 1.5 ? iYarn.y : iYarn.z;
  gl_Position = view * vec4(p, 1);
}`

const THREAD_FUZZ = HEAD + MOTION + THREAD_INPUT.replace(/location=(\d)/g, (_, i) => `location=${+i + 1}`) + `
uniform vec3 eye;
uniform float pixel, gauge;
layout(location=0) in vec3 corner;
out vec4 fSun;
out vec3 fP, fDir;
out vec2 fFade;
flat out float fYarn;
float hash(float n) { return fract(sin(n + float(gl_InstanceID) * 12.9898) * 43758.5453); }
void main() {
  float q = corner.y, h = hash(1.), end = cloth.w;
  float size = (.09 + .2 * h + .6 * pow(h, 14.)) * (1. + end * 1.6);
  vec3 s = cross(along, outward), curl = vec3(hash(2.), hash(3.), hash(4.)) - .5;
  vec3 dir = normalize(outward * (.75 - end * .5) + along * ((hash(5.) - .5) * 2.4 + end * 2.) + s * (hash(6.) - .5) * 2.2);
  vec3 p = swell(centre, cloth.xyz, place.zw) + ride() + outward * gauge * (.95 - .7 * end) + dir * size * q + (curl * 1.5 - outward * .3) * size * q * q;
  vec3 toEye = eye - p;
  float far = length(toEye), thick = .0065 * (1. - q * .7), least = far * pixel * .5;
  fDir = normalize(dir + 2. * (curl * 1.5 - outward * .3) * q);
  p += normalize(cross(fDir, toEye)) * corner.z * max(thick, least);
  fFade = vec2(min(1., thick / least) * (1. - q * q * .7), 1);
  fP = p; fYarn = 4.;
  fSun = sun * vec4(p + outward * .03, 1);
  gl_Position = view * vec4(p, 1);
}`

const FIBRE = HEAD + LIGHT + `
in vec4 fSun;
in vec3 fP, fDir;
in vec2 fFade;
flat in float fYarn;
out vec4 colour;
void main() {
  vec3 V = normalize(eye - fP), base = yarn[int(fYarn + .5)];
  float s = lit(fSun.xyz) * window(fP), along = dot(normalize(fDir), toSun);
  float through = pow(max(0., dot(-V, toSun)), 2.);
  vec3 c = mix(base, vec3(dot(base, vec3(.4))), .1) * (sunlight * s * sqrt(max(0., 1. - along * along)) * (1. + 1.7 * through) + (sky + bounce) * fFade.y * .8);
  colour = vec4(fold(c), fFade.x * .6);
}`

const SCREEN = HEAD + `
out vec2 at;
void main() { at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(at * 2. - 1., 0, 1); }`

const LENS = HEAD + `
in vec2 at;
uniform sampler2D picture;
uniform vec2 size;
uniform float blur;
uniform vec3 tint;
out vec4 colour;
vec3 unfold(vec3 c) { return c / max(.02, 1. - max(c.r, max(c.g, c.b))); }
vec3 film(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main() {
  vec4 here = texture(picture, at);
  float r = abs(here.a * 2. - 1.) * blur, n = 1.;
  vec3 sum = unfold(here.rgb);
  if (r > .8) {
    float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.283;
    for (int i = 1; i < 26; i++) {
      float q = sqrt(float(i) / 26.), a = float(i) * 2.399963 + turn;
      vec4 c = textureLod(picture, at + vec2(cos(a), sin(a)) * q * r / size, log2(max(1., r * .42)));
      float w = smoothstep(q * r - 1.5, q * r + .5, abs(c.a * 2. - 1.) * blur) + .02;
      sum += unfold(c.rgb) * w; n += w;
    }
  }
  vec3 c = sum / n;
  vec3 glow = vec3(0);
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.399963;
    glow += textureLod(picture, at + vec2(cos(a), sin(a) * size.x / size.y) * sqrt(float(i) + .5) * .02, 4.).rgb / 12.;
  }
  c += unfold(glow) * tint;
  vec2 v = at - .5;
  c *= 1. - dot(v, v) * .55;
  // The film curve runs on the brightest channel, which keeps marigold from turning lemon in the sun.
  float most = max(c.r, max(c.g, c.b)) + 1e-4;
  c = mix(c * film(vec3(most)).r / most, film(c), .36);
  c = pow(c, vec3(1. / 2.2));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(41.7, 289.1))) * 9758.54) - .5) * .022;
  colour = vec4(c, 1);
}`

const NOTHING = HEAD + 'void main() {}'

/* The poster */

export async function poster({canvas, base, seed}) {
  const gl = canvas.getContext('webgl2', {antialias: false, alpha: false, powerPreference: 'high-performance'})
  gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')

  const build = (vertex, fragment) => {
    const program = gl.createProgram()
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(kind)
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) + gl.getAttachedShaders(program).map(s => gl.getShaderInfoLog(s)).join('\n'))
    const at = {}
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i--;) { const {name} = gl.getActiveUniform(program, i); at[name.replace('[0]', '')] = gl.getUniformLocation(program, name) }
    return {program, at}
  }
  const programs = {
    knit: build(KNIT, WOOL), knitShadow: build(KNIT_SHADOW, NOTHING), thread: build(THREAD, WOOL), threadShadow: build(THREAD_SHADOW, NOTHING),
    down: build(KNIT, DOWN), threadDown: build(THREAD, DOWN), fuzz: build(FUZZ, FIBRE), hair: build(THREAD_FUZZ, FIBRE), lens: build(SCREEN, LENS),
  }

  const notes = await readSong(new URL('setloom.notes.gz', base))
  const dice = random(7), cloth = drape()

  /* The pattern. The yarns are 0 marigold, 1 bone, 2 petrol, 3 burnt orange, and 4 for the thread. */

  const plies = new Uint8Array(COLS * ROWS * 4)
  const FROM = 108 * 16 + 46 - 64          // Puts bar 112, where the tune climbs to its highest note, in the middle.
  const degree = {7: 0, 8: 0, 9: 1, 10: 2, 11: 2, 0: 3, 1: 3, 2: 4, 3: 5, 4: 5, 5: 6, 6: 6}
  const row = pitch => 7 * Math.floor((pitch - 19) / 12) + degree[pitch % 12]
  const knit = (c, r, yarn, note = 1) => {
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return
    // Two notes on one stitch share its plies.
    const at = (r * COLS + c) * 4, under = plies[at + 3] ? plies[at] : yarn
    plies.set([yarn, yarn, under, note], at)
  }
  // Four bars make a band of 22 rows, like the bands of a Fair Isle jumper: the drums on petrol, the rest on marigold.
  const BAND = 22, DRUMS = 10
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) knit(c, r, r % BAND < DRUMS ? 2 : 0, 0)
  const play = (parts, at, yarn, longest = 2) => {
    for (const note of notes) for (let band = 0; parts.includes(note.part) && band * BAND < ROWS; band++) {
      const from = Math.round(note.at) - FROM - band * 64, length = Math.min(longest, Math.max(1, Math.round(note.length)))
      for (let k = 0; k < length; k++) knit(from + k, band * BAND + at(note.pitch), yarn)
    }
  }
  play([14, 16, 28, 31], pitch => 10 + (row(pitch) + 3) % 11, 3, 24)
  play([15, 20], pitch => 10 + (row(pitch) - 14) % 5, 2)
  play([26], pitch => Math.min(21, 14 + (row(pitch) - 33) * .8 | 0), 1)
  play([0, 1], () => 2, 0)
  play([4, 9], () => 5, 1)
  play([3, 8], () => 7, 3)

  /* The loose thread. It dives into the cloth at every note and floats to the next one. */

  const tune = notes.filter(n => n.part === 18 && n.at >= FROM + 64 && n.at < FROM + 64 + 40).map(n => [n.at - FROM - 64 - COLS / 2 + .5, (row(n.pitch) - row(72)) * 1.15 + .4])
  const path = []
  tune.forEach(([u, v], i) => {
    if (i === tune.length - 1) return
    const [u2, v2] = tune[i + 1], gap = Math.hypot(u2 - u, v2 - v), bow = (dice() - .5) * .16 * gap, n = Math.ceil(gap * 8)
    for (let k = 0; k < n; k++) {
      const t = k / n, rise = 1 - (2 * t - 1) ** 8, sway = Math.sin(t * Math.PI) * bow
      path.push([mix(u, u2, t) - (v2 - v) / gap * sway, mix(v, v2, t) + (u2 - u) / gap * sway, -.6 + rise * (1 + gap * .03) + Math.sin(t * Math.PI) * gap * .06])
    }
  })
  // It climbs to the highest note of the phrase and lets go. The song is not finished, so neither is the thread.
  const tail = [[...tune[tune.length - 1], -.6], ...[[2.6, 4.3], [4.4, 4.2], [5.7, 2.7], [5.6, .4], [4.1, -1.7], [1.9, -2.1], [.3, -.6], [.7, 1.3], [2.5, 1.4], [4.6, -.6], [5.9, -3], [5.5, -5.2], [5.2, -6.9], [6.1, -8.1], [7.8, -7.9]].map((p, i) => [...p, i === 9 ? 1.6 : .76])]
  let loose = []
  for (let i = 0; i < tail.length - 1; i++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map(k => tail[Math.min(tail.length - 1, Math.max(0, i + k))]), n = Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) * 8)
    for (let k = 0; k < n; k++) { const t = k / n; loose.push([0, 1, 2].map(x => b[x] + .5 * t * (c[x] - a[x] + t * (2 * a[x] - 5 * b[x] + 4 * c[x] - d[x] + t * (3 * (b[x] - c[x]) + d[x] - a[x]))))) }
  }
  for (let k = 0; k < 30; k++) loose = loose.map((p, i) => i < 8 || i === loose.length - 1 ? p : p.map((x, j) => (loose[i - 1][j] + 2 * x + loose[i + 1][j]) / 4))
  path.push(...loose)

  /* The stitches, each with the bend of the cloth beneath it */

  const E = .5, stitches = new Float32Array(COLS * ROWS * 22)
  for (let r = 0, k = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const u = c - COLS / 2 + .5, v = (r + .5) * RISE - ROWS * RISE / 2
    const p = cloth(u, v), l = cloth(u - E, v), q = cloth(u + E, v), d = cloth(u, v - E), t = cloth(u, v + E)
    const pu = sub(q, l), pv = sub(t, d), uu = add(add(q, l), p, -2).map(x => x / E / E), vv = add(add(t, d), p, -2).map(x => x / E / E)
    const uv = sub(add(cloth(u + E, v + E), cloth(u - E, v - E)), add(cloth(u + E, v - E), cloth(u - E, v + E))).map(x => x / 4 / E / E)
    let around = 0
    for (let a = 0; a < 12; a++) for (const reach of [2, 4, 7]) around += Math.max(0, cloth(u + Math.cos(a * TAU / 12) * reach, v + Math.sin(a * TAU / 12) * reach)[1] - p[1]) / reach / 36
    // The thread keeps some of the sky off the wool beneath it.
    let gap = 9
    for (const [a, b, h] of path) if (h > 0) gap = Math.min(gap, Math.hypot(a - u, b - v))
    const open = (1 - .55 * Math.exp(-gap * gap)) / (1 + 5 * around)
    stitches.set([...p, u, ...pu, v, ...pv, dice(), ...uu, open, ...uv, ...vv], k); k += 22
  }

  const buffer = (data, kind = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, gl.STATIC_DRAW); return b }
  // Only the stitches in the picture are drawn, and only those that the sun sees throw a shadow.
  const group = () => ({stitches: buffer(new Float32Array(1)), plies: buffer(new Uint8Array(1)), count: 0}), seen = group(), shading = group()
  const gather = (group, wanted) => {
    const picked = [], coloured = []
    for (let i = 0; i < COLS * ROWS; i++) if (wanted(stitches.subarray(i * 22, i * 22 + 11))) { picked.push(...stitches.subarray(i * 22, i * 22 + 22)); coloured.push(...plies.subarray(i * 4, i * 4 + 4)) }
    group.count = coloured.length / 4
    gl.bindBuffer(gl.ARRAY_BUFFER, group.stitches); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(picked), gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, group.plies); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(coloured), gl.STATIC_DRAW)
  }
  const attribute = (place, size, stride, offset, divisor = 0, kind = gl.FLOAT) => { gl.enableVertexAttribArray(place); gl.vertexAttribPointer(place, size, kind, false, stride, offset); gl.vertexAttribDivisor(place, divisor) }

  const loop = t => [t / TAU + .19 * Math.sin(2 * t), .6 * Math.cos(t), -.15 * Math.cos(2 * t)]
  function tube(segments, sides) {
    const corners = [], index = [], reach = [0]
    for (let i = 1; i <= 400; i++) reach.push(reach[i - 1] + Math.hypot(...sub(loop(-Math.PI + TAU * i / 400), loop(-Math.PI + TAU * (i - 1) / 400))))
    for (let i = 0; i <= segments; i++) for (let j = 0; j <= sides; j++) corners.push(-Math.PI + TAU * i / segments, j / sides, reach[Math.round(400 * i / segments)] / reach[400])
    for (let i = 0; i < segments; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; index.push(a, a + 1, b, b, a + 1, b + 1) }
    return {corners: new Float32Array(corners), index: new Uint16Array(index)}
  }
  function fibres(count) {
    const corners = [], index = []
    for (let f = 0; f < count; f++) {
      const a = corners.length / 3
      for (const q of [0, .33, .67, 1]) corners.push(f + 1, q, -1, f + 1, q, 1)
      for (let i = 0; i < 3; i++) index.push(a + i * 2, a + i * 2 + 1, a + i * 2 + 2, a + i * 2 + 2, a + i * 2 + 1, a + i * 2 + 3)
    }
    return {corners: new Float32Array(corners), index: new Uint16Array(index)}
  }
  const perStitch = ({corners, index}, group) => {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao)
    buffer(corners); attribute(0, 3, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, group.stitches)
    for (const [place, size, offset] of [[2, 4, 0], [3, 4, 4], [4, 4, 8], [5, 4, 12], [6, 3, 16], [7, 3, 19]]) attribute(place, size, 88, offset * 4, 1)
    gl.bindBuffer(gl.ARRAY_BUFFER, group.plies); attribute(8, 4, 4, 0, 1, gl.UNSIGNED_BYTE)
    buffer(index, gl.ELEMENT_ARRAY_BUFFER)
    gl.bindVertexArray(null)
    return {vao, count: index.length, group}
  }
  const thread = threadMesh(path)

  function threadMesh(path) {
    const E = .1, line = path.map(([u, v, h]) => {
      const p = cloth(u, v), n = unit(cross(sub(cloth(u + E, v), cloth(u - E, v)), sub(cloth(u, v + E), cloth(u, v - E))))
      return {p: add(p, n, h), n, u, v, pinch: mix(.55, 1, smooth(-.5, .5, h))}
    })
    const corners = [], index = [], ring = 14
    let travelled = 0, side = [0, 0, 1]
    line.forEach((at, i) => {
      const before = line[Math.max(0, i - 1)], after = line[Math.min(line.length - 1, i + 1)], along = unit(sub(after.p, before.p))
      travelled += Math.hypot(...sub(at.p, before.p))
      side = unit(add(side, along, -dot(side, along)))
      const other = cross(along, side), left = line.length - 1 - i, undone = smooth(10, 0, left)
      for (let j = 0; j <= ring; j++) {
        const a = j / ring * TAU, out = add(side.map(x => x * Math.cos(a)), other, Math.sin(a))
        corners.push(...at.p, ...along, ...out.map(x => x * at.pinch), j / ring, travelled * .34, at.u, at.v, ...at.n, undone)
      }
      if (i) for (let j = 0; j < ring; j++) { const b = i * (ring + 1) + j, a = b - ring - 1; index.push(a, b, a + 1, a + 1, b, b + 1) }
    })
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao)
    const layout = [[3, 0], [3, 3], [3, 6], [4, 9], [4, 13]]
    buffer(new Float32Array(corners)); layout.forEach(([size, offset], i) => attribute(i, size, 68, offset * 4))
    buffer(new Uint16Array(index), gl.ELEMENT_ARRAY_BUFFER)
    const hairs = new Float32Array(HAIRS * 17), one = fibres(1), hair = gl.createVertexArray()
    for (let i = 0; i < HAIRS; i++) { const at = (dice() * corners.length / 17 | 0) * 17; hairs.set(corners.slice(at, at + 17), i * 17) }
    gl.bindVertexArray(hair)
    buffer(one.corners); attribute(0, 3, 0, 0)
    buffer(hairs); layout.forEach(([size, offset], i) => attribute(i + 1, size, 68, offset * 4, 1))
    buffer(one.index, gl.ELEMENT_ARRAY_BUFFER)
    gl.bindVertexArray(null)
    return {vao, hair, count: index.length, strands: one.index.length}
  }

  const meshes = {yarn: perStitch(tube(22, 12), seen), rough: perStitch(tube(14, 6), shading), fuzz: perStitch(fibres(FIBRES), seen)}

  /* Streaks of wool: long along the fibre and fine across it */

  const grain = gl.createTexture()
  {
    const n = 256, field = (fine, long) => {
      const w = n / fine, h = n / long, points = Float32Array.from({length: w * h}, dice), ease = x => x * x * (3 - 2 * x)
      return (x, y) => {
        const i = Math.floor(x / fine), j = Math.floor(y / long), a = ease(x / fine - i), b = ease(y / long - j), at = (i, j) => points[(j % h) * w + i % w]
        return mix(mix(at(i, j), at(i + 1, j), a), mix(at(i, j + 1), at(i + 1, j + 1), a), b)
      }
    }
    const a = field(4, 64), b = field(8, 64), c = field(2, 32), d = field(32, 32), e = field(4, 32), pixels = new Uint8ClampedArray(n * n * 4)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const tone = x => a(x, y) * .35 + b(x, y) * .25 + c(x, y) * .4, here = tone(x)
      pixels.set([(here - .5) * 380 + 128, (tone((x + 1) % n) - tone((x + n - 1) % n)) * 330 + 128, d(x, y) * 255, e(x, y) * 255], (y * n + x) * 4)
    }
    gl.bindTexture(gl.TEXTURE_2D, grain)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer))
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  }

  const shadow = gl.createTexture(), shadowFrame = gl.createFramebuffer()
  gl.bindTexture(gl.TEXTURE_2D, shadow)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 2048, 2048)
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFrame)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0)

  const scene = gl.createFramebuffer(), flat = gl.createFramebuffer()
  let picture, buffers = [], width = 1, height = 1, tall = 480

  const EDITIONS = {
    day: {
      yarn: [['#ef9f14', '#ea8d1c'], ['#f1e4c8', '#f3e0cc'], ['#0d4f5b', '#0b4761'], ['#c9640f', '#bf5522'], ['#d3195f', '#d51c68']],
      sunlight: [4.7, 3.5, 2.2], sky: [.24, .25, .34], bounce: [.27, .12, .05], tint: [.10, .066, .032],
    },
    night: {
      yarn: [['#b8582a', '#b04a30'], ['#f0cfae', '#ecc8b6'], ['#4a1838', '#451840'], ['#8a2f2c', '#852c34'], ['#7cc4a6', '#8ac69c']],
      sunlight: [3, 3, 3.2], sky: [.23, .21, .40], bounce: [.20, .08, .13], tint: [.06, .05, .08],
    },
  }

  const toSun = unit([-.84, .42, -.40]), aim = [1.5, 0, .5]

  // One CSS pixel always covers the same piece of wool, so a small poster shows less cloth and not smaller stitches.
  const camera = (near, x, y) => {
    const aspect = width / height, length = 640 / (tall / 2), distance = 19 - near
    const turn = x * near * .05, tilt = .86 + y * near * .03
    const eye = add(aim, [Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)], distance)
    const f = unit(sub(aim, eye)), s = unit(cross(f, [0, 1, 0])), up = cross(s, f), a = 2, b = 80
    const lens = [length / aspect, length, (a + b) / (a - b), 2 * a * b / (a - b)]
    return {eye, distance, view: new Float32Array([
      s[0] * lens[0], up[0] * lens[1], -f[0] * lens[2], f[0], s[1] * lens[0], up[1] * lens[1], -f[1] * lens[2], f[1], s[2] * lens[0], up[2] * lens[1], -f[2] * lens[2], f[2],
      -dot(s, eye) * lens[0], -dot(up, eye) * lens[1], dot(f, eye) * lens[2] + lens[3], -dot(f, eye)])}
  }

  // The sun sees the cloth almost from the side, so its map can be much shorter than it is wide.
  const across = unit(cross([0, 1, 0], toSun)), over = cross(toSun, across), WIDE = 25, HIGH = 16, DEEP = 40

  return {
    size(w, h, density) {
      width = canvas.width = Math.round(w * density); height = canvas.height = Math.round(h * density); tall = h
      buffers.forEach(b => gl.deleteRenderbuffer(b)); if (picture) gl.deleteTexture(picture)
      buffers = [gl.RGBA16F, gl.DEPTH_COMPONENT24].map((format, i) => {
        const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, width, height)
        gl.bindFramebuffer(gl.FRAMEBUFFER, scene)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, i ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, b)
        return b
      })
      picture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, picture)
      gl.texStorage2D(gl.TEXTURE_2D, 8, gl.RGBA16F, width, height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.bindFramebuffer(gl.FRAMEBUFFER, flat)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0)

      const {eye, view} = camera(0, 0, 0), reach = (p, edge) => {
        const [a, b, c] = [0, 1, 3].map(i => view[i] * p[0] + view[i + 4] * p[1] + view[i + 8] * p[2] + view[i + 12])
        return Math.abs(a) < c * edge && Math.abs(b) < c * edge
      }
      gather(seen, p => {
        const n = unit(cross([...p.slice(4, 7)], [...p.slice(8, 11)])), toEye = unit(sub(eye, p))
        return reach(p, 1.2) && dot(n, toEye) > -.35
      })
      gather(shading, p => reach(p, 1.9) && Math.abs(dot(across, p)) < WIDE && Math.abs(dot(over, p)) < HIGH)
    },

    draw({time, near, x, y, night}) {
      const edition = EDITIONS[night ? 'night' : 'day']
      const {eye, view, distance} = camera(near, x, y)
      // A half scale turns the clip space of the sun into the coordinates of its map.
      const sun = scale => new Float32Array([...[0, 1, 2].flatMap(i => [across[i] / WIDE * scale, over[i] / HIGH * scale, -toSun[i] / DEEP * scale, 0]), 1 - scale, 1 - scale, 1 - scale, 1])
      const use = ({program, at}, scale, puff = 0) => {
        gl.useProgram(program)
        gl.uniformMatrix4fv(at.view, false, view); gl.uniformMatrix4fv(at.sun, false, sun(scale))
        gl.uniform4f(at.pointer, x, -y, near, width / height); gl.uniform1f(at.time, time); gl.uniform1f(at.near, near)
        if (at.yarn) gl.uniform3fv(at.yarn, edition.yarn.flatMap(([a, b]) => { b = linear(b); return linear(a).map((x, i) => mix(x, b[i], seed)) }))
        for (const name of ['sunlight', 'sky', 'bounce']) if (at[name]) gl.uniform3fv(at[name], edition[name])
        if (at.toSun) gl.uniform3fv(at.toSun, toSun)
        if (at.eye) gl.uniform3fv(at.eye, eye)
        if (at.puff) gl.uniform1f(at.puff, puff)
        if (at.gauge) gl.uniform1f(at.gauge, .29)
        if (at.pixel) gl.uniform1f(at.pixel, tall / 640 / height)
        if (at.shadow) gl.uniform1i(at.shadow, 0)
        if (at.grain) gl.uniform1i(at.grain, 1)
        if (at.focus) { gl.uniform1f(at.focus, distance - .5); gl.uniform1f(at.aperture, .085) }
      }
      const lay = () => { gl.bindVertexArray(thread.vao); gl.drawElements(gl.TRIANGLES, thread.count, gl.UNSIGNED_SHORT, 0) }
      const stitch = ({vao, count, group}) => { gl.bindVertexArray(vao); gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0, group.count) }

      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFrame)
      gl.viewport(0, 0, 2048, 2048)
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      use(programs.knitShadow, 1); stitch(meshes.rough)
      use(programs.threadShadow, 1); lay()

      gl.bindFramebuffer(gl.FRAMEBUFFER, scene)
      gl.viewport(0, 0, width, height)
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, grain)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shadow)
      use(programs.knit, .5); stitch(meshes.yarn)
      use(programs.thread, .5); lay()

      gl.enable(gl.BLEND); gl.depthMask(false)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      use(programs.down, .5, .2); stitch(meshes.yarn)
      use(programs.threadDown, .5, .2); lay()
      gl.disable(gl.CULL_FACE)
      use(programs.fuzz, .5); stitch(meshes.fuzz)
      use(programs.hair, .5); gl.bindVertexArray(thread.hair); gl.drawElementsInstanced(gl.TRIANGLES, thread.strands, gl.UNSIGNED_SHORT, 0, HAIRS)
      gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST)

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat)
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.bindTexture(gl.TEXTURE_2D, picture); gl.generateMipmap(gl.TEXTURE_2D)
      gl.useProgram(programs.lens.program); gl.bindVertexArray(null)
      gl.uniform1i(programs.lens.at.picture, 0); gl.uniform2f(programs.lens.at.size, width, height)
      gl.uniform1f(programs.lens.at.blur, 12.8 * height / tall); gl.uniform3fv(programs.lens.at.tint, edition.tint)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
