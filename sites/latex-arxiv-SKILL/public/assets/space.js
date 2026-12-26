// Every source of the two papers hangs on one spiral through time. It starts in 2014 and opens towards
// December 2025, where the two papers are. Threads run along the spiral from each source to the ones it
// builds on, and from the two papers to everything they cite.
// Paper and thread are drawn only while something moves. A thread that is out of focus gets wider and
// fainter, like in a long exposure, so it needs no sorting and no extra pass.
const TALL = 1584 / 1224, STEPS = 128, CLOSE = 1024
// The opening in seconds: the sources, the two papers, their threads, and the end of the camera move.
const FILL = 2.8, LAND = 2.55, SHOOT = 3.3, SWEEP = .65, END = 5.6

const AIR = `// The ground is flat at the edges, so that it meets the rest of the page, and deeper behind the spiral.
vec3 air(vec2 p) { p /= size.xy; float d = length((p - size.zw) * vec2(1.15, 1.)); return mix(deep, ground, smoothstep(.0, .62, d) + smoothstep(.2, .0, min(p.y, 1. - p.y)) * (1. - smoothstep(.0, .62, d))); }`
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D; precision highp sampler2DArray;
uniform mat4 view, lens; uniform vec4 size; uniform vec3 ground, deep, eye, sun; uniform vec2 haze; uniform float focus, blur, clock;
uniform sampler2D papers;
#define TALL ${TALL.toFixed(5)}
// Each paper has four rows: where it is and its size, how it is turned, its state, and its place at rest
// with the length of the spiral up to it.
vec4 row(int i, int n) { return texelFetch(papers, ivec2(i, n), 0); }
vec3 turn(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
// The blur has a limit. Without it, a thread right before the eye would cover the screen many times.
float soft(float z) { return min(blur * abs(1. - focus / z), .011) * size.y; }
float seen(float z) { return exp(-max(0., z - haze.x) * haze.y); }
${AIR}`

const SHEET_VERTEX = HEAD + `
layout(location = 0) in float id;
out vec2 at; out vec3 normal, spot; out float far; flat out vec4 state; flat out float fuzz;
void main() {
  int i = int(id); vec4 place = row(i, 0), q = row(i, 1); state = row(i, 2);
  float z = max(-(view * vec4(place.xyz, 1.)).z, .05); fuzz = soft(z) * (1. - state.y);
  // The sheet is a little larger than the paper, so that its edge can be soft.
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) / vec2(1., 10.) - .5;
  at = p * (1. + (fuzz + 1.5) * 4. * z / (lens[1][1] * size.y * place.w)) + .5;
  // The foot of the paper lifts with the cube of the way down.
  float d = clamp(at.y, 0., 1.), lift = .09;
  normal = turn(q, normalize(vec3(0., 3. * lift * d * d / TALL, 1.)));
  spot = place.xyz + turn(q, vec3(at.x - .5, (.5 - at.y) * TALL, lift * d * d * d) * place.w);
  vec4 e = view * vec4(spot, 1.); far = -e.z; gl_Position = lens * e;
}`

const SHEET_FRAGMENT = HEAD + `
in vec2 at; in vec3 normal, spot; in float far; flat in vec4 state; flat in float fuzz; out vec4 result;
uniform sampler2DArray pages; uniform sampler2D page; uniform vec3 sheet, shade, print, mark; uniform float near;
void main() {
  vec2 edge = min(at, 1. - at) / fwidth(at); float f = .55 + fuzz, a = smoothstep(-f, f, min(edge.x, edge.y)) * state.w;
  if (a < .004) discard;
  vec3 n = normalize(normal), to = normalize(eye - spot); bool front = dot(n, to) > 0.; if (!front) n = -n;
  vec2 p = clamp(vec2(front ? at.x : 1. - at.x, at.y), 0., 1.); float level = log2(1. + fuzz) - .4;
  vec2 ink = state.x == near ? texture(page, p, level).rg : texture(pages, vec3(p, state.x), level).rg;
  if (!front) ink *= .06;
  float light = dot(n, sun);
  ink.r = pow(ink.r, .6);
  vec3 c = mix(shade, sheet, smoothstep(-.2, .68, light)) + sheet * .05 * pow(max(dot(n, normalize(to + sun)), 0.), 24.);
  c = mix(mix(c, mark * (.8 + .2 * smoothstep(-.1, .8, light)), ink.g), print, ink.r * .92);
  // White that fades into blue looks purple, so the far papers get a little green.
  float s = seen(far) * state.z; c *= mix(mix(vec3(1.), vec3(.4, .8, 1.), ground.b), vec3(1.), s);
  result = vec4(mix(air(gl_FragCoord.xy), c, s), a);
  gl_FragDepth = a < .5 ? 1. : gl_FragCoord.z;
}`

const THREAD_VERTEX = HEAD + `
layout(location = 0) in vec4 ends; layout(location = 1) in vec3 b; layout(location = 2) in vec3 c; layout(location = 3) in vec4 life;
uniform vec3 pick; uniform float last;
out float side, wide, power; out vec2 way; flat out float tip, dots;
vec3 A, D;
vec3 knot(float k) { return row(int(clamp(k, 0., last)), 3).xyz; }
float walk(float k) { return mix(row(int(k), 3).w, row(int(min(k + 1., last)), 3).w, fract(k)); }
// A thread between two sources follows the spiral. The further it goes, the deeper it runs inside.
vec3 along(float t) {
  float k = mix(ends.x, ends.y, t), f = min(floor(k), last - 1.), x = k - f;
  vec3 p = knot(f - 1.), q = knot(f), r = knot(f + 1.), s = knot(f + 2.);
  vec3 at = .5 * (2. * q + x * (r - p + x * (2. * p - 5. * q + 4. * r - s + x * (3. * (q - r) + s - p))));
  at.xy *= 1. - ends.w * pow(sin(3.14159 * t), .85);
  return at + mix(A - knot(ends.x), D - knot(ends.y), t) * pow(abs(2. * t - 1.), 4.);
}
// A thread of the two papers leaves along the axis and opens to its source.
vec3 across(float t) { float u = 1. - t; return u * u * (u * A + 3. * t * b) + t * t * (3. * u * c + t * D); }
vec3 curve(float t) { return ends.w > 0. ? along(t) : across(t); }
float lit(float who, out float dotted) {
  dotted = who == ends.y ? 1. : 0.;
  if (who < 0.) return life.w < 2. ? 1. : 0.;
  return who == ends.x || who == ends.y ? 2.4 : life.w < 2. ? .1 : 0.;
}
void main() {
  int i = int(ends.x), j = int(ends.y); vec4 p = row(i, 0), q = row(j, 0);
  A = p.xyz + turn(row(i, 1), vec3(ends.z, .5 * TALL, 0.) * p.w); D = q.xyz + turn(row(j, 1), vec3(0., .49 * TALL, 0.) * q.w);
  float before, after, bright = mix(lit(pick.x, before), lit(pick.y, after), pick.z); dots = pick.z > .5 ? after : before;
  float age = clamp((clock - life.y) / life.z, 0., 1.); tip = 1. - pow(1. - age, 2.4);
  float t = tip * float(gl_VertexID >> 1) / ${STEPS}.;
  side = float(gl_VertexID & 1) * 2. - 1.;
  vec3 w = curve(t), run = curve(min(t + .003, 1.)) - curve(max(t - .003, 0.));
  vec4 e = view * vec4(w, 1.), o = lens * e, o2 = lens * vec4(e.xyz + mat3(view) * run, 1.);
  float z = max(-e.z, .02);
  vec2 dir = (o2.xy / max(o2.w, .02) - o.xy / max(o.w, .02)) * size.xy; dir = length(dir) > 1e-4 ? normalize(dir) : vec2(1., 0.);
  float unit = lens[1][1] * size.y * .5 / z, thick = min(life.x * mix(1.25, .5, t) * unit * (bright > 1. ? 1.5 : 1.), size.y * .003) * (age < 1. ? min(1., (tip - t) * 9. + .12) : 1.), hair = size.y / 1800. * .6;
  float blurred = soft(z) * .5; wide = sqrt(max(thick * thick, hair * hair) + blurred * blurred);
  // Silk: a thread is brightest where it lies across the light.
  vec3 T = normalize(run), H = normalize(normalize(eye - w) + vec3(-.3, .85, .42)); float s = dot(T, H), sheen = .5 + 1.5 * pow(1. - s * s, 14.);
  power = bright * sheen * min(thick, wide) / wide * seen(z) * smoothstep(.35, 1.6, z);
  side *= 1. + 1. / wide; way = vec2(t, ends.w > 0. ? walk(mix(ends.x, ends.y, t)) : t * length(A - D));
  // Where nothing would be seen, the ribbon has no width and costs nothing.
  o.xy += vec2(-dir.y, dir.x) * side * wide * step(.002, power) * step(.3, -e.z) * 5.2 / size.xy * o.w;
  gl_Position = age > 0. && bright > 0. ? o : vec4(2., 2., 2., 1.);
}`

const THREAD_FRAGMENT = HEAD + `
in float side, wide, power; in vec2 way; flat in float tip, dots; out vec4 result;
uniform vec3 thread;
void main() {
  float x = side * 2.6, a = exp(-.5 * x * x) * power;
  if (dots > .5) { float d = abs(fract(way.y * 18.) - .5), w = fwidth(way.y) * 18.; a *= mix(smoothstep(.25 + w, .25 - w, d) * 1.5, .75, smoothstep(.3, .6, w)); }
  // The end that still grows glows.
  a *= 1. + step(tip, .9999) * (1. - smoothstep(.93, 1., tip)) * 14. * exp(-(tip - way.x) * 18.);
  result = vec4(thread * a, 1.);
}`

const LAST_VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

const GROUND_FRAGMENT = HEAD + `
out vec4 result;
void main() { result = vec4(air(gl_FragCoord.xy), 1.); }`

const LAST_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D scene; uniform vec2 whole; uniform float part; uniform vec4 words[2], size; uniform vec3 ground, deep; out vec4 result;
${AIR}
void main() {
  vec2 p = gl_FragCoord.xy; vec3 c = texture(scene, p / whole * part).rgb;
  // Whatever passes behind the words fades.
  for (int i = 0; i < 2; i++) { vec2 d = max(abs(p - words[i].xy) - words[i].zw, 0.); float clear = smoothstep(0., 1., length(d) / (whole.y * .08)); vec3 g = air(p * size.x / whole.x), more = c - g; c = g + mix(more * vec3(.05, .12, .16), more, clear); }
  // Light that is too bright turns white and does not clip.
  c = min(c, .75) + .25 * (1. - exp(-max(c - .75, 0.) * 4.));
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1. / 2.4)) - .055, step(.0031308, c));
  float grain = fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))));
  result = vec4(c + (grain - .5) / 255., 1.);
}`

