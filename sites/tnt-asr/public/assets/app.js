// The first screen is finished without this file. Here it learns to do a take: the ground takes
// the colour of the state, the sound is drawn, and its dots fall into the letters. The picture is
// a function of one clock, so a frame costs two draw calls and a handful of numbers.
const root = document.documentElement, $ = selector => document.querySelector(selector)
const first = $('.first'), voice = $('.voice'), said = $('.said'), key = $('.key')
const copyWords = $('[data-copy="#said"]'), note = $('.note'), state = $('.state'), time = $('.time'), next = $('.next')
const calm = matchMedia('(prefers-reduced-motion: reduce)'), dark = matchMedia('(prefers-color-scheme: dark)')
const keep = name => { try { return localStorage.getItem(name) } catch { return null } }

// The mark says it again, from left to right, when somebody points at the name. It always finishes.
const title = $('.name'), voices = [1, 3, 2].map(n => $(`.voices path:nth-of-type(${n})`)), easing = 'cubic-bezier(.45, 0, .2, 1)'
const speak = () => {
  if (root.dataset.motion === 'on' && !title.getAnimations({subtree: true}).length) voices.forEach((path, n) => path.animate([1, .3, 1.05, 1].map((size, i) => ({transform: `scaleY(${size})`, offset: [0, .35, .72, 1][i], easing})), {duration: 1000, delay: n * 100}))
}
for (const event of ['pointerenter', 'focus']) title.addEventListener(event, speak)

// Seconds. A take ends by itself at LAST here, and after 3 minutes in the app.
const SPAN = 4.6, LAST = 4.2, CLOSING = .2, WRITING = .7, FLOOD = .75, NEVER = 1e3
const words = [...said.querySelectorAll('[data-w]')].map(element => {
  const [from, to, at] = element.dataset.w.split(' ').map(Number)
  return {element, from, to, at}
})
const columns = () => Number(getComputedStyle(first).getPropertyValue('--columns'))
const marks = () => [...getComputedStyle(voice, '::before').content].filter(mark => mark > '\u2580' && mark < '\u259f')

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 a; layout(location=1) in vec4 b;
uniform vec4 view; uniform vec3 key, clock; uniform vec3 ink, on, wave, voice;
out vec3 tint; out float size;
float band() { return view.z * 46.; }
bool passed(vec2 p, float since) { float x = clamp(since / ${FLOOD}, 0., 1.); return since > 0. && (1. - (1. - x) * (1. - x)) * (key.z + band()) - band() * .6 > distance(p, key.xy); }
float rest(float row, float half_) { return (17. - 11. * pow(row / half_, 1.6)) / 38.; }
void main() {
  float now = clock.x, stop = clock.y, was = clock.z, seed = b.z, half_ = b.w, r = 0.;
  vec2 p = a.xy; bool fresh = passed(p, now), done = passed(p, now - stop - ${CLOSING + WRITING}); tint = fresh && !done ? on : ink;
  if (half_ < .5) {
    // A dot of a letter. It waits in the sound that carried it, falls, and settles with one small bounce.
    float t = clamp((now - min(b.x, stop + .06) - seed * .16) / .44, 0., 1.);
    if (!fresh) r = b.y < was ? .5 : 0.;
    else if (b.y < stop && t > 0.) {
      float fall = t < .78 ? pow(t / .78, 2.1) : 1. - .035 * sin((t - .78) / .22 * 3.14159);
      p = vec2(mix(a.z, a.x, 1. - pow(1. - t, 2.2)), mix(a.w, a.y, fall));
      tint = mix(wave, tint, smoothstep(.05, .5, t)); r = .5;
    }
  } else {
    // A dot of the sound. It swells when it is heard and gives its weight to the letters.
    float row = a.z, line = row < 1. ? rest(.5, 1.) : 0., still = rest(row, half_);
    if (!fresh) { r = b.y < was ? still : line; tint = voice; }
    else {
      float age = now - b.y; bool heard = b.y < stop;
      float swell = heard && age > 0. ? 1. - exp(-age * 15.) * cos(age * 21.) : 0.;
      float gone = smoothstep(0., .32, now - min(b.x, stop + .06) - seed * .1);
      float full = .64 - .24 * pow(row / half_, 2.) + .1 * sin(now * 34. + p.x * .21 + row) * exp(-max(age, 0.) * 5.);
      r = max(line, mix(full, still, gone) * clamp(half_ * swell - row + .5, 0., 1.));
      tint = done ? voice : wave;
    }
  }
  size = r * view.z * view.w;
  gl_Position = vec4(p.x / view.x * 2. - 1., 1. - p.y / view.y * 2., 0., 1.);
  gl_PointSize = r > 0. ? size * 2. + 2. : 0.;
  if (r <= 0.) gl_Position = vec4(2., 2., 2., 1.);
}`
const FRAGMENT = `#version 300 es
precision highp float; in vec3 tint; in float size; out vec4 result;
void main() { float d = length(gl_PointCoord - .5) * (size * 2. + 2.), k = clamp(size - d + .5, 0., 1.); if (k <= 0.) discard; result = vec4(tint * k, k); }`
const SHEET = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`
// The new colour comes from under the key and spreads as dots that grow until they touch.
const GROUND = `#version 300 es
precision highp float; uniform vec4 view; uniform vec3 key, clock; uniform vec3 ready, take, writing; out vec4 result;
float cover(vec2 p, float since) {
  if (since <= 0.) return 0.;
  float c = view.z * 3., band = view.z * 46., x = min(since / ${FLOOD}, 1.); vec2 cell = (floor(p / c) + .5) * c;
  float k = clamp(((1. - (1. - x) * (1. - x)) * (key.z + band) - distance(cell, key.xy)) / band, 0., 1.);
  return clamp((k * .76 * c - length(p - cell)) * view.w + .5, 0., 1.) * step(.001, k);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x / view.w, view.y - gl_FragCoord.y / view.w); float since = clock.x - clock.y;
  vec3 c = mix(ready, take, cover(p, clock.x)); c = mix(c, writing, cover(p, since)); c = mix(c, ready, cover(p, since - ${CLOSING + WRITING}));
  result = vec4(c, 1.);
}`

