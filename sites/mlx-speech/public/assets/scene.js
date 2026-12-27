// A Mac that speaks, printed live in four spot inks. The megaphone comes out of its screen, and what
// it says leaves it as speech balloons. Each voice is one ink, and the outline of its balloon is its
// own sound: one spike, slab, wave or lobe for each syllable, as big as the syllable is loud.
//
// talk.json holds the measured voices (make/voices.py). megaphone.bin holds the megaphone
// (Megaphone_01, CC0, polyhaven.com), cut down to 5000 triangles. The Mac is built here.
// A picture depends only on the numbers that draw() gets.

const MESH_VS = `#version 300 es
layout(location=0) in vec3 place; layout(location=1) in vec4 skin;
uniform mat3 turn; uniform vec3 at; uniform vec2 lens; uniform vec4 plate; uniform float fat;
out vec3 N, V, L; out float light;
void main(){
  vec3 v = turn*place*lens.x + at; N = turn*skin.xyz; light = skin.w; V = vec3(0,0,lens.y) - v; L = place;
  float w = (lens.y - v.z)/lens.y;
  vec2 q = v.xy + normalize(N.xy + 1e-5)*fat*w;
  gl_Position = vec4((q - plate.xy*w)/plate.zw, -v.z*.0025*w, w);
}`

// The mesh pass writes how much ink each plate wants, not a colour: red is pink, green is blue, blue is yellow.
const MESH_FS = `#version 300 es
precision highp float;
in vec3 N, V, L; in float light; uniform float fat, night, kick; uniform int part; out vec4 o;
float lit(vec3 n, vec3 l){ return dot(n, normalize(l))*.5 + .5; }
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main(){
  if(fat > 0.){ o = vec4(0., part == 0 ? 1. - night : 1., 0., 1.); return; }
  vec3 n = normalize(N), v = normalize(V); if(!gl_FrontFacing) n = -n;
  float graze = pow(1. - abs(dot(n, v)), 3.), a = light;
  if(part == 0){
    if(night < .5){
      float shade = 1. - lit(n, vec3(-.55, .8, .5))*(.35 + .65*a), warm = 1. - lit(n, vec3(.75, .15, .55))*(.6 + .4*a);
      o = vec4(smoothstep(.22, .85, warm + kick*.12)*.95, max(shade*1.7 - .5, graze*.9), 0., 1.);
    } else {
      float key = lit(n, vec3(-.55, .8, .5))*(.45 + .55*a), side = lit(n, vec3(.8, -.1, .6))*(.4 + .6*a);
      o = vec4(smoothstep(.35, .95, key + kick*.08), smoothstep(.2, .85, side) + graze*.5, smoothstep(.75, .98, key)*.7, 1.);
    }
    return;
  }
  // The Mac. L is a place on it: x to the right, y away from the hinge, z out of the surface.
  float shade = 1. - lit(n, vec3(-.5, .8, .6)), pink = 0., blue, yellow = 0.;
  if(night < .5) blue = clamp(shade*1.5 - .12, 0., 1.); else blue = clamp(1.1 - shade*1.1, .25, 1.)*.8;
  if(L.z > -.001 && part == 1 && a > .5){
    // The keys, the space bar in the last row, and the trackpad.
    vec2 k = vec2(L.x + .74, .86 - L.y), cell = vec2(.1138, .1); vec2 id = floor(k/cell), f = (fract(k/cell) - .5)*cell;
    float key = 1.;
    if(id.x >= 0. && id.x < 13. && id.y >= 0. && id.y < 4.) key = box(f, vec2(.047, .039), .012);
    if(k.y > .4 && k.y < .5){ key = min(min(box(vec2(k.x - .74, k.y - .45), vec2(.28, .039), .012), box(vec2(abs(k.x - .74) - .515, k.y - .45), vec2(.215, .039), .012)), 1.); }
    float pad = abs(box(vec2(L.x, L.y - .19), vec2(.27, .145), .03)) - .006;
    float on = smoothstep(.004, -.004, key);
    blue = night < .5 ? max(blue*.7, on*.97) : mix(blue*.55, .97, on);
    if(night < .5) blue = max(blue, smoothstep(.004, -.004, pad)); else blue = max(blue, smoothstep(.004, -.004, pad)*.8);
  }
  if(L.z > -.001 && part == 2 && a > .5){
    // The screen shines yellow, and pink around the place where the megaphone breaks through.
    float glass = box(L.xy - vec2(0., .5), vec2(.79, .46), .03), on = smoothstep(.003, -.003, glass);
    float hot = clamp(1.05 - length((L.xy - vec2(.02, .52))*vec2(1., 1.15))*1.15, 0., 1.);
    yellow = on; pink = hot*on*.85; blue = mix(.95, 0., on);
  }
  o = vec4(pink, blue, yellow, 1.);
}`

