// The page is finished without this file. Here it learns to do a take: the sculpture lies down, and
// while the sentence is spoken, each sheet stands up at its moment. The picture is a function of one
// clock, so nothing is drawn while nothing moves.
import {PAINTS, SHEETS, TONES, build, place} from './scene.js'

const root = document.documentElement, $ = selector => document.querySelector(selector)
const first = $('.first'), stage = $('.scene'), said = $('.said'), key = $('.key')
const copyWords = $('[data-copy="#said"]'), note = $('.note'), state = $('.state'), time = $('.time'), next = $('.next')
const calm = matchMedia('(prefers-reduced-motion: reduce)'), dark = matchMedia('(prefers-color-scheme: dark)')
const keep = name => { try { return localStorage.getItem(name) } catch { return null } }
const moves = () => root.dataset.motion === 'on'

// The mark says it again, from left to right, when somebody points at the name. It always finishes.
const title = $('.name'), voices = [1, 3, 2].map(n => $(`.voices path:nth-of-type(${n})`)), easing = 'cubic-bezier(.45, 0, .2, 1)'
const speak = () => {
  if (moves() && !title.getAnimations({subtree: true}).length) voices.forEach((path, n) => path.animate([1, .3, 1.05, 1].map((size, i) => ({transform: `scaleY(${size})`, offset: [0, .35, .72, 1][i], easing})), {duration: 1000, delay: n * 100}))
}
for (const event of ['pointerenter', 'focus']) title.addEventListener(event, speak)

// Seconds. The voice starts at VOICE and lasts LENGTH. A take ends by itself at LAST here, and after
// 3 minutes in the app. The sheets need FALL to lie down before the clock starts.
const FALL = .32, VOICE = .3, LENGTH = 2.28, LAST = 2.9, CLOSING = .2, WRITING = .4, SETTLE = .5, NEVER = 1e3
const LYING = 1.5 // radians
const words = [...said.querySelectorAll('[data-w]')].map(element => {
  const [from, to, at] = element.dataset.w.split(' ').map(Number)
  return {element, from, to, at}
})

let clock = 0, stop = NEVER, running = false, phase = 'ready', alone = false, waiting = false // alone: the page pressed its own key
const sheets = new Float32Array(SHEETS * 3), before = new Float32Array(SHEETS) // lean, light, height
const clamp = v => Math.min(1, Math.max(0, v))

// How the sheets stand at this moment.
function pose() {
  for (let n = 0; n < SHEETS; n++) {
    const part = n / (SHEETS - 1), since = clock - VOICE - part * LENGTH
    let lean, light = 0
    if (since > 0 && VOICE + part * LENGTH < stop) {
      // It swings up, goes a little too far and comes back.
      lean = LYING * Math.exp(-9 * since) * (Math.cos(7 * since) + 1.1 * Math.sin(7 * since))
      light = Math.exp(-5.5 * since)
    } else {
      const down = clamp((clock + FALL - .14 * (1 - part)) / .44)
      lean = before[n] + (LYING - before[n]) * down * down * (3 - 2 * down)
    }
    sheets[n * 3] = lean; sheets[n * 3 + 1] = light
  }
}
function stand() { for (let n = 0; n < SHEETS; n++) { sheets[n * 3] = VOICE + n / (SHEETS - 1) * LENGTH < stop ? 0 : LYING; sheets[n * 3 + 1] = 0 } }

// ---------------------------------------------------------------- the picture