// The colours are written once, in style.css, as P3. A canvas that has no P3 gets them in sRGB.
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
const curved = c => c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055
function colour(name, wide) {
  const p3 = getComputedStyle(root).getPropertyValue(`--${name}`).match(/[\d.]+(?=[ )])/g).slice(-3).map(Number)
  if (wide) return p3
  const [r, g, b] = p3.map(linear)
  return [1.2249 * r - .2249 * g, -.042 * r + 1.042 * g, -.0196 * r - .0786 * g + 1.0983 * b].map(c => curved(Math.min(1, Math.max(0, c))))
}

let glass = null // the canvas and what it needs, made once and kept small between takes
function grind() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  canvas.setAttribute('aria-hidden', 'true')
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power'})
  if (!gl) return null
  const wide = 'drawingBufferColorSpace' in gl
  if (wide) gl.drawingBufferColorSpace = 'display-p3'
  const program = (vertex, fragment) => {
    const made = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader); gl.deleteShader(shader)
    }
    gl.linkProgram(made)
    if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(made))
    const at = {}
    for (const name of ['view', 'key', 'clock', 'ready', 'take', 'writing', 'ink', 'on', 'wave', 'voice']) at[name] = gl.getUniformLocation(made, name)
    return {made, at}
  }
  const ground = program(SHEET, GROUND), dots = program(VERTEX, FRAGMENT)
  const plain = gl.createVertexArray(), cloud = gl.createVertexArray()
  gl.bindVertexArray(cloud)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  for (const slot of [0, 1]) { gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, 32, slot * 16) }
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  first.prepend(canvas)
  // The system can take the graphics away. The page then goes back to its resting screen, and the
  // next take starts with a new canvas.
  canvas.addEventListener('webglcontextlost', () => { glass = null; canvas.remove(); if (running) rest() }, {once: true})
  return {canvas, gl, wide, ground, dots, plain, cloud, count: 0}
}

