// Seventeen ways to draw one object. A model is drawn once as slopes and depth, and a
// medium turns that into a picture: an engraving, a mosaic, a screen of lamps. All of the
// posters share one WebGL context and hand their finished picture to an ordinary canvas.

const FILES = new URL('./objects/', import.meta.url)

const SHAPE = `#version 300 es
layout(location=0) in vec3 place; layout(location=1) in vec3 slope; layout(location=2) in float part;
uniform mat3 turn; uniform vec4 frame; out vec3 n; out float id;
void main() {
  vec3 v = turn * place;
  n = turn * slope; id = part;
  gl_Position = vec4(v.xy * frame.zw + frame.xy, -v.z * .5, 1.);
}`
const SLOPES = `#version 300 es
precision highp float; in vec3 n; in float id; out vec4 result;
void main() { vec3 m = normalize(gl_FrontFacing ? n : -n); result = vec4(m.xy * .5 + .5, fract(id * .6180339) * .98 + .01, 1.); }`
const SHEET = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

// Everything a medium may use. `p` is in CSS pixels with the origin at the centre of the
// picture, and `S` is the height of the visible object, so a medium keeps its scale.
const TOOLS = `#version 300 es
precision highp float;
uniform sampler2D slopes, depths;
uniform vec2 size; uniform float dense, time, near, seed, S; uniform vec2 at, eye; uniform vec3 c[6];
out vec4 result;
const float TAU = 6.2831853;
vec2 uv(vec2 p) { return p * dense / size + .5; }
vec4 raw(vec2 p) { return texture(slopes, uv(p)); }
float on(vec2 p) { return step(.5, raw(p).a); }
float deep(vec2 p) { return texture(depths, uv(p)).r; }
vec3 slope(vec2 p) { vec2 s = raw(p).xy * 2. - 1.; return vec3(s, sqrt(max(0., 1. - dot(s, s)))); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + seed * 7.) * 43758.5453); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 71.3)); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { return noise(p) * .53 + noise(p * 2.1 + 5.) * .27 + noise(p * 4.3 + 9.) * .13 + noise(p * 8.7) * .07; }
mat2 rot(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
float light(vec2 p, vec3 from) { return dot(slope(p), normalize(from + vec3(eye * .9, 0.))) * .5 + .5; }
float hollow(vec2 p, float r) { float z = deep(p), s = 0.; for (int i = 0; i < 14; i++) { float a = float(i) * 2.4, q = sqrt((float(i) + .5) / 14.) * r, e = z - deep(p + vec2(cos(a), sin(a)) * q); s += smoothstep(.002, .03, e) * (1. - smoothstep(.1, .3, e)); } return s / 14.; }
float edge(vec2 p, float r) { float z = deep(p), e = 0.; vec3 n = slope(p); for (int i = 0; i < 4; i++) { vec2 q = p + vec2(i == 0 ? r : i == 1 ? -r : 0., i == 2 ? r : i == 3 ? -r : 0.); e = max(e, max(abs(z - deep(q)) * 12., max(abs(on(p) - on(q)), 1. - dot(n, slope(q))))); } return smoothstep(.12, .5, e); }
float blur(vec2 p, float r) { float s = 0.; for (int i = 0; i < 20; i++) { float a = float(i) * 2.4, q = sqrt((float(i) + .5) / 20.) * r; s += on(p + vec2(cos(a), sin(a)) * q); } return s / 20.; }
float ink(float d) { return smoothstep(.7, -.7, d * dense); }
`

