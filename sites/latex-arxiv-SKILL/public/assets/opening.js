// The page opens once: the paper is right at the lens and fills the window, then it falls onto the
// desk. The headline is there already and comes to light when the paper leaves the lens. After about
// a second and a half the drawing is gone and everything on the page is ordinary again.
const root = document.documentElement, stage = document.querySelector('.first'), sheet = stage.querySelector('.paper > div'), image = sheet.querySelector('img')
const TALL = 1584 / 1224, TIME = 1500, ACROSS = 40, DOWN = 52, LEAVES = 3

// The staple, the author line and the line that leads to it. They are drawn on every picture of page 1.
export function stamp(pen, wide, ruled = true) {
  const page = image.getBoundingClientRect(), k = wide / page.width, line = sheet.querySelector('.printed'), box = line.getBoundingClientRect(), style = getComputedStyle(line)
  const rule = sheet.querySelector('.rule'), place = rule.getBoundingClientRect()
  if (ruled && place.width) { pen.fillStyle = getComputedStyle(rule).getPropertyValue('--pen'); pen.fillRect(0, (place.top - page.top) * k, (box.left - page.left) * k, place.height * k) }
  pen.save(); pen.translate(wide * .054, wide * .044); pen.rotate(-.733); pen.shadowColor = 'rgb(0 0 0/.4)'; pen.shadowOffsetY = wide * .002; pen.shadowBlur = wide * .003
  const steel = pen.createLinearGradient(0, -wide * .0027, 0, wide * .0027); steel.addColorStop(0, '#f5f6f7'); steel.addColorStop(.55, '#8f959c'); steel.addColorStop(1, '#4a4f56')
  pen.fillStyle = steel; pen.fillRect(-wide * .02, -wide * .0027, wide * .04, wide * .0054); pen.restore()
  pen.fillStyle = getComputedStyle(root).getPropertyValue('--mark'); pen.fillRect((box.left - page.left) * k, (box.top - page.top) * k, box.width * k, box.height * k)
  pen.font = `${parseFloat(style.fontSize) * k}px ${style.fontFamily}`; pen.fillStyle = '#000'; pen.textAlign = 'center'; pen.textBaseline = 'alphabetic'
  const letters = pen.measureText(line.textContent), middle = (box.top + box.bottom) / 2 - page.top + .01 * parseFloat(style.fontSize)
  pen.fillText(line.textContent, wide / 2, middle * k + (letters.fontBoundingBoxAscent - letters.fontBoundingBoxDescent) / 2)
}

// Everything is measured in widths of the paper, from its middle. z is the height above the desk.
const SHAPE = `
uniform vec4 pose; uniform vec3 lean, curl; uniform vec2 rest, eye; uniform float lens, dolly, fan, leaf, size;
const vec2 HALF = vec2(.5, ${(TALL / 2).toFixed(6)});
vec2 spin(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
// The height of a point on the sheet: it leans, it bends over its diagonal, and its free corner hangs behind.
float rise(vec2 q) {
  float d = dot(q, vec2(.6, .8)), far = max(0., d + .12);
  return max(0., pose.z + dot(q, lean.xy) + curl.x * d * d + curl.y * far * far + curl.z * sin(d * 5.2 + 1.1) * far);
}`

const SHEET = `#version 300 es
precision highp float;
uniform vec2 view; uniform vec3 sun; uniform float room; ${SHAPE}
out vec2 at; out float light, high;
void main() {
  int cell = gl_VertexID / 6, k = gl_VertexID % 6;
  vec2 g = vec2(cell % ${ACROSS}, cell / ${ACROSS}) + vec2(k == 1 || k == 2 || k == 4, k == 2 || k == 4 || k == 5);
  // The mesh is a little larger than the sheet, because an edge that is out of focus is wider.
  at = (g / vec2(${ACROSS}, ${DOWN}) - .5) * (1. + 2. * room) + .5;
  vec2 q = (at - .5) * 2. * HALF; const float e = .004;
  float z = rise(q); high = z;
  vec3 n = normalize(vec3(rise(q - vec2(e, 0)) - rise(q + vec2(e, 0)), rise(q - vec2(0, e)) - rise(q + vec2(0, e)), 2. * e));
  n.xy = spin(n.xy, pose.w); light = dot(n, sun) / sun.z;
  // The sheets below turn a little around the staple.
  vec2 pin = vec2(-.446, -.603), p = pin + spin(q - pin, -fan * leaf) + rest * leaf;
  p = pose.xy + spin(p, pose.w); z -= leaf * fan * .25;
  p = eye + (p - eye) * dolly * lens / (lens - z);
  gl_Position = vec4((p * size / view * 2. - 1.) * vec2(1, -1), 0, 1);
}`