// Where the dots of each letter are, read from the font itself, one pixel in the middle of each dot.
const shapes = new Map()
function learn(text) {
  const fresh = [...new Set(text)].filter(letter => letter.trim() && !shapes.has(letter))
  if (!fresh.length) return
  const canvas = document.createElement('canvas')
  canvas.width = fresh.length * 128; canvas.height = 144
  const pen = canvas.getContext('2d', {willReadFrequently: true})
  pen.font = '100px "TNT Dots"'
  fresh.forEach((letter, n) => pen.fillText(letter, n * 128, 108))
  const {data, width} = pen.getImageData(0, 0, canvas.width, 144)
  fresh.forEach((letter, n) => {
    const spots = []
    for (let row = -8; row < 27; row++) for (let column = 0; column < 32; column++) {
      if (data[((108 - row * 4 - 2) * width + n * 128 + column * 4 + 2) * 4 + 3] > 110) spots.push([column + .5, row + .5])
    }
    shapes.set(letter, spots)
  })
}

function fit() {
  const {canvas, gl, wide} = glass, box = first.getBoundingClientRect(), {width, height} = box
  const d = parseFloat(getComputedStyle(said).fontSize) / 25, across = SPAN / columns()
  const density = Math.min(devicePixelRatio, 2, Math.sqrt(2.8e6 / (width * height)))
  canvas.width = Math.floor(width * density); canvas.height = Math.floor(height * density)
  canvas.style.width = `${width}px`; canvas.style.height = `${height}px`
  gl.viewport(0, 0, canvas.width, canvas.height)

  const out = [], place = voice.getBoundingClientRect(), levels = marks().map(mark => mark.charCodeAt(0) - 0x2580)
  // An empty inline block stands on the baseline, and the middle of the sound is nine dots above that.
  const probe = voice.appendChild(document.createElement('i'))
  probe.style.display = 'inline-block'
  const left = place.left - box.left, middle = probe.getBoundingClientRect().bottom - box.top - 9 * d
  probe.remove()
  levels.forEach((level, column) => {
    const t = (column + .5) * across, word = words.find(word => t >= word.from - .02 && t <= word.to + .02)
    for (let row = .5; row < level; row++) for (const side of [-1, 1]) {
      out.push(left + (column + .5) * d, middle + side * row * d, row, 0, word ? word.at - .44 : t + .7, level > 1 ? t : NEVER * 2, Math.random(), level)
    }
  })
  // The flat line that leads to the sound from the edge of the window.
  for (let column = -Math.ceil(left / d); column < 0; column++) {
    for (const side of [-1, 1]) out.push(left + (column + .5) * d, middle + side * .5 * d, .5, 0, column * across, NEVER * 2, Math.random(), 1)
  }
  learn(said.textContent)
  const range = document.createRange()
  for (const {element, from, to, at} of words) {
    const text = element.firstChild, spots = []
    for (let n = 0; n < text.length; n++) {
      if (!shapes.has(text.data[n])) continue
      range.setStart(text, n); range.setEnd(text, n + 1)
      const letter = range.getBoundingClientRect(), base = (letter.top + letter.bottom) / 2 - box.top + 9.5 * d
      for (const [x, y] of shapes.get(text.data[n])) spots.push([letter.left - box.left + x * d, base - y * d])
    }
    spots.sort((one, other) => one[0] - other[0])
    spots.forEach(([x, y], n) => {
      const column = Math.min(levels.length - 1, Math.floor((from + (to - from) * Math.min(.999, Math.max(0, n / spots.length + (Math.random() - .5) * .2))) / across))
      const row = Math.floor((Math.random() * 2 - 1) * levels[column]) + .5
      out.push(x, y, left + (column + .5) * d, middle + row * d, at - .44, from, Math.random(), 0)
    })
  }
  glass.count = out.length / 8
  gl.bindVertexArray(glass.cloud)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW)

  const cap = key.getBoundingClientRect(), x = press.x ?? cap.left + cap.width / 2 - box.left, y = cap.top + cap.height / 2 - box.top
  const reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
  for (const {made, at} of [glass.ground, glass.dots]) {
    gl.useProgram(made)
    gl.uniform4f(at.view, width, height, d, density)
    gl.uniform3f(at.key, x, y, reach)
    for (const name of ['ready', 'take', 'writing', 'ink', 'on', 'wave', 'voice']) if (at[name]) gl.uniform3fv(at[name], colour(name, wide))
  }
}