// Each medium: day colours, night colours, and the picture.
const MEDIA = {
  engraving: {
    day: ['#dcebe2', '#06382f', '#9fc4b4'], night: ['#0b2621', '#e8d9a0', '#2f5a4a'],
    draw: `
      float m = on(p), t = light(p, vec3(-.6, .7, .55)) - hollow(p, 34.) * .6; vec3 n = slope(p);
      float a = .5 + .5 * sin((p.y + n.x * 15. + n.y * 10. + sin(p.x * .02 + time * .5) * 1.5) * 1.75), b = .5 + .5 * sin((p.x * .8 + p.y * .6 + n.y * 17.) * 1.75);
      float w = clamp(1.02 - t, .04, .97), line = smoothstep(w - .16, w + .16, a);
      line = min(line, smoothstep((.44 - t) * 2.4 - .16, (.44 - t) * 2.4 + .16, b));
      vec2 q = p - vec2(0., -10.); float r = length(q), k = atan(q.y, q.x);
      float rose = .5 + .5 * sin(r * .92 + sin(k * 18. + time * .25) * (3. + r * .012) + sin(k * 7.) * 2.);
      vec3 back = mix(c[0], c[2], smoothstep(.62, .9, rose) * .8);
      result.rgb = mix(back, mix(c[1], c[0], line), m); result.rgb = mix(result.rgb, c[1], m * edge(p, .8) * .9);`
  },
  deco: {
    day: ['#f7b733', '#12284b', '#fdf3d0', '#e8622c'], night: ['#10233f', '#0a1526', '#ffd98a', '#e2572b'],
    draw: `
      vec2 o = vec2(-S * .12, S * .18), q = p - o; float k = atan(q.y, q.x), ray = step(.5, fract(k / TAU * 20. + time * .01));
      vec3 back = mix(c[0], mix(c[0], c[2], .55), ray * step(q.x, 0.)); back = mix(back, mix(c[0], c[3], .75), ray * step(0., q.x));
      float disc = ink(length(p - vec2(S * .22, S * .1)) - S * .34); back = mix(back, c[3], disc);
      float floor_ = ink(p.y + S * .43); back = mix(back, c[1], floor_);
      float m = on(p), t = light(p, vec3(.7, .6, .5)) - hollow(p, 26.) * .35;
      vec3 k3 = t > .74 ? c[2] : t > .52 ? c[0] : t > .34 ? c[3] : c[1];
      result.rgb = mix(back, k3, m); float g = hash(floor(p * dense)); result.rgb *= mix(1., .9 + .16 * g, smoothstep(.2, .7, 1. - abs(t - .5)) * m + (1. - m) * .5);`
  },
  chart: {
    day: ['#f3f7f4', '#0c6b74', '#e0527a', '#cfe4df'], night: ['#062a33', '#8fe3dc', '#ff8fae', '#0c404a'],
    draw: `
      float m = on(p), h = fbm(p * .006 + 3.) * 9.; vec3 back = mix(c[0], c[3], step(4.6, h) * .75 + step(5.6, h) * .25);
      float iso = abs(fract(h) - .5) * 2.; back = mix(back, mix(c[1], c[0], .55), smoothstep(.09, .02, 1. - iso) * .8);
      vec2 g = abs(fract(p / 46. + .5) - .5) * 46.; back = mix(back, c[1], (ink(min(g.x, g.y) - .25)) * .3);
      float r = length(p), k = atan(p.y, p.x); float tick = step(abs(fract(k / TAU * 72.) - .5), .06 * 60. / max(r, 1.) + .02);
      back = mix(back, c[1], ink(abs(r - S * .56) - .5) + ink(abs(r - S * .59) - .3) + tick * step(S * .56, r) * step(r, S * .59 + step(.9, fract(k / TAU * 9. + .05)) * 8.));
      for (int i = 0; i < 4; i++) { float a = float(i) * TAU / 8. + time * .03; back = mix(back, c[2], ink(abs(dot(p, vec2(sin(a), -cos(a)))) - .3) * step(S * .3, r) * .55); }
      float e = edge(p, .9), t = light(p, vec3(-.5, .7, .6)); float hatch = ink(abs(fract((p.x + p.y) / 4.2) - .5) * 4.2 - .32) * step(t, .52) + ink(abs(fract((p.x - p.y) / 4.2) - .5) * 4.2 - .32) * step(t, .36);
      result.rgb = mix(back, mix(c[0], c[1], clamp(max(e, hatch * .75), 0., 1.)), m);`
  },
  neon: {
    day: ['#24123f', '#ff5fa8', '#5ff0ff', '#3a1d5e'], night: ['#0b0714', '#ff4fa0', '#4fe6ff', '#1b1030'],
    draw: `
      vec2 b = vec2(p.x + step(.5, fract(p.y / 26.)) * 26., p.y); vec2 f = abs(fract(b / vec2(52., 13.)) - .5) * vec2(52., 13.); float brick = smoothstep(.2, 1.4, min(26. - f.x, 6.5 - f.y));
      vec3 wall = c[0] * (.55 + .45 * brick) * (.8 + .4 * hash(floor(b / vec2(52., 13.)))) + c[3] * fbm(p * .2) * .25;
      float glowA = 0., glowB = 0.; for (int i = 0; i < 40; i++) { float a = float(i) * 2.4 + hash(p) * 6., r = pow(float(i) / 40., 1.4) * 62.; vec2 q = p + vec2(cos(a), sin(a)) * r; float w = 1. / (1. + r * .09), k = edge(q, 1.4) * w; float s = step(.5, raw(q).b); glowA += k * s; glowB += k * (1. - s); }
      float flick = 1. - .5 * step(.93, noise(vec2(time * 9., 3.))) * near; glowA *= flick;
      float e = 0.; for (int i = 0; i < 6; i++) { float a = float(i) * TAU / 6.; e = max(e, edge(p + vec2(cos(a), sin(a)) * .9, 1.1)); } float s = step(.5, raw(p).b);
      vec3 col = mix(c[2], c[1], s); vec3 lit = (c[1] * glowA + c[2] * glowB) * .16;
      result.rgb = wall * (.6 + lit * 2.2) + lit * .55; result.rgb = mix(result.rgb, col * 1.05 + .36, e * mix(1., flick, s) * .96);`
  },
  dither: {
    day: ['#f4e3ff', '#2b1a4a', '#ff9d6b'], night: ['#1b1033', '#e9d2ff', '#ff8a5c'],
    draw: `
      float P = 3.; vec2 q = (floor(p / P) + .5) * P; ivec2 i = ivec2(floor(p / P)) & 7; int v = 0; for (int k = 0; k < 3; k++) { int x = (i.x >> k) & 1, y = (i.y >> k) & 1; v |= ((x ^ y) << (5 - 2 * k)) | (y << (4 - 2 * k)); }
      float th = (float(v) + .5) / 64., m = on(q), t = light(q, vec3(-.5, .8, .6)) * 1.15 - hollow(q, 30.) * .7 - .05;
      float sky = .52 + q.y / S * .55 + .05 * sin(q.x * .02 + time); float sun = step(length(q - vec2(S * .34, S * .16)), S * .19);
      vec3 back = mix(c[0], mix(c[0], c[2], .8), step(th, 1. - sky)); back = mix(back, c[2], sun);
      vec3 obj = mix(c[1], c[0], step(th, t)); obj = mix(obj, c[1], step(.5, edge(q, P)));
      float shadow = on(q + vec2(-12., 12.)) * (1. - m); back = mix(back, c[1], shadow * step(th, .55));
      result.rgb = mix(back, obj, m);`
  },
  chrome: {
    day: ['#ffd9ec', '#ff5fa2', '#7c5cff', '#fff6d8'], night: ['#2a0f52', '#ff5fa2', '#39c6ff', '#ffe9b8'],
    draw: `
      vec2 q = p / S; float w = fbm(q * 1.6 + vec2(time * .04, 0.)); vec3 back = mix(c[0], c[2], smoothstep(-.5, .75, -q.y + w - .45)); back = mix(back, c[1], smoothstep(.3, .9, w + q.x * .5) * .65); back = mix(back, c[3], smoothstep(.45, .0, length(q - vec2(-.35, .4))) * .8);
      vec3 n = slope(p); n.xy += (vec2(fbm(p * .03), fbm(p * .03 + 7.)) - .47) * .22; n = normalize(n); vec3 r = reflect(vec3(0, 0, -1), n); r.xy += eye * .4;
      float h = r.y * .5 + .5 + sin(r.x * 3. + time * .3) * .06; vec3 sky = mix(vec3(.98), mix(c[2], c[0], .35), smoothstep(.62, 1., h)); vec3 ground = mix(vec3(.05, .02, .12), mix(c[1], c[3], .4), smoothstep(.46, .05, h));
      vec3 metal = mix(ground, sky, smoothstep(.485, .52, h)); metal = mix(metal, vec3(1.), smoothstep(.02, .0, abs(h - .57)) * .9); metal *= .84 + .16 * n.z; metal *= 1. - hollow(p, 22.) * .55;
      float f = pow(1. - n.z, 4.); metal = mix(metal, mix(c[1], c[2], .5 + .5 * sin(atan(n.y, n.x) * 2. + time * .4)) * 1.25, f * .65); float s = pow(max(dot(n, normalize(vec3(-.45 + eye.x, .65 + eye.y, .7))), 0.), 90.);
      float sh = blur(p + vec2(6., 16.), 30.) * (1. - on(p)); back = mix(back, c[2] * .35, sh * .5); result.rgb = mix(back, metal + s * 1.4, on(p));`
  },
  contour: {
    day: ['#fff1e6', '#0e7c7b', '#ff7a59', '#1f3f77'], night: ['#0d1b33', '#58e0c8', '#ff9a76', '#ffd98f'],
    draw: `
      float m = on(p), z = deep(p), k = z * 190. + time * 1.5; float w = max(fwidth(z) * 190., .0001), l = abs(fract(k) - .5) / w; float major = step(.8, fract(floor(k) / 5. + .01));
      float line = m * smoothstep(1.35, .35, l - major * .35) * smoothstep(1.1, .35, w); float t = clamp((z - .28) / .42, 0., 1.);
      vec3 hue = mix(c[2], mix(c[1], c[3], smoothstep(.45, .85, t)), smoothstep(.12, .5, t)); float d = 0.; for (int i = 1; i < 9; i++) { float r = float(i) * 11.; float b = blur(p, r); d += smoothstep(.12, .0, abs(b - .28)) * (1. - float(i) / 9.); }
      vec3 back = mix(c[0], mix(c[0], c[1], .55), clamp(d, 0., 1.) * (1. - m) * .5); result.rgb = mix(back, mix(c[0], hue, .1), m); result.rgb = mix(result.rgb, hue, clamp(line + m * edge(p, .8) * .8, 0., 1.));`
  },
  linocut: {
    day: ['#ffcf3f', '#17233f', '#fff7df'], night: ['#17233f', '#ffcf3f', '#0b1326'],
    draw: `
      vec2 w = p + (vec2(noise(p * .12), noise(p * .12 + 9.)) - .5) * 2.4; float m = on(w), t = light(w, vec3(-.65, .75, .4)) - hollow(w, 30.) * .5; vec3 n = slope(w); float a = atan(n.y, n.x) + 1.57;
      vec2 q = rot(-floor(a * 2.6) / 2.6) * w; float len = 15., row = floor(q.y / 4.4), x = q.x / len + hash(vec2(row, 3.)) * 5., cut = abs(fract(q.y / 4.4) - .5) * 4.4 - (1.85 * sqrt(max(0., 1. - pow(abs(fract(x) - .5) * 2., 2.4)))) * smoothstep(.36, .92, t + (hash(vec2(row, floor(x))) - .5) * .16);
      float carve = ink(cut); vec3 obj = mix(c[1], c[2], carve); vec2 r = p - vec2(0., -S * .05); float k = atan(r.y, r.x) * 26., l = length(r); float gouge = ink((abs(fract(k / TAU * 3.) - .5) - .16 - .12 * noise(vec2(floor(k / TAU * 3.) * 7., l * .05 + time * .3))) * l * .08) * step(S * .1, l);
      float rim = blur(w, 5.); vec3 back = mix(c[0], c[1], (1. - gouge) * step(rim, .02) * .0 + gouge * step(rim, .01) * .9); result.rgb = mix(back, obj, m); float press = .92 + .1 * smoothstep(.3, .6, fbm(p * .5)); result.rgb = mix(result.rgb, result.rgb * press + c[0] * (1. - press), .8);`
  },
  xray: {
    day: ['#05304a', '#8ff5ee', '#0b6d86', '#ffb39a'], night: ['#020d1f', '#7ff0ea', '#07445e', '#ff9d85'],
    draw: `
      vec2 q = uv(p); vec3 col = mix(c[0] * .45, c[2], q.y * q.y) + c[2] * (fbm(p * .012 + vec2(0., time * .05)) - .4) * .5;
      float shaft = pow(max(0., 1. - abs(fract((p.x + p.y * .42) / 120. + fbm(p * .006 + time * .03) * .5) - .5) * 2.5), 3.) * q.y; col += c[1] * shaft * .2;
      float m = on(p); col += c[1] * blur(p, 40.) * .16 * (1. - m); vec3 n = slope(p); float f = pow(1. - n.z, 1.6), bands = smoothstep(.8, 1., .5 + .5 * sin(n.y * 24. + p.x * .06 + time * .7));
      vec3 body = mix(col, c[0] * .5, .45) + c[1] * f * .95 + c[3] * pow(f, 4.) * .6 + c[1] * bands * .16 + c[1] * pow(max(dot(n, normalize(vec3(-.3 + eye.x, .9, .3))), 0.), 6.) * .5;
      col = mix(col, body, m); vec2 g = floor((p + vec2(sin(time * .3) * 4., -time * 5.)) / 5.); col += c[1] * step(.9975, hash(g)) * .65 * smoothstep(2.6, .4, length(fract((p + vec2(sin(time * .3) * 4., -time * 5.)) / 5.) * 5. - 2.5)); result.rgb = col;`
  },
  glass: {
    day: ['#0e1b2c', '#ffc34d', '#2fb3a5', '#ff6f4d', '#5a7be0', '#fff0c9'], night: ['#060c16', '#ffb02e', '#1f9d92', '#f2583e', '#4a63d6', '#ffe6b0'],
    draw: `
      float C = 21.; vec2 g = p / C, best = vec2(9.), id; vec2 bv; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 k = floor(g) + vec2(i, j), o = k + .2 + .6 * hash2(k) - g; float d = dot(o, o); if (d < best.x) { best.x = d; id = k; bv = o; } }
      float gap = 9.; for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec2 k = floor(g) + vec2(i, j); if (k == id) continue; vec2 o = k + .2 + .6 * hash2(k) - g; gap = min(gap, dot((o + bv) * .5, normalize(o - bv))); }
      vec2 mid = (id + .2 + .6 * hash2(id)) * C; float m = on(mid), e = edge(p, 1.6), rim = abs(on(p) - m);
      float t = light(mid, vec3(-.5, .7, .6)), h = hash(id + 3.); vec3 in_ = mix(mix(c[3], c[1], smoothstep(.3, .75, t + h * .2)), c[5], smoothstep(.72, .95, t)); float r = length(mid - vec2(0., S * .05)) / S;
      vec3 out_ = mix(c[4], c[2], smoothstep(.2, .7, r + (h - .5) * .5)); out_ = mix(out_, c[1], step(.9, h) * .8); vec3 pane = mix(out_, in_, on(p)); float swirl = fbm(p * .05 + id * 3.); float sun = .55 + .75 * exp(-dot(p - vec2(-S * .3, S * .35) - eye * 60., p - vec2(-S * .3, S * .35) - eye * 60.) / (S * S * .22));
      pane *= (.62 + .62 * swirl) * sun * (1. + .12 * sin(time * .8 + h * 20.) * near); pane += pane * pane * .5; float lead = max(ink(gap * C - 1.5), e * .95); vec3 bar = c[0] * (1. + .9 * smoothstep(1.6, .2, gap * C)); result.rgb = mix(pane, bar, clamp(max(lead, ink(gap * C - 1.5)), 0., 1.));`
  },
  ascii: {
    day: ['#e9f7e4', '#0b5d3b', '#7ecb8f'], night: ['#04140c', '#6dff9e', '#0f4a2b'],
    draw: `
      vec2 C = vec2(5., 7.), k = floor(p / C), q = (k + .5) * C, f = fract(p / C); float m = on(q), t = m > .5 ? clamp(light(q, vec3(-.5, .7, .6)) * 1.05 - hollow(q, 30.) * .6 + edge(q, 3.) * .35, .1, 1.) : .0; float idle = step(.955, hash(k + floor(time * 3. + hash(k) * 9.))) * .28; float v = m > .5 ? t : max(idle, .12 * step(.35, fbm(k * .11 + time * .05)));
      int level = int(floor(v * 8.99)); int glyphs[9] = int[9](0, 4194304, 4329472, 145536, 332772, 11512810, 15324974, 11199146, 15398766); int bits = glyphs[level]; ivec2 b = ivec2(floor(vec2(f.x * 5., f.y * 7.))) - ivec2(0, 0); float lit = 0.; if (b.x < 4 && b.y < 6) lit = float((bits >> (b.y * 4 + b.x)) & 1);
      float row = mod(k.y + floor(time * 14. * near), 60.); float scan = exp(-row * .12) * near; vec3 col = mix(c[2], c[1], m); result.rgb = mix(c[0], col * (1. + scan * .5), lit * (m > .5 ? .35 + .65 * t : .6)); result.rgb = mix(result.rgb, c[1], scan * .12 * m);`
  },
  mosaic: {
    day: ['#17405a', '#f3c75a', '#f7efe0', '#d9773f', '#7fb7b0', '#0d2233'], night: ['#0c1c2e', '#e0ad3e', '#f0dfbd', '#b95a34', '#3f7f86', '#050c15'],
    draw: `
      float best = 9., ang = 0.; vec2 mid; float C = 7.4; vec3 n0 = slope(p); float m0 = on(p); float a = m0 > .5 ? atan(n0.y, n0.x) : atan(p.y + S * .1, p.x); a = floor(a * 3.) / 3.; vec2 q; vec2 gid;
      if (m0 > .5) { q = rot(-a) * p; float row = floor(q.x / C); q.y += hash(vec2(row, a)) * C; gid = floor(q / C); mid = rot(a) * ((gid + .5) * C - vec2(0., hash(vec2(row, a)) * C)); }
      else { vec2 o = p + vec2(0., S * .08); float r = length(o), ring = floor(r / C), count = max(6., floor(TAU * (ring + .5))), s = floor(atan(o.y, o.x) / TAU * count); gid = vec2(ring, s); float b = (s + .5) / count * TAU; mid = vec2(cos(b), sin(b)) * (ring + .5) * C - vec2(0., S * .08); q = vec2(r, (atan(o.y, o.x) / TAU * count) * C); }
      vec2 f = abs(fract(q / C) - .5) * C; float tile = max(f.x, f.y) - C * .5 + .75 + .35 * hash(gid + 2.); float t = light(mid, vec3(-.5, .8, .5)) - hollow(mid, 24.) * .4, h = hash(gid);
      vec3 obj = t > .78 ? c[2] : t > .6 ? c[4] : t > .42 ? c[3] : c[5] + .06; obj *= .86 + .3 * h; float r = length(mid + vec2(0., S * .08)); vec3 gold = c[1] * (.55 + .75 * pow(fract(h * 7. + dot(eye, vec2(.6, .4)) + time * .05), 2.)); float halo = step(abs(r - S * .56), 7.5) + step(abs(r - S * .62), 3.8); vec3 back = mix(gold, h > .5 ? c[0] : c[0] * 1.35, halo); back = mix(back, c[0] * (.8 + .5 * h), step(S * .66, r));
      vec3 col = mix(back, obj, step(.5, on(mid)) * m0 + (1. - step(.5, on(mid))) * m0 * .85); vec2 tilt = hash2(gid + 5.) - .5; col *= 1. + .5 * dot(tilt, normalize(vec2(-.5, .8) + eye)); col += .1 * smoothstep(1.4, 0., -tile) * step(0., dot(fract(q / C) - .5, vec2(-1., 1.))); result.rgb = mix(col, c[5] * .8, smoothstep(-.35, .35, tile));`
  },
  segments: {
    day: ['#f2f0ff', '#1d1a3d', '#ff8f3f', '#2fc6a0', '#5b6cff', '#ffd23f'], night: ['#15132b', '#f5f3ff', '#ff8f3f', '#2fd6ad', '#7383ff', '#ffd23f'],
    draw: `
      float m = on(p), id = raw(p).b, t = light(p, vec3(-.5, .8, .5)); int k = int(floor(fract(id * 13.7 + seed) * 5.)); vec3 hue = k == 0 ? c[2] : k == 1 ? c[3] : k == 2 ? c[4] : k == 3 ? c[5] : mix(c[2], c[4], .5) + vec3(.2, 0., .12);
      vec3 obj = mix(hue, c[1], step(t, .38) * .55); obj = mix(obj, vec3(1.), step(.82, t) * .5); obj = mix(obj, c[1], edge(p, 1.1)); vec2 g = abs(fract(p / 17. + .5) - .5) * 17.; vec3 back = mix(c[0], c[1], ink(length(g - 0.) - .95) * .35);
      float rim = 0.; for (int i = 0; i < 16; i++) { float a = float(i) * TAU / 16.; rim = max(rim, on(p + vec2(cos(a), sin(a)) * 5.5)); } back = mix(back, vec3(1.), rim * (1. - m)); float rim2 = 0.; for (int i = 0; i < 16; i++) { float a = float(i) * TAU / 16.; rim2 = max(rim2, on(p + vec2(cos(a), sin(a)) * 7.)); } back = mix(back, c[1], (rim2 - rim) * (1. - m));
      vec2 h = vec2(S * .56, S * .47), b = abs(p) - h; float box = abs(max(b.x, b.y)) - .55, corner = step(-22., min(b.x, b.y)); float dash = step(.4, fract((p.x + p.y + time * 16.) / 9.)); back = mix(back, c[4], ink(box) * max(corner, dash * .7)); back = mix(back, c[4], ink(abs(max(b.x, b.y)) - 1.6) * corner); result.rgb = mix(back, obj, m);`
  },
  points: {
    day: ['#fbf4ef', '#e2467a', '#5a3fd6', '#ff9a3c'], night: ['#120a24', '#ff6f9f', '#8f7bff', '#ffc46b'],
    draw: `
      vec3 col = c[0]; float C = 3.; float sweep = (fract(time * .12) * 2.4 - 1.2) * S * .6; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 k = floor(p / C) + vec2(i, j), q = (k + .5 + (hash2(k) - .5) * .7) * C; if (on(q) < .5) { float h = hash(k + 4.); if (h > .985) col = mix(col, c[2], ink(length(p - q) - .7) * .5); continue; }
      float z = deep(q), t = light(q, vec3(-.6, .6, .6)) - hollow(q, 26.) * .5, r = mix(.22, 1.75, pow(1. - t, .8)) * (1. + .5 * exp(-abs(q.y - sweep) * .06) * near); vec3 hue = mix(c[3], mix(c[1], c[2], smoothstep(.44, .62, z)), smoothstep(.3, .46, z)); col = mix(col, hue, ink(length(p - q) - r)); }
      float band = exp(-abs(p.y - sweep) * .9) * near; col = mix(col, c[1], band * .35); result.rgb = col;`
  },
  led: {
    day: ['#16131a', '#ff2f86', '#ff9f2e', '#dcff4a', '#2a2630'], night: ['#08070a', '#ff2f86', '#ff9f2e', '#dcff4a', '#1a1720'],
    draw: `
      float C = 5.6; vec2 k = floor(p / C), q = (k + .5) * C, f = p / C - k - .5; float m = 0., t = 0.; for (int i = 0; i < 4; i++) { vec2 o = q + vec2(i & 1, i >> 1) * C * .5 - C * .25; float a = on(o); m += a; if (a > .0) t += light(o, vec3(-.4, .6, .9)) * .8 - hollow(o, 16.) * .5 + edge(o, 2.2) * .55; } t = m > 0. ? t / m : 0.; m /= 4.;
      float bar = floor(k.x / 3.), beat = fbm(vec2(bar * .7, time * 1.6 * (.25 + near))) * S * .9 / C; float eq = step(k.y + S * .5 / C, beat) * step(.5, fract(k.x / 3. + .17)) * (1. - step(.3, m)); float level = floor(clamp(t, 0., 1.) * 6. + .5) / 6.;
      vec3 hue = mix(c[1], mix(c[2], c[3], smoothstep(.5, .9, level)), smoothstep(.12, .55, level)); float v = step(.3, m); vec3 lamp = mix(mix(c[4], mix(c[1], c[2], clamp((k.y + S * .5 / C) / beat, 0., 1.)) * .55, eq), hue * mix(.3, 1., level), v); float r = mix(mix(.17, .34, eq), mix(.2, .47, level), v);
      result.rgb = mix(c[0], lamp, smoothstep(.09, -.09, length(f) - r)); result.rgb += hue * v * level * exp(-dot(f, f) * 6.) * .16;`
  },
  crt: {
    day: ['#2a2140', '#ff7ab8', '#ffd76b', '#6be3ff'], night: ['#0d0a1a', '#ff6bb0', '#ffcf5a', '#5ad8ff'],
    draw: `
      float roll = fract(time * .07) * 1.6 - .3; float tear = near * exp(-pow((p.y / S + .5 - roll) * 14., 2.)) * 9.; vec2 w = p + vec2(tear + (noise(vec2(p.y * .3, floor(time * 12.))) - .5) * 1.6 * near, 0.); vec3 col = vec3(0.); for (int i = 0; i < 3; i++) { vec2 q = w + vec2(float(i - 1) * (1.8 + near * 1.5), 0.); float m = on(q), t = light(q, vec3(-.5, .7, .6)) * 1.1 - hollow(q, 26.) * .6 + edge(q, 1.4) * .5; float y = q.y / S; vec3 bands = mix(c[3], mix(c[1], c[2], smoothstep(-.05, .3, y)), smoothstep(-.4, .0, y)); float sun = step(length(q - vec2(0., S * .04)), S * .5) * step(.32, fract(q.y / 13. - .02 * time)); float v = m > .5 ? clamp(t, 0., 1.2) : 0.; vec3 back = c[0] * .5 + bands * sun * .62; vec3 s = mix(back, mix(c[0] * .5, mix(vec3(1.), bands * 1.25, .55), v), m); col[i] = s[i]; }
      float line = .72 + .28 * sin(p.y * TAU / 2.6); vec3 mask = .82 + .36 * vec3(step(fract(p.x / 2.4), .34), step(abs(fract(p.x / 2.4) - .5), .17), step(.66, fract(p.x / 2.4))); vec2 v = uv(p) - .5; result.rgb = col * line * mask * (1.12 - dot(v, v) * 1.1) + .02;`
  },
  gouache: {
    day: ['#ffc2a0', '#f6d3e2', '#a9c2f2', '#fff0b8', '#8a5f9e', '#33305e'], night: ['#5b3f86', '#3a3f8a', '#141d4a', '#fff3c9', '#2a2a66', '#0c1030'],
    draw: `
      vec2 w = p + (vec2(fbm(p * .06), fbm(p * .06 + 9.)) - .47) * 7.; float h = p.y / S + .5 + (fbm(p * vec2(.011, .034) + time * vec2(.012, 0.)) - .45) * .2; h = floor(h * 7.) / 7.; vec3 col = mix(c[0], mix(c[1], c[2], smoothstep(.45, .95, h)), smoothstep(.1, .5, h)); col = mix(col, c[3], ink(length(w - vec2(S * .3, -S * .02 + near * S * .05)) - S * .135));
      col = mix(col, mix(c[4], c[1], .25), ink(w.y + S * .3 - S * .07 * sin(p.x * .012 + 1.) - 4. * sin(p.x * .04))); col = mix(col, mix(c[4], c[5], .55), ink(w.y + S * .4 - S * .05 * sin(p.x * .016 + 3.)));
      if (on(w) > .5) { float t = light(w, vec3(.7, .6, .4)) - hollow(w, 16.) * .4 + (fbm(p * vec2(.14, .035)) - .45) * .3; t = floor(t * 5.) / 5.; col = t > .75 ? mix(c[3], c[0], .35) : t > .55 ? mix(c[0], c[4], .4) : t > .35 ? c[4] : c[5]; } result.rgb = col * (.95 + .1 * fbm(p * .9)) + (noise(p * vec2(.08, 1.5)) - .5) * .018;`
  }
}
export const media = Object.keys(MEDIA)