const {sin, cos, min, max, abs, exp, hypot, round, PI} = Math
const mix = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => min(max(x, a), b), smooth = x => { x = clamp(x); return x * x * (3 - 2 * x) }
const chance = n => { const s = sin(n * 127.1 + 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }
const times = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]
const turned = (x, y, z) => times(times([0, sin(y / 2), 0, cos(y / 2)], [sin(x / 2), 0, 0, cos(x / 2)]), [0, 0, sin(z / 2), cos(z / 2)])
const between = (a, b, t) => { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1, q = a.map((v, i) => mix(v, b[i] * s, t)), l = hypot(...q); return q.map(v => v / l) }
const linear = c => c.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
const rest = () => new Promise(done => setTimeout(done))

// ---------------------------------------------------------------- a page as it looks in print

// The red channel holds the ink and the green one the highlighter.
function typeset(pen, wide, paper, text) {
  const k = wide / 384, high = pen.canvas.height, font = (size, style = '') => { pen.font = `${style} ${size * k}px "Nimbus Roman","Times New Roman",Times,serif` }
  const wrap = (words, room) => { const lines = ['']; for (const w of words.split(' ')) { const longer = lines.at(-1) ? lines.at(-1) + ' ' + w : w; if (lines.at(-1) && pen.measureText(longer).width > room) lines.push(w); else lines[lines.length - 1] = longer } return lines }
  pen.setTransform(1, 0, 0, 1, 0, 0); pen.globalCompositeOperation = 'source-over'; pen.fillStyle = '#000'; pen.fillRect(0, 0, wide, high)
  if (paper.image) {
    pen.drawImage(paper.image, 0, 0, wide, high)
    for (const [how, fill] of [['difference', '#fff'], ['multiply', '#f00']]) { pen.globalCompositeOperation = how; pen.fillStyle = fill; pen.fillRect(0, 0, wide, high) }
    return
  }
  pen.globalCompositeOperation = 'lighter'; pen.textAlign = 'center'; pen.textBaseline = 'alphabetic'
  let size = 35, lines; do { font(size -= 1); lines = wrap(paper.title, 312 * k) } while (lines.length > 6 && size > 24)
  let y = 66 * k; const step = size * 1.1 * k
  for (const line of lines) {
    if (paper.now) { const w = pen.measureText(line).width + 14 * k; pen.fillStyle = '#0f0'; pen.fillRect((wide - w) / 2, y - step * .78, w, step) }
    pen.fillStyle = '#f00'; pen.fillText(line, wide / 2, y); y += step
  }
  font(17, 'italic'); y += 3 * k; pen.fillText(paper.author + ' et al.', wide / 2, y); y += 36 * k
  // Below stands the abstract in two columns, or lines in its place until somebody looks closely.
  font(11.5); pen.textAlign = 'left'
  const room = 150 * k, gap = 13.6 * k, body = text ? wrap(text, room) : null, foot = high - 34 * k
  for (let column = 0, n = 0; column < 2; column++) for (let line = y; line < foot; line += gap, n++) {
    const x = (36 + column * 164) * k
    if (!body) { pen.fillStyle = '#700'; pen.fillRect(x, line - 5 * k, room * (n % 9 === 8 ? .55 : 1), 4.6 * k); continue }
    if (n >= body.length) break
    pen.fillStyle = '#e00'
    const words = body[n].split(' '), spare = n < body.length - 1 ? (room - pen.measureText(body[n].replaceAll(' ', '')).width) / max(words.length - 1, 1) : 0
    let at = x; if (spare > 0 && spare < 22 * k) for (const w of words) { pen.fillText(w, at, line); at += pen.measureText(w).width + spare } else pen.fillText(body[n], x, line)
  }
  // The stamp that arXiv puts in the margin.
  font(15.5); pen.fillStyle = '#900'; pen.textAlign = 'center'; pen.translate(20 * k, high * .56); pen.rotate(-PI / 2); pen.fillText(`arXiv:${paper.id}   ${paper.stamp}`, 0, 0)
}