let scene = null, canvas = null, voice = null, look = null, turn = [0, 0], wanted = [0, 0], broken = 0
function open() {
  if (scene || !voice || broken > 2) return
  canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  try { scene = build(canvas, voice) } catch (error) { console.warn('The sculpture cannot be drawn here.', error); broken = 3 }
  stage.classList.toggle('still', !scene)
  if (!scene) return
  first.prepend(canvas)
  // The system can take the graphics away. A picture takes the place of the sculpture, and a moment
  // later the page tries again with a new canvas.
  canvas.addEventListener('webglcontextlost', () => {
    canvas.remove(); scene = null; broken++
    stage.classList.add('still')
    if (running) { finish(); clock = NEVER }
    setTimeout(() => { open(); wake() }, 1000)
  }, {once: true})
  fit()
}
function fit() {
  if (!scene) return
  const size = first.getBoundingClientRect(), box = stage.getBoundingClientRect()
  const density = Math.min(devicePixelRatio, 2, Math.sqrt(6e6 / (size.width * size.height)))
  const wide = Math.round(size.width * density), high = Math.round(size.height * density)
  if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; canvas.style.width = `${size.width}px`; canvas.style.height = `${size.height}px` }
  look = place(size, {left: box.left - size.left, top: box.top - size.top, width: box.width, height: box.height}, box.width < box.height * 1.12)
  draw()
}
function draw() {
  if (!scene) return
  scene.draw(sheets, {...look, yaw: look.yaw + turn[0], pitch: look.pitch + turn[1]}, PAINTS[root.dataset.theme])
  canvas.classList.add('drawn')
}

// ---------------------------------------------------------------- the take

const DEMO = note.textContent, NEXT = {ready: 'press to talk', recording: 'press to stop', 'closing mic': '', writing: ''}
function become(name) {
  if (phase === name) return
  phase = name
  root.dataset.state = name
  state.textContent = name
  next.textContent = NEXT[name]
  if (name !== 'recording') time.textContent = ''
  if (name === 'ready') tell()
  if (name === 'recording') note.textContent = DEMO
}
function tell() {
  const heard = words.filter(word => word.from < stop).length
  copyWords.style.visibility = heard ? '' : 'hidden'
  note.textContent = !heard ? 'You stopped before the first word. Press Space again and wait a moment.'
    : heard < words.length ? 'You stopped early, so only the first part is here.'
    : 'TNT would have copied this for you by now. This demonstration copies nothing until you ask.'
}
// A word is there once the model has written it, and at the latest when the take is written.
function write(done) { for (const {element, from, at} of words) element.classList.toggle('unsaid', !(from < stop && (done || clock >= at))) }

function start() {
  for (let n = 0; n < SHEETS; n++) before[n] = sheets[n * 3]
  clock = -FALL; stop = NEVER; running = true; waiting = false
  copyWords.style.visibility = 'hidden'
  become('recording')
  // Without motion the result is there at once.
  if (!moves()) { stop = LAST; rest(); return }
  write()
  wake()
}
function finish() { if (stop === NEVER) stop = Math.min(Math.max(clock, 0), LAST) }
function rest() {
  running = alone = false
  if (stop === NEVER) stop = LAST
  stand()
  write(true)
  become('ready')
  copyWords.style.visibility = words[0].from < stop ? '' : 'hidden'
  draw()
}

let request = 0, last = 0, seen = true
const turning = () => Math.abs(wanted[0] - turn[0]) + Math.abs(wanted[1] - turn[1]) > .0008
function wake() { if ((running || turning()) && seen && !document.hidden && !request) { last = performance.now(); request = requestAnimationFrame(frame) } }
function frame(now) {
  request = 0
  if (!seen || document.hidden) return
  // After a pause nothing is caught up.
  const gap = Math.min(.05, Math.max(0, (now - last) / 1000))
  last = now
  const near = 1 - Math.exp(-6 * gap)
  turn = turn.map((v, n) => v + (wanted[n] - v) * near)
  if (running) {
    clock += gap
    if (stop === NEVER && clock >= LAST) finish()
    const since = clock - stop
    if (since < 0) {
      become('recording')
      const shown = `00:0${Math.max(0, clock).toFixed(1)}`
      if (time.textContent !== shown) time.textContent = shown
    } else become(since < CLOSING ? 'closing mic' : since < CLOSING + WRITING ? 'writing' : 'ready')
    write(since > CLOSING + WRITING)
    if (since > CLOSING + WRITING + SETTLE) rest()
    else { pose(); draw() }
  } else draw()
  if (running || turning()) request = requestAnimationFrame(frame)
}
new IntersectionObserver(entries => { seen = entries.at(-1).isIntersecting; wake(); show() }).observe(first)
document.addEventListener('visibilitychange', () => { wake(); show() })