let gl, sheet, target, slopes, depths, wide = 0, high = 0
const programs = new Map(), shapes = new Map()

function build(vertex, fragment) {
  const program = gl.createProgram(), places = {}
  for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  return {use: () => gl.useProgram(program), at: name => places[name] ??= gl.getUniformLocation(program, name)}
}

function room(width, height) {
  if (!gl) {
    sheet = document.createElement('canvas')
    gl = sheet.getContext('webgl2', {antialias: false, alpha: false, powerPreference: 'low-power'})
    if (!gl) throw new Error('WebGL 2 is not available')
    target = gl.createFramebuffer(), slopes = gl.createTexture(), depths = gl.createTexture()
  }
  if (width <= wide && height <= high) return
  sheet.width = wide = Math.max(wide, width)
  sheet.height = high = Math.max(high, height)
}

function fit(width, height) {
  if (fit.width === width && fit.height === height) return
  fit.width = width, fit.height = height
  gl.bindFramebuffer(gl.FRAMEBUFFER, target)
  for (const [texture, inner, format, type, point, filter] of [
    [slopes, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.COLOR_ATTACHMENT0, gl.LINEAR],
    [depths, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.DEPTH_ATTACHMENT, gl.NEAREST]]) {
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, width, height, 0, format, type, null)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, filter)
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, texture, 0)
  }
}