// ---------------------------------------------------------------- the scene

export async function space({stage, tell, card, live, words, moves, base = new URL('./', import.meta.url)}) {
  const canvas = document.createElement('canvas'), still = () => { canvas.remove(); stage.classList.add('still'); stage.removeAttribute('tabindex') }
  canvas.setAttribute('aria-hidden', 'true')
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false})
  if (!gl) return still()
  const wideColour = matchMedia('(color-gamut:p3)').matches && 'drawingBufferColorSpace' in gl
  if (wideColour) gl.drawingBufferColorSpace = 'display-p3'
  const load = async name => (await fetch(new URL(name, base))).json(), picture = async src => { const image = new Image(); image.src = new URL(src, base); await image.decode(); return image }
  const [data, one, two] = await Promise.all([load('papers.json'), picture('pages/1.webp'), picture('space.review.webp')]).catch(() => [])
  if (!data) return still()

  // ---------------------------------------------------------------- the papers and the threads

  const N = data.papers.length, S = N - 2
  const papers = data.papers.map(([id, title, author, date, of, x, y, z, size, now], i) => ({
    i, id, title, author, date, of, now, size: size / 1e3, at: [x / 1e3, y / 1e3, z / 1e3], image: i < S ? null : i === S ? one : two,
    url: i < S ? `https://arxiv.org/abs/${id}` : new URL(id, base).href, stamp: i < S && new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}),
    cites: i < S ? data.links[i].flat() : [], cited: [], lift: 0, shown: 1, hit: 1e9, lag: 0,
    lean: i < S ? [.2 * sin(i * .33 + 1) + .08 * chance(i), .5 * sin(i * .47) + .12 * chance(i + 40), .12 * sin(i * .39 + 2) + .04 * chance(i + 80)] : [-.04, i > S ? -.12 : .1, i > S ? -.03 : .035], born: !i ? -2 : i < S ? FILL * (i / S) ** .58 : LAND + .16 * (i - S),
  }))
  for (const p of papers) for (const j of p.cites) papers[j].cited.push(p.i)
  papers.forEach((p, i) => { p.walk = i && i < S ? papers[i - 1].walk + hypot(...p.at.map((v, n) => v - papers[i - 1].at[n])) : 0 })
  const threads = []
  const tie = (i, j, b, c, lane, thick, born, took, kind, from = 0) => threads.push(i, j, from, lane, ...b, ...c, thick, born, took, kind)
  // The threads of the two papers. They start side by side along the head of the page.
  for (const p of papers.slice(S)) {
    const mine = papers.slice(0, S).filter(q => q.of & (1 << (p.i - S)))
    mine.forEach((q, k) => {
      const [x, y, z] = p.at, away = z - q.at[2], born = SHOOT + SWEEP * (1 - q.i / S) ** .8 + .08 * (p.i - S), took = .5 + .5 * away / 10
      q.hit = min(q.hit, born + took * .75); p.cites.push(q.i)
      const from = .8 * ((k + .5) / mine.length - .5)
      tie(p.i, q.i, [x * .82 + from * p.size * .6, y * .72 + .16, z - .2 - away * .42], [q.at[0] * .46, q.at[1] * .46, q.at[2] + away * .14], 0, .0042, born, took, 0, from)
    })
  }
  // The threads between sources. The skeleton comes first, because at rest nothing else is drawn.
  const zero = [0, 0, 0]
  for (const kind of [1, 2]) data.links.forEach((row, i) => { for (const j of row[kind - 1]) tie(i, j, zero, zero, .035 + .5 * (abs(i - j) / S) ** .62, .0019, papers[i].born + .7, .5 + 1.5 * abs(i - j) / S, kind) })
  const all = threads.length / 14, plain = all - data.links.reduce((sum, row) => sum + row[1].length, 0)

  // ---------------------------------------------------------------- WebGL

  let groundPass, sheetPass, threadPass, lastPass, places, order, sheetSet, threadSet, target, colour, depth, closeUp, width = 0, height = 0, ready = false
  const state = new Float32Array(N * 16), queue = new Float32Array(N), pen = document.createElement('canvas').getContext('2d', {willReadFrequently: true})
  function program(vertex, fragment) {
    const p = gl.createProgram(), u = {}
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s) }
    gl.linkProgram(p)
    return {p, u, check() { if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error([p, ...gl.getAttachedShaders(p)].map((x, i) => i ? gl.getShaderInfoLog(x) : gl.getProgramInfoLog(x)).join(' ')); for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const {name} = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name) } }}
  }
  const texture = (unit, kind, small, large = gl.LINEAR) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, small], [gl.TEXTURE_MAG_FILTER, large], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(kind, k, v); return t }
  async function build() {
    gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_color_buffer_half_float')
    const parallel = gl.getExtension('KHR_parallel_shader_compile'), sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    const passes = [[LAST_VERTEX, GROUND_FRAGMENT], [SHEET_VERTEX, SHEET_FRAGMENT], [THREAD_VERTEX, THREAD_FRAGMENT], [LAST_VERTEX, LAST_FRAGMENT]].map(pair => program(...pair))
    // The compiler works beside the page, while the pages are set in type.
    const w = matchMedia('(pointer:coarse)').matches ? 288 : 384, h = round(w * TALL)
    texture(1, gl.TEXTURE_2D_ARRAY, gl.LINEAR_MIPMAP_LINEAR); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 9, gl.RG8, w, h, N)
    if (sharp) gl.texParameterf(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
    pen.canvas.width = w; pen.canvas.height = h
    for (const p of papers) { typeset(pen, w, p); gl.activeTexture(gl.TEXTURE1); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, p.i, w, h, 1, gl.RG, gl.UNSIGNED_BYTE, pen.canvas); if (p.i % 10 === 9) await rest() }
    gl.activeTexture(gl.TEXTURE1); gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    texture(3, gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR); gl.texStorage2D(gl.TEXTURE_2D, 11, gl.RG8, CLOSE, round(CLOSE * TALL)); closeUp = -1
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
    while (parallel && !passes.every(({p}) => gl.isContextLost() || gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) await rest()
    for (const pass of passes) pass.check()
    ;[groundPass, sheetPass, threadPass, lastPass] = passes
    places = texture(0, gl.TEXTURE_2D, gl.NEAREST, gl.NEAREST); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, N, 4)
    const list = (parts, stride, each) => { const set = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(set); gl.bindBuffer(gl.ARRAY_BUFFER, b); let offset = 0; parts.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, offset); gl.vertexAttribDivisor(i, 1); offset += n * 4 }); gl.bufferData(gl.ARRAY_BUFFER, each, gl.DYNAMIC_DRAW); return [set, b] }
    ;[sheetSet, order] = list([1], 4, queue); [threadSet] = list([4, 3, 3, 4], 56, new Float32Array(threads))
    target = gl.createFramebuffer(); colour = depth = null; width = 0; fit(); gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('no float target')
    paint(); ready = true
  }
  let k = 1, box = {width: 1, height: 1}, veil = [], margin = 16
  function fit() {
    box = stage.getBoundingClientRect(); if (!box.width) return
    const scale = min(devicePixelRatio, Math.sqrt(6e6 / box.width / box.height)), w = round(box.width * scale), h = round(box.height * scale)
    margin = 16; veil = tell.flatMap(e => { const range = document.createRange(); range.selectNodeContents(e); const all = [...range.getClientRects()], t = {left: min(...all.map(r => r.left)), top: min(...all.map(r => r.top))}; t.width = max(...all.map(r => r.right)) - t.left; t.height = max(...all.map(r => r.bottom)) - t.top; if (t.top + t.height > box.top + 40) margin = max(margin, t.left + t.width - box.left + 24); return [(t.left + t.width / 2 - box.left) * scale, h - (t.top + t.height / 2 - box.top) * scale, t.width / 2 * scale, t.height / 2 * scale] })
    if (w === width && h === height || !target) return
    width = canvas.width = w; height = canvas.height = h
    colour && gl.deleteTexture(colour); depth && gl.deleteRenderbuffer(depth)
    colour = texture(2, gl.TEXTURE_2D, gl.LINEAR); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h)
    depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colour, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
  }
  let ink = {}
  function paint() {
    const dot = document.createElement('canvas').getContext('2d', {willReadFrequently: true, colorSpace: wideColour ? 'display-p3' : 'srgb'}), style = getComputedStyle(stage)
    for (const name of ['ground', 'deep', 'sheet', 'shade', 'print', 'mark', 'thread']) { dot.fillStyle = style.getPropertyValue(`--space-${name}`); dot.fillRect(0, 0, 1, 1); ink[name] = linear([...dot.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255)) }
  }

  // ---------------------------------------------------------------- the camera

  // At rest the view depends on the shape of the window. A wide one sees more of its side, a tall one more of its front.
  const WIDE = {yaw: -.6, pitch: .24, roll: -.14, dist: 7.3, look: [0, -.1, -1.6], lens: 1.02, focus: 5.6, shift: [.17, .005]}, HIGH = {yaw: -.35, pitch: .2, roll: -.1, dist: 9.3, look: [.12, -.12, -1.7], lens: 1.02, focus: 7.4, shift: [0, .015]}
  // The opening starts inside, in front of the oldest source.
  const START = {yaw: .35, pitch: -.12, roll: .42, dist: .4, look: data.papers[0].slice(5, 8).map(v => v / 1e3), lens: 1.1, focus: .4, shift: [0, 0]}
  const blend = (a, b, t) => Object.fromEntries(Object.entries(a).map(([key, v]) => [key, Array.isArray(v) ? v.map((x, i) => mix(x, b[key][i], t)) : mix(v, b[key], t)]))
  let clock = 0, yaw = 0, pitch = 0, dyaw = 0, dpitch = 0
  let eye, right, up, back, view, lens, cam
  function aim() {
    const home = blend(HIGH, WIDE, smooth((box.width / box.height - .7) / .7)), t = clamp(clock / END)
    // One move: it leaves slowly, stays just ahead of the sources, and glides to a stop.
    const e = 1 - (1 - 1.1 * t * t / (t + .1)) ** 3.2
    cam = t < 1 ? {...blend(START, home, e), dist: START.dist * (home.dist / START.dist) ** e, focus: START.focus * (home.focus / START.focus) ** e} : home
    // Turned away from its first side, the spiral moves to the middle, so that both ends stay in the picture.
    const w = (1 - cos(yaw)) / 2; cam.look = cam.look.map((v, i) => mix(v, [0, 0, -3.4][i], w)); cam.dist += 1.6 * w; cam.focus += 1.4 * w; // The words stop at a fixed width. In a wider window the spiral stays next to them.
    cam.shift = [mix(cam.shift[0], .06, w) * min(1, 1500 / box.width), cam.shift[1]]
    cam.yaw += yaw; cam.pitch = clamp(cam.pitch + pitch, -1.2, 1.3)
    const a = cam.yaw, b = cam.pitch, r = cam.roll, f = 1 / Math.tan(cam.lens / 2), n = .05, z = 60
    back = [sin(a) * cos(b), sin(b), cos(a) * cos(b)]; const x = [cos(a), 0, -sin(a)], y = [-sin(a) * sin(b), cos(b), -cos(a) * sin(b)]
    right = x.map((v, i) => v * cos(r) + y[i] * sin(r)); up = y.map((v, i) => v * cos(r) - x[i] * sin(r)); eye = back.map((v, i) => cam.look[i] + v * cam.dist)
    const move = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2])
    view = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, move(right), move(up), move(back), 1]
    lens = [f * box.height / box.width, 0, 0, 0, 0, f, 0, 0, -2 * cam.shift[0], -2 * cam.shift[1], -(z + n) / (z - n), -1, 0, 0, -2 * z * n / (z - n), 0]
  }
  const toView = p => [right, up, back].map(v => v[0] * (p[0] - eye[0]) + v[1] * (p[1] - eye[1]) + v[2] * (p[2] - eye[2]))
  // Where a point is on the stage, in CSS pixels, and how large one unit is there.
  const toStage = p => { const [x, y, z] = toView(p), s = lens[5] * box.height / 2 / -z; return [box.width * (.5 + cam.shift[0]) + x * s, box.height * (.5 - cam.shift[1]) - y * s, s, -z] }

  // ---------------------------------------------------------------- one picture

  let chosen = -1, before = -1, fade = 1
  function place(p) {
    const age = clamp((clock - p.born) / (p.i < S ? 1.15 : 1.35)), e = 1 - (1 - age) ** 3.2, away = 1 - e, [x, y, z] = p.at
    const a = -away * (p.i < S ? 1.5 : .5), r = 1 + away * (p.i < S ? .5 + .5 * p.i / S : 2.2)
    let at = [(x * cos(a) - y * sin(a)) * r, (x * sin(a) + y * cos(a)) * r, z + away * (p.i < S ? .7 + 2.1 * p.i / S : 3.4)]
    // The paper swings when its thread arrives.
    const since = clock - p.hit, swing = since > 0 && since < 3 ? .42 * exp(-2.6 * since) * sin(9 * since) : 0
    let q = times(turned(-cam.pitch * .85, p.lag, 0), turned(p.lean[0] + swing + away * 1.7 * chance(p.i + 7), p.lean[1] - away * 2.4, p.lean[2] + away * .9 * chance(p.i + 3)))
    p.home = at
    if (p.lift > .0005) {
      // It comes towards the reader along the line of sight, and stays inside the window.
      const [sx, sy] = toStage(at), w = lifted(), far = lens[5] * box.height / 2 * p.size / w, h = w * TALL, s = lens[5] * box.height / 2 / far
      const cx = clamp(sx, w / 2 + margin, box.width - w / 2 - 16), cy = clamp(sy, h / 2 + 16, box.height - h / 2 - 20 - (card.offsetHeight || 60)), vx = (cx - box.width * (.5 + cam.shift[0])) / s, vy = (box.height * (.5 - cam.shift[1]) - cy) / s, l = smooth(p.lift)
      at = at.map((v, i) => mix(v, eye[i] + right[i] * vx + up[i] * vy - back[i] * far, l)); q = between(q, times(turned(-cam.pitch, cam.yaw, 0), turned(-.05, .06, -.012)), l)
    }
    p.held = at; p.far = -toView(at)[2]
    state.set([...at, p.size], p.i * 4); state.set(q, (N + p.i) * 4); state.set([p.i, smooth(p.lift), p.shown, clamp(age * 6)], (2 * N + p.i) * 4); state.set([...p.at, p.walk], (3 * N + p.i) * 4)
  }
  const lifted = () => clamp(box.height * .25, 170, 280)
  function draw() {
    aim(); papers.forEach(place)
    papers.map(p => p.i).sort((a, b) => papers[b].far - papers[a].far).forEach((i, n) => { queue[n] = i })
    const w = round(width * k), h = round(height * k)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, places); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, 4, gl.RGBA, gl.FLOAT, state)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w, h); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT)
    const use = ({p, u}) => {
      gl.useProgram(p); gl.uniformMatrix4fv(u.view, false, view); gl.uniformMatrix4fv(u.lens, false, lens); gl.uniform4f(u.size, w, h, .5 + cam.shift[0], .5 + cam.shift[1]); gl.uniform3fv(u.eye, eye); gl.uniform3fv(u.sun, back.map((v, i) => .65 * v + .6 * up[i] - .46 * right[i]))
      gl.uniform2f(u.haze, cam.dist - 1, .075); gl.uniform1f(u.focus, cam.focus); gl.uniform1f(u.blur, .0036); gl.uniform1f(u.clock, clock)
      for (const name in ink) if (u[name]) gl.uniform3fv(u[name], ink[name])
      return u
    }
    // First the ground, then the papers from back to front, then the light of the threads.
    use(groundPass); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND)
    let u = use(sheetPass); gl.uniform1i(u.pages, 1); gl.uniform1i(u.page, 3); gl.uniform1f(u.near, closeUp)
    gl.bindVertexArray(sheetSet); gl.bindBuffer(gl.ARRAY_BUFFER, order); gl.bufferSubData(gl.ARRAY_BUFFER, 0, queue)
    gl.depthFunc(gl.ALWAYS); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 22, N)
    u = use(threadPass); gl.uniform3f(u.pick, before, chosen, smooth(fade)); gl.uniform1f(u.last, S - 1)
    gl.bindVertexArray(threadSet); gl.depthFunc(gl.LESS); gl.depthMask(false); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * STEPS + 2, chosen < 0 && (before < 0 || fade === 1) ? plain : all)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST)
    gl.useProgram(lastPass.p); u = lastPass.u; gl.uniform1i(u.scene, 2); gl.uniform2f(u.whole, width, height); gl.uniform1f(u.part, k); gl.uniform4fv(u['words[0]'], veil); gl.uniform4f(u.size, w, h, .5 + cam.shift[0], .5 + cam.shift[1]); gl.uniform3fv(u.ground, ink.ground); gl.uniform3fv(u.deep, ink.deep); gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  // ---------------------------------------------------------------- time passes only while something moves

  let frame = 0, then = 0, visible = false, played = false, slow = 0, pace = 1, held = false, abstracts
  const wake = () => { if (ready && visible && !frame) { frame = requestAnimationFrame(step) } }
  const towards = (from, to, rate, dt) => abs(to - from) < .0008 ? to : mix(from, to, 1 - exp(-rate * dt))
  function step(now) {
    const gap = then ? now - then : 16, dt = min(gap / 1e3, .05); frame = 0; then = now
    const calm = !moves(); let busy = false
    if (played && clock < END) { clock = calm ? END + 9 : clock + dt; if (clock >= END) clock = END + 9; busy = !calm }
    if (!held && (abs(dyaw) > .003 || abs(dpitch) > .003)) { yaw += dyaw * dt; pitch += dpitch * dt; dyaw *= exp(-2.4 * dt); dpitch *= exp(-4 * dt); busy = true }
    pitch = clamp(pitch, -.9, .9)
    if (fade < 1) { fade = calm ? 1 : min(1, fade + dt * 4.5); if (fade === 1) before = chosen; busy = true }
    aim()
    const near = chosen < 0 ? null : new Set([chosen, ...papers[chosen].cites, ...papers[chosen].cited, ...papers.slice(S).filter(p => p.cites.includes(chosen)).map(p => p.i)])
    for (const p of papers) {
      const lift = p.i === chosen ? 1 : 0, shown = !near || near.has(p.i) ? 1 : .2, was = p.lift + p.shown + p.lag
      // The papers turn with the reader, and each one takes its own time.
      if (calm) { p.lift = lift; p.shown = shown; p.lag = cam.yaw } else { p.lift = towards(p.lift, lift, 9, dt); p.shown = towards(p.shown, shown, 9, dt); p.lag = clock < END ? cam.yaw : towards(p.lag, cam.yaw, 7 + 4 * chance(p.i + 11), dt) }
      if (p.lift + p.shown + p.lag !== was) busy = true
    }
    // When the pictures come too slowly, they get coarser while something moves. The last one is always sharp.
    if (busy && gap < 200) { slow = mix(slow, gap, .15); if (slow > 24 && pace > .55) { pace *= .85; slow = 16 } }
    k = busy ? pace : 1
    draw(); label()
    if (busy) wake(); else then = 0
  }

  // ---------------------------------------------------------------- pointing at a paper

  function label() {
    if (chosen < 0) return
    const [x, y, s] = toStage(papers[chosen].held), h = papers[chosen].size * TALL * s
    card.style.translate = `${round(clamp(x - card.offsetWidth / 2, margin - 4, box.width - card.offsetWidth - 12))}px ${round(min(y + h / 2 + 12, box.height - card.offsetHeight - 8))}px`
  }
  function choose(i, aloud) {
    if (i === chosen || !ready) return
    before = fade < .5 ? before : chosen; chosen = i; fade = 0
    if (i < 0) { card.hidden = true; live.textContent = ''; return wake() }
    const p = papers[i], text = words(p, i >= S)
    card.href = p.url; card.replaceChildren(...text.lines.map(([kind, line]) => { const e = document.createElement(kind); e.innerHTML = line; return e })); card.hidden = false
    if (aloud) live.textContent = text.aloud
    close(p); wake()
  }
  // The paper that is close is set again, larger and with its real abstract.
  async function close(p) {
    abstracts ??= load('abstracts.json').catch(() => { abstracts = null; return [] })
    const text = p.image ? '' : (await abstracts)[p.i]
    if (chosen !== p.i || closeUp === p.i || gl.isContextLost()) return
    pen.canvas.width = CLOSE; pen.canvas.height = round(CLOSE * TALL); typeset(pen, CLOSE, p, text)
    gl.activeTexture(gl.TEXTURE3); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CLOSE, pen.canvas.height, gl.RG, gl.UNSIGNED_BYTE, pen.canvas); gl.generateMipmap(gl.TEXTURE_2D); closeUp = p.i; wake()
  }
  // The paper under the pointer. The one that is held close stays, as long as no other lies there.
  function under(event, slack = 3) {
    const x = event.clientX - box.left, y = event.clientY - box.top; let found = -1, best = 1e9
    for (const p of papers) { const [px, py, s, far] = toStage(p.home); if (far > .3 && far < best && abs(x - px) < p.size * s / 2 + slack && abs(y - py) < p.size * TALL * s / 2 + slack) { best = far; found = p.i } }
    if (chosen >= 0 && found !== chosen) { const [px, py, s] = toStage(papers[chosen].held), w = papers[chosen].size * s / 2; if (abs(x - px) < w && abs(y - py) < w * TALL && (found < 0 || event.pointerType !== 'mouse')) return chosen }
    return found
  }
  const open = event => card.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey}))
  let press = null
  stage.addEventListener('pointerdown', event => { if (event.button || !ready || event.target.closest('a')) return; box = stage.getBoundingClientRect(); press = {x: event.clientX, y: event.clientY, t: event.timeStamp, moved: false}; dyaw = dpitch = 0 })
  stage.addEventListener('pointermove', event => {
    if (!ready || clock < END) return
    box = stage.getBoundingClientRect()
    if (!press) { if (event.pointerType === 'mouse' && !event.target.closest('a')) choose(under(event)); return }
    const dx = event.clientX - press.x, dy = event.clientY - press.y
    if (!press.moved && hypot(dx, dy) < 5) return
    if (!press.moved) { press.moved = held = true; stage.setPointerCapture(event.pointerId); stage.classList.add('held'); choose(-1) }
    const dt = max(event.timeStamp - press.t, 1) / 1e3, turn = dx * 3.4 / max(box.width, 700), tip = event.pointerType === 'mouse' ? dy * 1.6 / box.height : 0
    yaw -= turn; pitch += tip; dyaw = mix(dyaw, -turn / dt, .4); dpitch = mix(dpitch, tip / dt, .4)
    Object.assign(press, {x: event.clientX, y: event.clientY, t: event.timeStamp}); wake()
  })
  const release = event => {
    if (!press) return
    const {moved, t} = press; press = null; held = false; stage.classList.remove('held')
    if (moved) { if (!moves() || event.timeStamp - t > 90) dyaw = dpitch = 0; return wake() }
    if (event.type !== 'pointerup' || clock < END) return
    const i = under(event, event.pointerType === 'mouse' ? 3 : 12)
    if (i >= 0 && i === chosen) open(event); else choose(i)
  }
  stage.addEventListener('pointerup', release); stage.addEventListener('pointercancel', release)
  stage.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse' && !press && !stage.matches(':focus-visible')) choose(-1) })
  // The arrow keys go back and forth in time. Up and down go to the next turn of the spiral.
  stage.addEventListener('keydown', event => {
    const go = {ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'in', ArrowUp: 'out'}[event.key]
    if (event.key === 'Escape') return choose(-1)
    if (event.key === 'Enter' && chosen >= 0 && event.target === stage) return open(event)
    if (!go || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault(); if (clock < END) finish()
    if (chosen < 0) return choose(N - 2, true)
    let next = chosen + go
    if (typeof go === 'string') {
      const [x, y] = papers[chosen].at, angle = Math.atan2(y, x), apart = p => { const d = abs(Math.atan2(p.at[1], p.at[0]) - angle); return min(d, 2 * PI - d) }
      const turn = papers.slice(0, S).filter(p => go === 'out' ? p.i > chosen + 4 : p.i < chosen - 4).sort((a, b) => abs(a.i - chosen) - abs(b.i - chosen)).slice(0, 34)
      next = turn.sort((a, b) => apart(a) - apart(b))[0]?.i ?? chosen
    }
    choose(clamp(next, 0, N - 1), true)
  })
  stage.addEventListener('blur', () => { if (!stage.matches(':hover')) choose(-1) })

  // ---------------------------------------------------------------- when it runs

  const finish = () => { played = true; clock = END + 9; wake() }
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); ready = false; cancelAnimationFrame(frame); frame = 0 })
  canvas.addEventListener('webglcontextrestored', () => build().then(wake, still))
  // A new size empties the canvas, so it is drawn again at once.
  new ResizeObserver(() => { if (ready) { fit(); if (visible) { draw(); label(); wake() } } }).observe(stage)
  new MutationObserver(() => { if (ready) { paint(); wake() } }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-motion']})
  new IntersectionObserver(entries => {
    const e = entries.at(-1); visible = e.isIntersecting
    if (!visible) { cancelAnimationFrame(frame); frame = 0; then = 0 }
    if (e.intersectionRatio > .45 && !played) { played = true; if (!moves()) clock = END + 9 }
    if (ready && visible) fit()
    wake()
  }, {threshold: [0, .46]}).observe(stage)
  try { stage.prepend(canvas); await build() } catch (error) { console.warn(error); return still() }
  wake()
  return {
    // Shows the paper with this arXiv id, for a link from the text.
    show(id) { const p = papers.find(p => p.id === id); if (p) { finish(); choose(p.i, true) } },
    // For the still picture and for tests: jumps to a moment of the opening.
    seek(time, turn = 0) { visible = played = true; cancelAnimationFrame(frame); frame = 0; clock = time; yaw = turn; aim(); for (const p of papers) p.lag = cam.yaw; fit(); draw(); return canvas },
  }
}