const PAINT = `#version 300 es
precision highp float;
in vec2 at; in float light, high; uniform sampler2D page; uniform vec3 sheet, shade; uniform float leaf, ink, lamp, wide;
out vec4 result;
void main() {
  // The lens is focused on the desk, so what is close to it is soft.
  vec3 c = vec3(1.); vec2 d = vec2(1., 1. / 1.294118), in_ = min(at, 1. - at) / d, one = fwidth(at) / d; float far = high * high * .0095 + high * .002;
  if (leaf < .5) {
    if (far * wide < .7) c = texture(page, at, -.5).rgb;
    else {
      float lod = max(0., log2(far * wide * .42)), turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832; c = vec3(0.);
      for (float i = .5; i < 14.; i++) c += textureLod(page, at + d * far * sqrt(i / 14.) * vec2(cos(i * 2.39996 + turn), sin(i * 2.39996 + turn)), lod).rgb;
      c /= 14.;
    }
    c = mix(vec3(1.), c, ink);
  }
  c *= mix(sheet, vec3(1.), smoothstep(.35, .55, c.g - c.b));
  vec2 soft = one * .5 + far * .8, near = smoothstep(-soft, soft, in_); float a = near.x * near.y;
  if (leaf > .5) { vec2 rim = smoothstep(one * 2.2 + far, one * .6, in_); c = mix(c, shade, .2 * max(rim.x, rim.y) + .05); }
  c = mix(shade * .35, c, clamp(light * lamp, .3, 1.));
  result = vec4(c, 1.) * a;
}`

const WALL = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

// The shadow is worked out for every point of the desk: the higher the sheet above it, the softer.
const SHADOW = `#version 300 es
precision highp float;
uniform vec3 shade, sun; uniform float dim, scale, tall; ${SHAPE}
out vec4 result;
float edge(float d, float b) { return smoothstep(-b, b, d); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, tall - gl_FragCoord.y) / scale; p = eye + (p - eye) / dolly;
  float z = pose.z; vec2 q;
  for (int i = 0; i < 4; i++) { q = spin(p + sun.xy / sun.z * z - pose.xy, -pose.w); z = mix(z, rise(clamp(q, -HALF, HALF)), .8); }
  float b = .006 + z * .55, a = edge(HALF.x - abs(q.x), b) * edge(HALF.y - abs(q.y), b) * .62 / (1. + z * .9);
  // Less of the sky is seen near the sheet, on all sides of it.
  q = spin(p - pose.xy, -pose.w); z = rise(clamp(q, -HALF, HALF)); b = z * .8 + .004;
  a = 1. - (1. - a) * (1. - edge(HALF.x - abs(q.x), b) * edge(HALF.y - abs(q.y), b) * .5 * smoothstep(0., .12, z));
  a = 1. - (1. - a) * (1. - dim);
  result = vec4(shade * a, a);
}`

// The curve of a cubic-bezier easing.
function curve(x1, y1, x2, y2) {
  const at = (a, b, t) => ((1 - 3 * b + 3 * a) * t + 3 * b - 6 * a) * t * t + 3 * a * t
  return x => { if (x <= 0) return 0; if (x >= 1) return 1; let lo = 0, hi = 1, t = x; for (let i = 0; i < 24; i++) { at(x1, x2, t) < x ? lo = t : hi = t; t = (lo + hi) / 2 } return at(y1, y2, t) }
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const paint = value => { const pen = document.createElement('canvas').getContext('2d'); pen.fillStyle = value; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255) }