async function shape(key) {
  const response = await fetch(new URL(`${key}.bin.gz`, FILES))
  if (!response.ok) throw new Error(`${key} returned ${response.status}`)
  const buffer = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const length = new DataView(buffer).getUint32(0, true), {vertices, triangles} = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)))
  const start = 4 + length, places = new Int16Array(buffer.slice(start, start + vertices * 6)), rest = new Int8Array(buffer, start + vertices * 6, vertices * 4)
  const packed = new ArrayBuffer(vertices * 12), words = new Int16Array(packed), bytes = new Int8Array(packed)
  for (let i = 0; i < vertices; i++) for (let k = 0; k < 4; k++) {
    if (k < 3) words[i * 6 + k] = places[k * vertices + i]
    bytes[i * 12 + 8 + k] = rest[k * vertices + i]
  }
  return {packed, triangles: triangles * 3, index: new Uint16Array(buffer.slice(start + vertices * 10))}
}

function upload(made) {
  if (made.array) return
  made.array = gl.createVertexArray()
  gl.bindVertexArray(made.array)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, made.packed, gl.STATIC_DRAW)
  for (const [slot, size, type, normal, at] of [[0, 3, gl.SHORT, true, 0], [1, 3, gl.BYTE, true, 8], [2, 1, gl.UNSIGNED_BYTE, false, 11]]) {
    gl.enableVertexAttribArray(slot)
    gl.vertexAttribPointer(slot, size, type, normal, 12, at)
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, made.index, gl.STATIC_DRAW)
  made.packed = made.index = null
}