const FULL_VS = `#version 300 es
void main(){ gl_Position = vec4(vec2(gl_VertexID&1, gl_VertexID>>1)*4. - 1., 0., 1.); }`

const PRINT_FS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D mesh, tape, grain;
uniform vec2 size, mouth; uniform float px, unit, night, now;
uniform vec4 plate, span, grown; uniform vec4 body[4], part[4]; uniform vec2 slip[4];
out vec4 o;
const float PI = 3.14159265;

// tape, one row for each voice: 0 to 3 are contours (loudness, pitch, syllable), 4 to 7 are syllables
// (peak, start, end, loudness), 8 to 11 say when a syllable is heard in the recording.
vec4 contour(int v, float t){
  float n = span[v]*.5; t = mod(t*.5, n); int i = int(t); int j = i + 1 >= int(n) ? 0 : i + 1;
  vec4 a = texelFetch(tape, ivec2(i, v), 0), b = texelFetch(tape, ivec2(j, v), 0);
  return vec4(mix(a.xy, b.xy, fract(t)), a.z, 0.);
}
float near(float d, float n){ return d - n*round(d/n); }

float screen(vec2 p, float angle, float pitch){
  float c = cos(angle), s = sin(angle); vec2 q = mat2(c, -s, s, c)*p*2.*PI/pitch;
  return .5 - .25*(cos(q.x) + cos(q.y));
}
float dots(vec2 p, float angle, float pitch, float tone){
  float w = 1.3/(pitch*px); return smoothstep(-w, w, tone*(1. + 2.*w) - w - screen(p, angle, pitch));
}
// Ink inside a shape whose distance is only roughly right.
float rough(float d){ return clamp(.5 - d/max(length(vec2(dFdx(d), dFdy(d))), 1e-4), 0., 1.)*step(d, 3.); }
float edge(float d){ return clamp(.5 - d*px, 0., 1.); }
vec4 meshAt(vec2 p){ vec2 q = (p - plate.xy)/plate.zw; return texture(mesh, q*.5 + .5)*step(max(abs(q.x), abs(q.y)), 1.); }
float round_(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

// How far around a rectangle with round corners a point is, starting at the right end of its top.
float rim(vec2 p, vec2 b, float r){
  vec2 i = b - r, a = abs(p), o = a - i; float side = r*PI*.5, s;
  if(o.x > 0. && o.y > 0.) s = i.y + side*atan(o.y, o.x)/(PI*.5); else s = o.x/max(b.x, .1) - o.y/max(b.y, .1) > 0. || o.x > o.y && o.x > 0. ? min(a.y, i.y) : i.y + side + i.x - min(a.x, i.x);
  float q = i.x + i.y + side;
  return p.x > 0. ? (p.y > 0. ? s : 4.*q - s) : (p.y > 0. ? 2.*q - s : 2.*q + s);
}

// The pointed end of a balloon, from the mouth into its body.
float tail(vec2 p, vec4 b, float wide){
  vec2 to = b.xy - mouth, v = p - mouth; float h = clamp(dot(v, to)/dot(to, to), 0., 1.), long_ = length(to);
  vec2 side = vec2(-to.y, to.x)/long_;
  v -= side*sin(h*PI)*long_*.09*sign(to.x*to.y);
  return length(v - to*h) - mix(.6, wide, h*h*.6 + h*.4);
}
// x is the distance to the balloon and y to its pointed end. part: where the turn starts on the tape,
// how long it is, how high the syllables stand, and 1 when they appear only as they are heard.
vec2 balloon(int v, vec2 p){
  float g = grown[v]; if(g < .004) return vec2(1e3);
  vec4 b = body[v], c = part[v]; vec2 q = p - b.xy, m = b.zw;
  float corner = min(m.x, m.y), r = corner*(v == 0 ? .08 : v == 1 ? .8 : v == 2 ? .1 : 1.), long_ = 4.*(m.x + m.y) - (8. - 2.*PI)*r;
  float t = c.x + rim(q, m, r)/long_*c.y;
  vec4 k = contour(v, t), s = texelFetch(tape, ivec2(int(k.z), v + 4), 0);
  float since = now - texelFetch(tape, ivec2(int(k.z), v + 8), 0).x;
  float up = c.w > .5 ? (since > 0. ? 1. - exp(-since*.16)*cos(since*.2) : 0.) : 1.;
  float d = near(t - s.x, span[v]), half_ = max(1., d < 0. ? near(s.x - s.y, span[v]) : near(s.z - s.x, span[v]));
  float u = clamp(abs(d)/half_, 0., 1.), foot = half_/c.y*long_, high = c.z*up*g*(.25 + .75*s.w);
  float body_ = round_(q, m, r), e;
  if(v == 0){ high *= clamp((.84 - u)*foot*px + .5, 0., 1.); e = body_ - high; }
  else if(v == 1){ body_ -= (k.y - .5)*c.z*.7*g; e = body_; }
  else if(v == 2){ float slope = high/foot; e = (body_ - high*(1. - u))/sqrt(1. + slope*slope); }
  else { e = body_ - high*sqrt(max(0., 1. - u*u)); }
  if(v == 1){
    // The ramen: strands run around the balloon and are as thick as the voice is loud.
    float gap = c.z*.62, j = clamp(round(e/gap), 1., 3.);
    e = min(e, abs(e - j*gap) - gap*(.06 + .3*k.x*up)*g);
  }
  return vec2(e, tail(p, b, corner*.42));
}

void main(){
  vec2 p = (gl_FragCoord.xy - size*.5)/px;
  vec4 g = texture(grain, gl_FragCoord.xy/512.), g2 = texture(grain, p*unit/1000. + .3);
  vec2 py = p + slip[0], pp = p + slip[1], pm = p + slip[2], pb = p + slip[3];
  float fine = 6.6/unit;

  vec2 Y = balloon(2, py), S = balloon(1, pp), G = balloon(3, pm), B = balloon(0, pb);
  vec4 M = meshAt(pp), W = meshAt(py), K = meshAt(pb);
  // The balloons hang behind the Mac. Only their pointed ends lie over it, because they come out of the mouth.
  float behind = 1. - K.a;
  float yellow = max(rough(Y.x)*behind, edge(Y.y)), pink = max(edge(S.x)*behind, edge(S.y));
  float mint = max(rough(G.x)*behind, edge(G.y)), blue = max(edge(B.x)*behind, edge(B.y));

  // The Mac casts a shadow of blue dots on the paper, and its screen glows in pink ones.
  vec2 low = mat2(.982, .19, -.19, .982)*(pb - plate.xy - vec2(-14., -118.));
  float ground = clamp(1.25 - length(low/vec2(190., 33.)), 0., 1.);
  float fallen = dots(pb, 1.31, 9.5/unit, ground*(night < .5 ? .85 : .5))*(1. - K.a);

  float over = max(max(yellow, pink), max(mint, blue));
  yellow = max(yellow, (W.b > .5 ? W.a*W.b : dots(py, .1, fine, W.b)*W.a)*(1. - over));
  pink = max(pink, dots(pp, .26, fine, M.r)*M.a*(1. - over));
  blue = max(blue, max(dots(pb, 1.31, fine, K.g)*K.a, fallen)*(1. - over));

  // Riso ink is thin where the drum ran dry, and never quite covers the tooth of the paper.
  float dry = g2.r*.6 + g2.g*.4;
  vec4 ink = vec4(yellow, pink, mint, blue)*(1. - smoothstep(.7, .98, g.x*.55 + dry*.6)*vec4(.22, .4, .4, .5)*(1. - night*.55))*(.97 + .03*g.y);

  vec3 c;
  if(night < .5){
    c = vec3(.975, .958, .918) - (g.z - .5)*.02 - (g2.b - .5)*.015;
    c *= mix(vec3(1), vec3(1., .81, .02), ink.x);
    c *= mix(vec3(1), vec3(.47, .91, .77), ink.z);
    c *= mix(vec3(1), vec3(1., .35, .69), ink.y);
    c *= mix(vec3(1), vec3(.11, .28, .8), ink.w);
    // Real inks do not multiply like filters. Pink stays warm on yellow, and blue stays green on it.
    c += ink.x*ink.y*(1. - ink.w)*vec3(0, .16, .16) + ink.x*ink.w*vec3(-.06, .24, .24) + ink.y*ink.w*vec3(.2, .03, .06);
  } else {
    c = vec3(.035, .045, .1) + (g.z - .5)*.012;
    c = mix(c, vec3(1., .79, .14), ink.x*.97);
    c = c*(1. - ink.w*.72) + vec3(.2, .4, 1.)*ink.w*.9;
    c = c*(1. - ink.z*.72) + vec3(.25, .97, .75)*ink.z*.9;
    c = c*(1. - ink.y*.72) + vec3(1., .29, .66)*ink.y*.9;
  }
  o = vec4(c, 1);
}`

export const BEATS = 100 // measurements in one second
const LENS = 900, HORN = 146, MAC = 158

const turnOf = (yaw, pitch, roll) => {
  const [a, b, c, d, e, f] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)]
  const m = [[a, 0, b], [d * b, c, -d * a], [-c * b, d, c * a]]
  return [m[0].map((v, i) => v * e - m[1][i] * f), m[0].map((v, i) => v * f + m[1][i] * e), m[2]]
}
const apply = (m, v) => m.map(row => row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
const join = (m, n) => m.map(row => [0, 1, 2].map(k => row[0] * n[0][k] + row[1] * n[1][k] + row[2] * n[2][k]))
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v))
export const soft = v => { const t = clamp(v); return t * t * (3 - 2 * t) }

// ---------------------------------------------------------------- the recording as numbers

export function listen(talk) {
  const {voices, turns, seconds} = talk, samples = Math.ceil(seconds * BEATS / 2) + 1, loud = new Float32Array(samples)
  const when = voices.map(v => v.syllables.map(() => 1e6))
  const spans = turns.map(([voice, from, to, cuts]) => ({voice, from, to, start: cuts[0][0] / BEATS, end: (cuts.at(-1)[0] + cuts.at(-1)[2]) / BEATS}))
  for (const [voice, from, to, cuts] of turns) {
    for (const [at, tape, long] of cuts) for (let i = 0; i < long; i++) loud[Math.floor((at + i) / 2)] = voices[voice].loud[Math.floor((tape + i) / 2) % voices[voice].loud.length] / 99
    // A syllable is heard when its first sound comes. In a pause it waits for the end of the pause.
    voices[voice].syllables.forEach(([a, , peak], i) => {
      if (peak < from || peak >= to) return
      const first = clamp(a, from, to), cut = cuts.find(([, tape, long]) => first < tape + long) ?? cuts.at(-1)
      when[voice][i] = cut[0] + Math.max(0, first - cut[1])
    })
  }
  return {...talk, spans, when, volume(time) {
    const t = clamp(time * BEATS / 2, 0, samples - 1.001), n = Math.floor(t)
    return loud[n] + (loud[n + 1] - loud[n]) * (t - n)
  }}
}

// ---------------------------------------------------------------- the Mac

// A flat slab with round corners. The face carries 1 as its light, and that is how the shader knows it.
function slab(wide, tall, thick, corner) {
  const rim = []
  for (const [cx, cy, from] of [[wide - corner, tall - corner, 0], [corner - wide, tall - corner, 1], [corner - wide, corner, 2], [wide - corner, corner, 3]]) {
    for (let i = 0; i <= 8; i++) { const a = (from + i / 8) * Math.PI / 2; rim.push([cx + Math.cos(a) * corner, cy + Math.sin(a) * corner, Math.cos(a), Math.sin(a)]) }
  }
  const body = [], hull = [], n = rim.length
  const face = (out, a, b, c) => out.push(...a, ...b, ...c)
  for (let i = 0; i < n; i++) {
    const [x, y, u, v] = rim[i], [X, Y, U, V] = rim[(i + 1) % n], h = Math.SQRT1_2
    face(body, [0, tall / 2, 0, 0, 0, 1, 1], [x, y, 0, 0, 0, 1, 1], [X, Y, 0, 0, 0, 1, 1])
    face(body, [0, tall / 2, -thick, 0, 0, -1, .4], [X, Y, -thick, 0, 0, -1, .4], [x, y, -thick, 0, 0, -1, .4])
    face(body, [x, y, 0, u, v, 0, .45], [x, y, -thick, u, v, 0, .45], [X, Y, -thick, U, V, 0, .45])
    face(body, [x, y, 0, u, v, 0, .45], [X, Y, -thick, U, V, 0, .45], [X, Y, 0, U, V, 0, .45])
    const top = [x, y, 0, u * h, v * h, h, 0], Top = [X, Y, 0, U * h, V * h, h, 0], low = [x, y, -thick, u * h, v * h, -h, 0], Low = [X, Y, -thick, U * h, V * h, -h, 0]
    face(hull, [0, tall / 2, 0, 0, 0, 1, 0], top, Top); face(hull, [0, tall / 2, -thick, 0, 0, -1, 0], Low, low)
    face(hull, top, low, Low); face(hull, top, Low, Top)
  }
  return [body, hull].map(list => new Float32Array(list))
}

// ---------------------------------------------------------------- the press

export function build(canvas, talk, raw) {
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, powerPreference: 'high-performance'})
  if (!gl) throw new Error('No WebGL2')
  if ('drawingBufferColorSpace' in gl) gl.drawingBufferColorSpace = 'display-p3'
  const {voices} = talk

  const program = (vs, fs) => {
    const p = gl.createProgram()
    for (const [kind, code] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(kind)
      gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s)).join(' ') + gl.getProgramInfoLog(p))
    const places = {}
    return {use: () => gl.useProgram(p), at: k => places[k] ??= gl.getUniformLocation(p, k)}
  }
  const texture = (unit, filter, wrap) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, wrap)
    return t
  }
  const buffer = (kind, data) => { gl.bindBuffer(kind, gl.createBuffer()); gl.bufferData(kind, data, gl.STATIC_DRAW) }
  const meshP = program(MESH_VS, MESH_FS), printP = program(FULL_VS, PRINT_FS)

  // The megaphone.
  const [points, faces] = new Uint32Array(raw, 0, 2), places = new Int16Array(raw, 8, points * 3)
  const skins = new Int8Array(raw, 8 + points * 6, points * 4), steps = new Int16Array(raw, 8 + points * 10, faces * 3)
  const place = new Int16Array(points * 4), skin = new Int8Array(points * 4), order = new Uint16Array(faces * 3)
  for (let i = 0; i < points; i++) {
    for (let k = 0; k < 3; k++) place[i * 4 + k] = places[k * points + i]
    for (let k = 0; k < 4; k++) skin[i * 4 + k] = skins[k * points + i]
  }
  for (let i = 0, v = 0; i < order.length; i++) order[i] = v += steps[i]
  const horn = gl.createVertexArray()
  gl.bindVertexArray(horn)
  for (const [slot, data, kind, n] of [[0, place, gl.SHORT, 3], [1, skin, gl.BYTE, 4]]) {
    buffer(gl.ARRAY_BUFFER, data)
    gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, n, kind, true, kind === gl.SHORT ? 8 : 4, 0)
  }
  buffer(gl.ELEMENT_ARRAY_BUFFER, order)

  // The Mac, a base and a lid. Each has a hull that draws the line around it.
  const parts = [slab(.86, 1.04, .05, .07), slab(.83, 1, .035, .06)].map(both => both.map(data => {
    const array = gl.createVertexArray()
    gl.bindVertexArray(array); buffer(gl.ARRAY_BUFFER, data)
    for (const [slot, n, from] of [[0, 3, 0], [1, 4, 12]]) { gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, n, gl.FLOAT, false, 28, from) }
    return {array, count: data.length / 7}
  }))
  const empty = gl.createVertexArray()

  // The tapes.
  const WIDE = 512, tape = new Float32Array(WIDE * 12 * 4)
  const put = (row, i, values) => tape.set(values, (row * WIDE + i) * 4)
  voices.forEach((v, row) => {
    v.syllables.forEach(([from, to, peak, l], i) => { put(row + 4, i, [peak, from, to, l / 99]); put(row + 8, i, [talk.when[row][i], 0, 0, 0]) })
    for (let i = 0; i < v.loud.length; i++) {
      const gap = s => { const d = i * 2 - s[2]; return Math.abs(d - v.length * Math.round(d / v.length)) }
      const holds = s => [0, v.length, -v.length].some(o => i * 2 + o >= s[0] && i * 2 + o < s[1])
      let best = 0
      v.syllables.forEach((s, k) => { const was = holds(v.syllables[best]), is = holds(s); if (is && !was || is === was && gap(s) < gap(v.syllables[best])) best = k })
      put(row, i, [v.loud[i] / 99, v.pitch[i] / 99, best, 0])
    }
  })
  texture(1, gl.NEAREST, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, WIDE, 12, 0, gl.RGBA, gl.FLOAT, tape)

  // One noise, read small for the tooth of the paper and large for the blots in the ink. Every visit gets the same stock.
  const G = 512, grain = new Uint8Array(G * G * 4)
  let state = 7
  const random = () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff
  for (let i = 0; i < grain.length; i++) grain[i] = random() * 255
  texture(2, gl.LINEAR, gl.REPEAT)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, G, G, 0, gl.RGBA, gl.UNSIGNED_BYTE, grain)

  const plate = texture(0, gl.LINEAR, gl.CLAMP_TO_EDGE), smooth = gl.createFramebuffer(), flat = gl.createFramebuffer()
  const color = gl.createRenderbuffer(), depth = gl.createRenderbuffer()
  let side = 0

  return {
    // Everything here is in units of the drawing, with the middle of the canvas at 0. unit is the size of one of
    // them in CSS pixels and spot is where the Mac stands. A balloon has a middle, half a width and half a height,
    // grown from 0 to 1, high for its syllables, and the turn of the talk that its outline shows.
    draw({unit, density, spot}, {time, kick, night, balloons}) {
      const W = canvas.width, H = canvas.height, px = unit * density
      const view = turnOf(-.5, .36, 0)
      // The base lies on the table and the lid leans back.
      const back = .3, laid = [[1, 0, 0], [0, 0, 1], [0, -1, 0]], lid = [[1, 0, 0], [0, Math.cos(back), Math.sin(back)], [0, -Math.sin(back), Math.cos(back)]]
      const stand = v => apply(view, v).map((x, i) => x * MAC + spot[i])
      const middle = [0, .52 * Math.cos(back) + .02, -.52 * Math.sin(back)]
      const turn = turnOf(.86, -.3, -.04 + kick * .04), scale = HORN * (1 + kick * .07)
      const axis = apply(turn, [-1, 0, 0]), at = stand(middle).map((v, i) => v + axis[i] * (22 + kick * 9))
      const show = q => [q[0] * LENS / (LENS - q[2]), q[1] * LENS / (LENS - q[2])]
      const mouth = show(apply(turn, [-.6, .155, 0]).map((v, i) => v * scale + at[i])), box = [spot[0] - 6, spot[1] + 34, 236, 236]

      const wanted = Math.min(2048, Math.ceil(box[2] * 2 * px))
      if (wanted !== side) {
        side = wanted
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, plate)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, side, side, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
        gl.bindRenderbuffer(gl.RENDERBUFFER, color); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, side, side)
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, side, side)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
        gl.bindFramebuffer(gl.FRAMEBUFFER, flat)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, plate, 0)
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
      gl.viewport(0, 0, side, side); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE)
      meshP.use()
      gl.uniform4fv(meshP.at('plate'), box)
      gl.uniform1f(meshP.at('night'), night ? 1 : 0); gl.uniform1f(meshP.at('kick'), kick)
      const object = (part, m, size, where, draws) => {
        gl.uniform1i(meshP.at('part'), part)
        gl.uniformMatrix3fv(meshP.at('turn'), true, m.flat()); gl.uniform3fv(meshP.at('at'), where); gl.uniform2f(meshP.at('lens'), size, LENS)
        // First the line around it, from the far side of a hull that is a little larger.
        gl.cullFace(gl.FRONT); gl.uniform1f(meshP.at('fat'), 1.8 / unit); draws(1)
        gl.cullFace(gl.BACK); gl.uniform1f(meshP.at('fat'), 0); draws(0)
      }
      const piece = part => hull => { gl.bindVertexArray(part[hull].array); gl.drawArrays(gl.TRIANGLES, 0, part[hull].count) }
      object(1, join(view, laid), MAC, stand([0, 0, 1.04]), piece(parts[0]))
      object(2, join(view, lid), MAC, stand([0, .02, 0]), piece(parts[1]))
      object(0, turn, scale, at, () => { gl.bindVertexArray(horn); gl.drawElements(gl.TRIANGLES, order.length, gl.UNSIGNED_SHORT, 0) })
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, smooth); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat)
      gl.blitFramebuffer(0, 0, side, side, 0, 0, side, side, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)

      gl.viewport(0, 0, W, H); gl.bindVertexArray(empty); printP.use()
      gl.uniform1i(printP.at('mesh'), 0); gl.uniform1i(printP.at('tape'), 1); gl.uniform1i(printP.at('grain'), 2)
      gl.uniform2f(printP.at('size'), W, H); gl.uniform2fv(printP.at('mouth'), mouth)
      for (const [k, v] of Object.entries({px, unit, night: night ? 1 : 0, now: time * BEATS})) gl.uniform1f(printP.at(k), v)
      gl.uniform4fv(printP.at('plate'), box)
      gl.uniform4fv(printP.at('span'), voices.map(v => v.length))
      // A balloon grows out of the mouth, so while it is small it is also near.
      gl.uniform4fv(printP.at('grown'), balloons.map(b => b.grown))
      gl.uniform4fv(printP.at('body'), balloons.flatMap(({middle: [x, y], half: [w, h], grown: g}) => [mouth[0] + (x - mouth[0]) * g, mouth[1] + (y - mouth[1]) * g, Math.max(.5, w * g), Math.max(.5, h * g)]))
      gl.uniform4fv(printP.at('part'), balloons.flatMap(({turn: {from, to}, high, live}) => [from, to - from, high, live ? 1 : 0]))
      gl.uniform2fv(printP.at('slip'), [[2.4, -1.7], [-2, 1.9], [-1, -2.7], [0, 0]].flat().map(v => v / unit)) // The sheet was fed a little crooked.
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
