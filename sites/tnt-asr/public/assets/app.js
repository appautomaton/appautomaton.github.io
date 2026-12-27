// The page is finished without this file. Here it learns to do a take: the voice runs through the
// wire, and each word appears when its sound has reached the terminal. The picture is a function of
// one clock, so nothing is drawn while nothing moves.
import {PAINTS, PLACES, build} from './wire.js'

const root = document.documentElement, $ = selector => document.querySelector(selector)
const first = $('.first'), screen = $('.tui'), said = $('.said'), key = $('.key'), note = $('.note')
const state = $('.state'), time = $('.time'), next = $('.next'), does = $('.does')
const calm = matchMedia('(prefers-reduced-motion: reduce)'), dark = matchMedia('(prefers-color-scheme: dark)')
const keep = name => { try { return localStorage.getItem(name) } catch { return null } }
const moves = () => root.dataset.motion === 'on'
const clamp = v => Math.min(1, Math.max(0, v))

// How loud the sentence is, in 128 steps, measured from a voice of macOS by make/voice.py.
const LOUD = '194373a5cfe6ead9b8927a7d95b1b79968464c729fbfd1dfecf8fffffbf3e8dbc9b39b846e5b4d41301c0c06091422313b3c342514080200000000000001081e4c8ac3e8f6f2ddbb926d4f3e4054708ca6bbc9d3d8d6cdc3c4ced9d6ba88543c5081b0ccd4c9b29d9db5d4ebf4f5f0e9ddcdbdaea08d77604f413425170c0400'
  .match(/../g).map(pair => (parseInt(pair, 16) / 255) ** 1.15)
const loud = part => { if (part <= 0 || part >= 1) return 0; const at = part * 127, n = Math.floor(at); return LOUD[n] + (LOUD[n + 1] - LOUD[n]) * (at - n) }

// Seconds. The voice starts at VOICE, lasts LENGTH, and needs LAG to run through the wire, because the
// text of R2T2 is about a second behind. A take ends by itself at LAST here, in the app after 3 minutes.
const VOICE = .25, LENGTH = 2.28, LAG = .95, LAST = 2.75, CLOSING = .2, LEAVE = .55, RETURN = 1.15, NEVER = 1e3
const words = [...said.querySelectorAll('[data-w]')].map(element => ({element, to: Number(element.dataset.w)}))
let clock = NEVER, stop = LAST, running = false, phase = 'ready', alone = false
const heard = () => clamp((stop - VOICE) / LENGTH), arrival = word => VOICE + word.to + LAG
const done = () => Math.max(stop + CLOSING, ...words.filter(word => VOICE + word.to <= stop).map(arrival)) + .1

// ---------------------------------------------------------------- the picture

const ROOM = 110 // The shadow reaches a little further down than the first screen.
let scene = null, canvas = null, view = null, broken = 0
const widths = new Float32Array(PLACES)
function open() {
  if (scene || broken > 2) return
  canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  try { scene = build(canvas) } catch (error) { console.warn('The wire cannot be drawn here.', error); broken = 3 }
  first.classList.toggle('flat', !scene)
  if (!scene) return
  first.prepend(canvas)
  // The system can take the graphics away. A moment later the page tries again with a new canvas.
  canvas.addEventListener('webglcontextlost', () => { canvas.remove(); scene = null; broken++; setTimeout(() => { open(); wake() }, 1000) }, {once: true})
  fit()
}
function fit() {
  if (!scene) return
  const size = {left: first.getBoundingClientRect().left, top: first.getBoundingClientRect().top, width: first.clientWidth, height: first.clientHeight + ROOM}, box = screen.getBoundingClientRect(), line = said.getBoundingClientRect(), phone = innerWidth < 960
  const density = Math.min(devicePixelRatio, 2, Math.sqrt(6e6 / (size.width * size.height)))
  const wide = Math.round(size.width * density), high = Math.round(size.height * density)
  if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; canvas.style.width = `${size.width}px`; canvas.style.height = `${size.height}px` }
  const left = box.left - size.left, top = box.top - size.top
  // On a phone the wire comes in from above.
  const lift = phone ? 88 : 0, port = phone ? [left + box.width - 44, top + 4] : [left + 4, line.top - size.top + 17]
  const reach = port[0] + lift + 60, begin = phone ? lift + 6 : 10, span = Math.min(600, reach - begin - 60)
  view = {size: [size.width, size.height], port, lift, reach, begin, span, tall: phone ? 58 : 116, thick: phone ? 1.05 : 1.35}
  draw()
}
function draw() {
  if (!scene) return
  const {reach, begin, span, tall} = view, now = clock, end = done()
  // At rest the sentence stands in the wire. It leaves into the terminal when a take starts, and
  // comes back when the take is written.
  const leave = clamp((now + LEAVE) / LEAVE), back = clamp((now - end) / RETURN)
  const shift = now < end ? leave * leave * (reach + span) : -((1 - back) ** 3) * (reach + 40)
  const far = heard(), second = LAG / LENGTH / span // how much of the sentence is in one pixel
  for (let n = 0; n < PLACES; n++) {
    const d = n / (PLACES - 1) * reach, along = d - begin
    // The last second that was heard, or a second from the voice that is running through now.
    let part = far - second * (span - along - shift), wide = along + shift > -40 && part < far ? loud(part) : 0
    if (now > 0 && now < end) { part = (now - VOICE - LAG) / LENGTH + second * along; if (part < far) wide = Math.max(wide, loud(part)) }
    // It gets narrow where it goes into the terminal.
    const door = clamp(along / 58)
    widths[n] = wide * tall * door * (2 - door)
  }
  scene.draw({...view, widths}, PAINTS[root.dataset.theme])
  canvas.classList.add('drawn')
}