const times = (m, n) => Array.from({length: 9}, (_, i) => [0, 1, 2].reduce((sum, k) => sum + m[(i / 3 | 0) * 3 + k] * n[k * 3 + i % 3], 0))
const turned = (x, y, z) => {
  const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]
  return times([e, -f, 0, f, e, 0, 0, 0, 1], times([1, 0, 0, 0, a, -b, 0, b, a], [c, 0, d, 0, 1, 0, -d, 0, c]))
}
const colours = list => Array.from({length: 6}, (_, i) => [1, 3, 5].map(k => parseInt((list[i] ?? list[0]).slice(k, k + 2), 16) / 255)).flat()

export async function poster({canvas, seed, object, medium, turn = [.3, -.5, 0], zoom = 1, shift = [0, 0]}) {
  const {day, night: dark, draw: picture} = MEDIA[medium], pen = canvas.getContext('2d')
  if (!shapes.has(object)) shapes.set(object, shape(object))
  const made = await shapes.get(object)
  let width = 1, height = 1, dense = 1
  return {
    size(w, h, density) {
      // A small poster is a smaller print of the same picture, not a cut-out of it.
      const print = Math.max(.6, Math.min(1, w / 360, h / 300))
      width = w / print, height = h / print, dense = density * print
      canvas.width = Math.round(w * density), canvas.height = Math.round(h * density)
    },
    draw({time, near, x, y, night}) {
      if (gl?.isContextLost()) return
      const w = canvas.width, h = canvas.height
      room(w, h)
      fit(w, h)
      upload(made)
      if (!programs.has('shape')) programs.set('shape', build(SHAPE, SLOPES))
      if (!programs.has(medium)) programs.set(medium, build(SHEET, `${TOOLS}\nvoid main() { vec2 p = (gl_FragCoord.xy - size * .5) / dense - at; result = vec4(0., 0., 0., 1.);\n${picture}\n}`))
      const tall = Math.min(height, width / 1.2) * .8 * zoom, middle = [shift[0] * width, shift[1] * height + height * .05]
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.viewport(0, 0, w, h)
      gl.clearColor(.5, .5, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST)
      const solid = programs.get('shape')
      solid.use()
      gl.uniformMatrix3fv(solid.at('turn'), true, turned(turn[0] + y * .35, turn[1] + x * .6 + Math.sin(time * .5) * .12 * near, turn[2]))
      gl.uniform4f(solid.at('frame'), middle[0] * 2 / width, middle[1] * 2 / height, tall * 1.08 / width, tall * 1.08 / height)
      gl.bindVertexArray(made.array)
      gl.drawElements(gl.TRIANGLES, made.triangles, gl.UNSIGNED_SHORT, 0)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.disable(gl.DEPTH_TEST)
      const look = programs.get(medium)
      look.use()
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, slopes)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, depths)
      gl.uniform1i(look.at('slopes'), 0)
      gl.uniform1i(look.at('depths'), 1)
      gl.uniform2f(look.at('size'), w, h)
      gl.uniform2f(look.at('at'), 0, 0)
      gl.uniform2f(look.at('eye'), x, -y)
      gl.uniform3fv(look.at('c'), colours(night ? dark : day))
      for (const [name, value] of Object.entries({dense, time, near, seed, S: tall})) gl.uniform1f(look.at(name), value)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      pen.drawImage(sheet, 0, high - h, w, h, 0, 0, w, h)
    }
  }
}