let clock = 0, stop = NEVER, was = NEVER, running = false, phase = 'ready', press = {}
let alone = false // the page pressed its own key
function draw() {
  const {gl, ground, dots, plain, cloud, count} = glass
  gl.disable(gl.BLEND)
  gl.useProgram(ground.made); gl.uniform3f(ground.at.clock, clock, stop, was)
  gl.bindVertexArray(plain); gl.drawArrays(gl.TRIANGLES, 0, 3)
  gl.enable(gl.BLEND)
  gl.useProgram(dots.made); gl.uniform3f(dots.at.clock, clock, stop, was)
  gl.bindVertexArray(cloud); gl.drawArrays(gl.POINTS, 0, count)
}

const DEMO = note.textContent, NEXT = {ready: 'press to start', recording: 'press to stop', 'closing mic': '', writing: ''}
function become(name) {
  if (phase === name) return
  phase = name
  root.dataset.state = name
  state.textContent = name
  next.textContent = NEXT[name]
  if (name !== 'recording') time.textContent = ''
  bar()
  if (name === 'ready') tell()
  if (name === 'recording') note.textContent = DEMO
}
// The browser paints its own bar in the colour of the state where it can.
function bar() {
  const ground = `rgb(${colour({ready: 'ready', recording: 'take'}[phase] ?? 'writing').map(c => Math.round(c * 255))})`
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.content = ground
}
function tell() {
  const heard = words.filter(word => word.from < stop).length
  copyWords.style.visibility = heard ? '' : 'hidden'
  note.textContent = !heard ? 'You stopped before the first word. Press Space again and wait a moment.'
    : heard < words.length ? 'You stopped early, so only the first part is here.'
    : 'TNT would have copied this for you by now. This demonstration copies nothing until you ask.'
}

function start() {
  was = stop
  clock = 0; stop = NEVER; running = true
  copyWords.style.visibility = ''
  for (const {element} of words) element.classList.remove('unsaid')
  become('recording')
  // Without motion the result is there at once, and nothing needs to be drawn.
  if (!moves()) { stop = LAST; rest(); return }
  try {
    glass ??= grind()
    if (glass) { fit(); draw(); first.classList.add('playing') }
  } catch (error) { console.warn('The take cannot be drawn here.', error); glass = null }
  if (!glass) { stop = LAST; rest(); return }
  wake()
}
function finish() { if (stop === NEVER) stop = Math.min(clock, LAST) }
// A take that was stopped early leaves a shorter trace.
function trace() {
  const across = SPAN / columns()
  voice.style.removeProperty('--trace')
  if (stop < LAST) voice.style.setProperty('--trace', `"${marks().map((mark, n) => (n + .5) * across < stop ? mark : '\u2581').join('')}"`)
}
function rest() {
  running = alone = false
  cancelAnimationFrame(request); request = 0
  if (stop === NEVER) stop = LAST
  first.classList.remove('playing')
  for (const {element, from} of words) element.classList.toggle('unsaid', from >= stop)
  trace()
  if (glass) glass.canvas.width = glass.canvas.height = 1
  become('ready')
}

// Thirty pictures a second on any screen. The beat keeps its own time, so a refresh rate that is no
// multiple of thirty still gets thirty on average, and after a pause nothing is caught up.
const BEAT = 1000 / 30
let request = 0, last = 0, due = 0, seen = true
const moves = () => root.dataset.motion === 'on'
function wake() { if (running && seen && !document.hidden) request ||= requestAnimationFrame(frame) }
function frame(now) {
  request = 0
  if (!running || !seen || document.hidden) return
  request = requestAnimationFrame(frame)
  if (now < due - 2) return
  due = now - due > BEAT ? now + BEAT : due + BEAT
  const gap = now - last
  last = now
  clock += (gap < 100 ? gap : BEAT) / 1000
  if (stop === NEVER && clock >= LAST) finish()
  const since = clock - stop
  if (since < 0) {
    become('recording')
    const shown = `00:0${clock.toFixed(1)}`
    if (time.textContent !== shown) time.textContent = shown
  } else become(since < CLOSING ? 'closing mic' : since < CLOSING + WRITING ? 'writing' : 'ready')
  if (since > CLOSING + WRITING + FLOOD + .05) rest()
  else draw()
}
new IntersectionObserver(entries => { seen = entries.at(-1).isIntersecting; wake() }).observe(first)
document.addEventListener('visibilitychange', wake)