// ---------------------------------------------------------------- the take

const DEMO = note.textContent, NEXT = {ready: 'Tap to talk', recording: 'Tap to stop', 'closing mic': 'Writing', writing: 'Writing'}
function become(name) {
  if (phase === name) return
  phase = root.dataset.state = name
  state.textContent = name
  next.textContent = NEXT[name]
  does.textContent = name === 'recording' ? 'stop' : 'talk'
  if (name !== 'recording') time.textContent = ''
  if (name === 'recording') note.textContent = DEMO
  if (name === 'ready') {
    const count = words.filter(word => VOICE + word.to <= stop).length
    note.textContent = !count ? 'You stopped before the first word. Tap Space again and wait a moment.'
      : count < words.length ? 'You stopped early, so only the first words are here.'
      : 'TNT would have copied this for you by now. Click the line to copy it here.'
  }
}
function write(all) { for (const word of words) word.element.classList.toggle('unsaid', !(VOICE + word.to <= stop && (all || clock >= arrival(word)))) }
function start() {
  clock = -LEAVE; stop = NEVER; running = true
  become('recording')
  // Without motion the result is there at once.
  if (!moves()) { stop = LAST; rest(); return }
  write()
  wake()
}
function finish() { if (stop === NEVER) stop = Math.min(Math.max(clock, 0), LAST) }
function rest() {
  if (stop === NEVER) stop = LAST
  running = alone = false; clock = NEVER
  write(true); become('ready'); draw()
}

let request = 0, last = 0, seen = true
function wake() { if (running && seen && !document.hidden && !request) { last = performance.now(); request = requestAnimationFrame(frame) } }
function frame(now) {
  request = 0
  if (!running || !seen || document.hidden) return
  // After a pause nothing is caught up.
  clock += Math.min(.05, Math.max(0, (now - last) / 1000)); last = now
  if (stop === NEVER && clock >= LAST) finish()
  if (clock < stop) {
    become('recording')
    const shown = `00:0${Math.max(0, clock).toFixed(1)}`
    if (time.textContent !== shown) time.textContent = shown
  } else become(clock < stop + CLOSING ? 'closing mic' : clock < done() ? 'writing' : 'ready')
  write(clock >= done())
  if (clock >= done() + RETURN) rest()
  else { draw(); request = requestAnimationFrame(frame) }
}
new IntersectionObserver(entries => { seen = entries.at(-1).isIntersecting; wake() }).observe(first)
document.addEventListener('visibilitychange', wake)

// ---------------------------------------------------------------- the key

// The key works like the one in the app: a tap starts and the next tap stops, and a key that is held
// records until it is let go. Enter and assistive tools arrive as a plain click.
let since = 0, began = false, handled = 0, touched = false
function down() {
  touched = true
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
key.addEventListener('contextmenu', event => event.preventDefault())
key.addEventListener('click', () => { if (performance.now() - handled > 500) { down(); key.classList.remove('down') } })
// The page says "Tap Space", so the space bar works while the first screen is in view and nothing else has the focus.
const loose = event => event.key === ' ' && event.target === document.body && !(event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
document.addEventListener('keydown', event => {
  if (!loose(event) || scrollY > innerHeight * .25) return
  event.preventDefault()
  if (!event.repeat) down()
})
document.addEventListener('keyup', event => { if (loose(event)) up() })

// ---------------------------------------------------------------- copying, only when somebody asks

async function copy(text) { try { await navigator.clipboard.writeText(text); return true } catch { return false } }
const commands = $('[data-copy]'), label = commands.textContent
let labelling
commands.addEventListener('click', async () => {
  commands.textContent = await copy($(commands.dataset.copy).textContent) ? 'Copied' : 'Couldn’t copy'
  clearTimeout(labelling); labelling = setTimeout(() => { commands.textContent = label }, 2000)
})
const toast = $('.toast')
let toasting
const tell = async text => { toast.textContent = await copy(text) ? 'Copied to clipboard.' : 'Clipboard not available.'; clearTimeout(toasting); toasting = setTimeout(() => { toast.textContent = '' }, 2600) }
document.querySelectorAll('.transcript button').forEach(entry => entry.addEventListener('click', () => tell(entry.lastChild.textContent)))
said.addEventListener('click', () => { const text = words.filter(word => !word.element.classList.contains('unsaid')).map(word => word.element.textContent).join(' '); if (text && phase === 'ready') tell(text) })

// ---------------------------------------------------------------- the start

// The two choices of the homepage are followed while the page is open.
function dress() {
  const mode = keep('aa-mode'), night = mode ? mode === 'dark' : dark.matches
  root.dataset.theme = night ? 'night' : 'day'
  root.dataset.motion = keep('aa-motion') === 'off' || calm.matches ? 'off' : 'on'
  if (!moves() && running) { stop = LAST; rest() }
  draw()
}
for (const query of [dark, calm]) query.addEventListener('change', dress)
addEventListener('storage', dress)
root.dataset.state = 'ready'
open()
new ResizeObserver(fit).observe(first)
document.fonts.ready.then(fit)

// The page presses its own key once, so that everybody sees what it does. It waits until somebody
// looks at the first screen.
function show() {
  if (touched || !moves() || !scene) return
  if (document.hidden) { document.addEventListener('visibilitychange', () => setTimeout(show, 1200), {once: true}); return }
  if (!seen || scrollY > innerHeight * .25) return
  key.classList.add('down'); alone = true; start()
  setTimeout(() => key.classList.remove('down'), 160)
}
setTimeout(show, 1800)