// A mouse turns the sculpture a little, so that one can look between the sheets.
if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
  first.addEventListener('pointermove', event => {
    if (!moves()) return
    wanted = [(.5 - event.clientX / innerWidth) * .3, (event.clientY / innerHeight - .5) * .05]
    wake()
  })
  first.addEventListener('pointerleave', () => { wanted = [0, 0]; wake() })
}

// ---------------------------------------------------------------- the key

// The key works like the one in the app: a tap starts and the next tap stops, and a key that is held
// records until it is let go. Enter and assistive tools arrive as a plain click.
let since = 0, began = false, handled = 0
function down() {
  waiting = false
  key.classList.add('down')
  if (phase === 'closing mic' || phase === 'writing') { began = false; return }
  since = performance.now()
  // Somebody who presses just as the page has pressed for itself wanted to start, so the take is theirs now.
  if (alone && clock < 1.2) { alone = false; began = true; return }
  alone = false
  began = phase === 'ready'
  if (began) start(); else finish()
}
function up() {
  if (!key.classList.contains('down')) return
  key.classList.remove('down')
  handled = performance.now()
  if (began && handled - since > 350) finish()
}
key.addEventListener('pointerdown', event => { if (event.button === 0) { try { key.setPointerCapture(event.pointerId) } catch {} down() } })
key.addEventListener('pointerup', up)
// A thumb that lands on the key to scroll the page did not mean to press it.
key.addEventListener('pointercancel', () => { key.classList.remove('down'); if (began && running && clock < .5) { stop = LAST; rest(); note.textContent = DEMO } })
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
    const source = $(button.dataset.copy), text = source === said ? words.filter(word => !word.element.classList.contains('unsaid')).map(word => word.element.textContent).join(' ') : source.textContent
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
  if (!moves()) { turn = [0, 0]; wanted = [0, 0]; if (running || waiting) { waiting = false; stop = LAST; rest() } }
  draw()
}
for (const query of [dark, calm]) query.addEventListener('change', dress)
addEventListener('storage', dress)

// The page presses its own key once, so that everybody sees what it does. It waits until somebody
// looks at the first screen. Until then the sheets lie on the ground.
function show() {
  if (!waiting || !scene || document.hidden || !seen) return
  waiting = false
  setTimeout(() => {
    if (running || phase !== 'ready' || stop !== NEVER) return
    if (document.hidden || !seen) { waiting = true; return }
    key.classList.add('down')
    alone = true
    start()
    setTimeout(() => key.classList.remove('down'), 160)
  }, 900)
}

key.disabled = false
waiting = moves()
stop = waiting ? NEVER : LAST
if (waiting) { copyWords.style.visibility = 'hidden'; write() }
delete root.dataset.wait
fetch(new URL('voice.bin', import.meta.url)).then(answer => answer.arrayBuffer()).then(bytes => {
  voice = new Uint8Array(bytes)
  for (let n = 0; n < SHEETS; n++) { const loud = Math.max(...voice.subarray(n * TONES, (n + 1) * TONES)) / 255; sheets[n * 3 + 2] = .3 + .7 * Math.min(1, loud * 1.2) }
  if (waiting) sheets.forEach((_, n) => { if (n % 3 === 0) sheets[n] = LYING }); else stand()
  open()
  if (!scene && waiting) { waiting = false; stop = LAST; rest() }
  new ResizeObserver(fit).observe(first)
  show()
}).catch(() => { stage.classList.add('still'); waiting = false; stop = LAST; write(true); copyWords.style.visibility = '' })