// The key works like the one in the app: a tap starts and the next tap stops, and a key that is held
// records until it is let go. Enter and assistive tools arrive as a plain click.
let since = 0, began = false, handled = 0, touched = false
function down(x) {
  touched = true
  key.classList.add('down')
  if (phase === 'closing mic' || phase === 'writing') { began = false; return }
  since = performance.now()
  // Somebody who presses just as the page has pressed for itself wanted to start, so the take is theirs now.
  if (alone && clock < 1.2) { alone = false; began = true; return }
  alone = false
  began = phase === 'ready'
  if (began) { voice.style.removeProperty('--trace'); press = {x}; start() } else finish()
}
function up() {
  if (!key.classList.contains('down')) return
  key.classList.remove('down')
  handled = performance.now()
  if (began && handled - since > 350) finish()
}
key.addEventListener('pointerdown', event => { if (event.button === 0) { try { key.setPointerCapture(event.pointerId) } catch {} down(event.clientX - first.getBoundingClientRect().left) } })
key.addEventListener('pointerup', up)
// A thumb that lands on the key to scroll the page did not mean to press it.
key.addEventListener('pointercancel', () => { key.classList.remove('down'); if (began && running && clock < .5) { const none = was === NEVER; stop = was; rest(); if (none) note.textContent = DEMO } })
key.addEventListener('keydown', event => {
  if (event.key === ' ') { event.preventDefault(); if (!event.repeat) down() }
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
})
key.addEventListener('keyup', event => { if (event.key === ' ') { event.preventDefault(); up() } })
key.addEventListener('blur', up)
// The page says "Tap Space", so the space bar works while the first screen is in view and nothing else has the focus.
const loose = event => event.key === ' ' && event.target === document.body && !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
document.addEventListener('keydown', event => {
  if (!loose(event) || scrollY > innerHeight * .25) return
  event.preventDefault()
  if (!event.repeat) down()
})
document.addEventListener('keyup', event => { if (loose(event)) up() })
key.addEventListener('contextmenu', event => event.preventDefault())
key.addEventListener('click', () => { if (performance.now() - handled > 500) { down(); key.classList.remove('down') } })

// Copying happens only when somebody asks for it.
async function copy(text) { try { await navigator.clipboard.writeText(text); return true } catch { return false } }
for (const button of document.querySelectorAll('[data-copy]')) {
  const label = button.textContent
  let timer
  button.addEventListener('click', async () => {
    const source = $(button.dataset.copy), text = source === said ? said.innerText.replace(/\s+/g, ' ').trim() : source.textContent
    button.textContent = await copy(text) ? 'Copied' : 'Couldn’t copy'
    clearTimeout(timer)
    timer = setTimeout(() => { button.textContent = label }, 2000)
  })
}
const toast = $('.toast')
let toasting
document.querySelectorAll('.transcript button').forEach((entry, n) => entry.addEventListener('click', async () => {
  toast.textContent = await copy(entry.lastChild.textContent) ? `Copied #${n + 1} to clipboard.` : 'Clipboard not available.'
  clearTimeout(toasting)
  toasting = setTimeout(() => { toast.textContent = '' }, 3000)
}))

// The two choices of the homepage are followed while the page is open.
function dress() {
  const mode = keep('aa-mode'), night = mode ? mode === 'dark' : dark.matches
  root.dataset.theme = night ? 'night' : 'day'
  root.dataset.motion = keep('aa-motion') === 'off' || calm.matches ? 'off' : 'on'
  bar()
  if (running) moves() && glass ? again() : rest()
}
// A new size or colour empties the canvas, so it is drawn at once.
function again() { fit(); draw() }
dress()
new ResizeObserver(() => { if (running && glass) again() }).observe(first)
for (const query of [dark, calm]) query.addEventListener('change', dress)
addEventListener('storage', dress)
let width = innerWidth
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; if (!running) trace() } })

// The page presses its own key once, so that everybody sees what it does. A tab that was opened in
// the background waits until somebody looks at it.
key.disabled = false
function show() {
  if (document.hidden) { document.addEventListener('visibilitychange', () => setTimeout(show, 1500), {once: true}); return }
  if (touched || !moves() || !seen || scrollY > innerHeight * .25) return
  key.classList.add('down')
  alone = true
  start()
  setTimeout(() => key.classList.remove('down'), 160)
}
document.fonts.load('100px "TNT Dots"', '先a').catch(() => {}).then(() => setTimeout(show, 1500))