async function open() {
  await Promise.all([image.decode(), document.fonts.load('1em "Bodoni Moda"'), document.fonts.load('italic 1em "Bodoni Moda"')])
  // On a slow connection the cover has gone by itself, and it would be odd to put it back.
  if (!root.classList.contains('opening') || getComputedStyle(stage, '::after').opacity < 1 || scrollY > 8) return
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', {antialias: false, depth: false, powerPreference: 'high-performance'})
  if (!gl) return
  const all = stage.getBoundingClientRect(), box = image.getBoundingClientRect(), k = Math.min(devicePixelRatio, 2, Math.sqrt(6e6 / (all.width * all.height)))
  canvas.width = Math.round(all.width * k); canvas.height = Math.round(all.height * k); canvas.className = 'opening-view'; canvas.ariaHidden = 'true'
  const make = (vertex, fragment) => {
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s) }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'No program')
    const places = {}
    return {program, set: (name, ...v) => gl[`uniform${v.length}f`](places[name] ??= gl.getUniformLocation(program, name), ...v)}
  }
  const paper = make(SHEET, PAINT), shadow = make(WALL, SHADOW)
  const wide = Math.min(2048, Math.round(box.width * k)), page = Object.assign(document.createElement('canvas'), {width: wide, height: Math.round(wide * TALL)}), pen = page.getContext('2d')
  pen.imageSmoothingQuality = 'high'; pen.drawImage(image, 0, 0, page.width, page.height); stamp(pen, wide, false)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page); gl.generateMipmap(gl.TEXTURE_2D)
  for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.viewport(0, 0, canvas.width, canvas.height)

  const style = getComputedStyle(root), white = paint(style.getPropertyValue('--sheet')), dark = paint(style.getPropertyValue('--shade')), night = root.dataset.theme === 'night'
  const w = box.width, eye = [(innerWidth / 2 - all.left) / w, (innerHeight / 2 - all.top) / w], end = [(box.left - all.left) / w + .5, (box.top - all.top) / w + TALL / 2]
  const near = 1.22 * Math.max(innerWidth / w, innerHeight / w / TALL), lens = 2.6, top = lens * (1 - 1 / near), length = Math.hypot(.38, .55, 1), sun = [-.38 / length, -.55 / length, 1 / length]
  const fall = curve(.5, 0, .14, 1), glide = curve(.52, 0, .1, 1), settle = curve(.4, 0, .3, 1), words = [stage.querySelector('h1'), stage.querySelector('.words')]
  const middle = words.map(e => { const b = e.getBoundingClientRect(); e.style.transformOrigin = `${innerWidth / 2 - b.left}px ${innerHeight / 2 - b.top}px`; e.style.willChange = 'transform'; return e })

  function draw(x) {
    const f = fall(x), g = glide(x), air = smooth(0, .26, x) * (1 - fall(Math.min(1, x * 1.04))), tail = smooth(.04, .4, x) * (1 - settle(Math.max(0, (x - .3) / .7))), dolly = 1 + .07 * (1 - g)
    const wave = tail * Math.sin(x * 11) * .5
    const pose = [eye[0] + (end[0] - eye[0]) * g, eye[1] + (end[1] - eye[1]) * g - .05 * air, top * (1 - f), -.2 * air]
    for (const it of [shadow, paper]) {
      gl.useProgram(it.program)
      it.set('pose', ...pose); it.set('lean', .34 * air, .5 * air, 0); it.set('curl', .3 * air, .8 * tail, .14 * wave)
      it.set('rest', 2 / w, 3 / w); it.set('eye', ...eye); it.set('lens', lens); it.set('dolly', dolly); it.set('fan', .032 * tail); it.set('size', w); it.set('sun', ...sun); it.set('shade', ...dark)
    }
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(shadow.program); shadow.set('leaf', 0); shadow.set('dim', .56 * (1 - fall(Math.min(1, x * 1.1)))); shadow.set('scale', k * w); shadow.set('tall', canvas.height); gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.useProgram(paper.program); paper.set('view', all.width, all.height); paper.set('room', .004 + .03 * (1 - f)); paper.set('sheet', ...white); paper.set('ink', smooth(0, .2, x)); paper.set('wide', wide); paper.set('lamp', (night ? .3 + .7 * f : 1) / (1 + .2 * Math.max(air, tail)))
    for (let leaf = LEAVES - 1; leaf >= 0; leaf--) { paper.set('leaf', leaf); gl.drawArrays(gl.TRIANGLES, 0, ACROSS * DOWN * 6) }
    for (const e of middle) e.style.transform = `scale(${dolly})`
  }
  draw(0); stage.append(canvas); root.classList.replace('opening', 'landing')
  await new Promise(done => {
    let start, landed, line
    const step = now => { start ??= now; const x = stage.dataset.page === '1' ? Math.min(1, (now - start) / TIME) : 1; draw(x); if (x > .5 && !landed) { landed = true; root.classList.add('landed') } if (x > .74 && !line) line = sheet.querySelector('.rule').animate({clipPath: ['inset(-2px 100% -2px 0)', 'inset(-2px 0 -2px 0)']}, {duration: 850, easing: 'cubic-bezier(.6,0,.2,1)'}); x < 1 ? requestAnimationFrame(step) : done() }
    requestAnimationFrame(step)
  })
  for (const e of middle) e.style.cssText = ''
  root.classList.remove('landing')
  await canvas.animate({opacity: [1, 0]}, 120).finished
  canvas.remove(); gl.getExtension('WEBGL_lose_context')?.loseContext()
}
if (root.classList.contains('opening')) open().catch(() => {}).finally(() => root.classList.remove('opening', 'landing', 'landed'))
