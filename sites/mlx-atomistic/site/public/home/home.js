import {createScene} from './water.js'

const stage = document.querySelector('.stage')
const canvas = stage.querySelector('canvas')
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const night = matchMedia('(prefers-color-scheme: dark)')

const switcher = document.querySelector('.theme')
let repaint = () => {}
function setTheme() {
  const theme = localStorage.getItem('starlight-theme') || (night.matches ? 'dark' : 'light')
  document.documentElement.dataset.theme = theme
  switcher.textContent = theme === 'dark' ? 'Use light colours' : 'Use dark colours'
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor
  repaint()
}
setTheme()
night.addEventListener('change', setTheme)
switcher.addEventListener('click', () => {
  localStorage.setItem('starlight-theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
  setTheme()
})
switcher.hidden = false

for (const button of document.querySelectorAll('.copy')) {
  button.hidden = false
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.parentElement.querySelector('code').textContent)
    button.textContent = 'Copied'
    setTimeout(() => { button.textContent = 'Copy' }, 2000)
  })
}

const probe = document.createElement('canvas').getContext('2d', {willReadFrequently: true, colorSpace: 'display-p3'})
function colour(name) {
  switcher.style.color = `var(--${name})`
  probe.fillStyle = getComputedStyle(switcher).color
  switcher.style.color = ''
  probe.fillRect(0, 0, 1, 1)
  return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => value / 255)
}
const readPalette = () => ({
  ground: colour('ground'),
  glow: colour('glow'),
  ramp: ['water', 'mist', 'protein', 'sheen'].flatMap(name => [1, 2, 3, 4].map(step => colour(`${name}-${step}`)))
})

// The still shapes, all at one scale. For each element: radius, how much lighter, and
// whether it takes its colour from the water at 0 or from the protein at 1.
const SPECIMENS = {
  water: {turn: [.2, .3], span: 21, look: {O: [1.45, .02, 0], H: [1.02, .3, 0]}},
  silicon: {turn: [.09, .86], span: 21, look: {Si: [1.22, 0, 1]}},
  molecule: {turn: [-.3, .2], span: 21, look: {C: [1.7, -.12, 1], H: [1.15, .3, 0], N: [1.6, .22, 1], O: [1.55, .3, 1], Cl: [1.8, .38, 1]}},
  chignolin: {turn: [-.2, .3], span: 21, look: {C: [1.75, 0, 1], N: [1.6, .05, 1], O: [1.55, -.05, 1]}}
}

// Where the text is, in the coordinates of the canvas. Water keeps out of these rooms.
function dryRooms() {
  const frame = canvas.getBoundingClientRect()
  return [...stage.querySelectorAll('[data-dry]')].map(element => {
    const pad = Number(element.dataset.dry), range = document.createRange()
    range.selectNodeContents(element)
    const boxes = [...range.getClientRects()]
    const left = Math.min(...boxes.map(box => box.left)), top = Math.min(...boxes.map(box => box.top))
    const right = Math.max(...boxes.map(box => box.right)), bottom = Math.max(...boxes.map(box => box.bottom))
    return [left - frame.left - pad, top - frame.top - pad, right - left + pad * 2, bottom - top + pad * 2]
  })
}

async function start() {
  const [scene, shapes] = await Promise.all([
    createScene(canvas, new URL('protein.bin.gz', import.meta.url)),
    fetch(new URL('specimens.json', import.meta.url)).then(response => response.json())
  ])
  const plates = [...document.querySelectorAll('canvas[data-shape]')]
  let palette = readPalette(), rooms, layout, visible = true
  let tilt = .9, spin = .3, turning = [0, 0], held = null, dragged = false, touch = [0, 0, 0], wanted = 0
  let painted = '', time = 0, energy = still ? 0 : 1, gather = still ? 1 : 0, last = 0, due = 0, request = 0

  function arrange() {
    // The words stop at 1200 pixels. In a wider window the protein stays next to them.
    const wide = canvas.clientWidth, high = canvas.clientHeight, page = Math.min(wide, 1400)
    layout = wide < 820
      ? {centre: [wide * .56, high - Math.min(wide * .56, 290)], scale: Math.min(wide / 52, 10), open: [.2, -.98]}
      : {centre: [wide / 2 + page * .255, high * .5], scale: Math.min(page / 106, high / 57), open: [.58, -.815]}
    rooms = dryRooms()
  }

  function paintPlates() {
    const key = plates.map(plate => plate.clientWidth).join()
    if (key === painted) return
    painted = key
    scene.fit()
    for (const plate of plates) {
      plate.width = plate.height = Math.round(plate.clientWidth * 2)
      scene.portrait(plate, shapes[plate.dataset.shape], SPECIMENS[plate.dataset.shape], palette)
    }
  }

  // Calm water gets thirty pictures a second on any screen, and a hand that turns the protein sixty.
  // The beat keeps its own time, so that other refresh rates get as many on average. A screen
  // is never exact, so a picture may come two milliseconds early.
  const early = 2
  function frame(now) {
    if (!visible || document.hidden) { request = last = 0; return }
    const beat = 1000 / (dragged ? 60 : 30)
    if (now < due - early) { request = requestAnimationFrame(frame); return }
    due = now - due > beat ? now + beat : due + beat
    const gap = last ? now - last : 0, passed = (gap < 100 ? gap : beat) / 1000
    last = now
    time += passed * energy * 1.5
    energy *= Math.exp(-passed / 4)
    gather += (1 - gather) * (1 - Math.exp(-passed * 2.2))
    touch[2] += (wanted - touch[2]) * (1 - Math.exp(-passed * 7))
    // A hand that holds still stops the turn. A hand that lets go passes it on.
    if (!dragged) turning = turning.map(value => value * Math.exp(-passed * (held ? 12 : 4)))
    if (!held) {
      spin += turning[0] * passed
      tilt = Math.max(-1.3, Math.min(1.3, tilt + turning[1] * passed))
    }
    dragged = false
    paintPlates()
    scene.draw({time, tilt, spin, gather, touch, palette, dry: rooms, ...layout})
    // Once everything has come to rest the page draws nothing at all.
    const moving = energy > .03 || 1 - gather > .002 || Math.abs(touch[2] - wanted) > .01 || Math.hypot(...turning) > .01
    request = moving && visible && !document.hidden ? requestAnimationFrame(frame) : 0
    if (!request) last = 0
  }
  const wake = () => { if (!request && visible && !document.hidden) request = requestAnimationFrame(frame) }
  const stir = amount => { if (!still) energy = Math.max(energy, amount) }

  new ResizeObserver(() => { arrange(); wake() }).observe(canvas)
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake() }).observe(canvas)
  document.addEventListener('visibilitychange', wake)
  document.fonts.ready.then(() => { arrange(); wake() })
  repaint = () => { palette = readPalette(); painted = ''; arrange(); wake() }

  const local = event => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top] }
  stage.addEventListener('pointermove', event => {
    if (held) {
      const step = [(event.clientX - held[0]) * .012, (event.clientY - held[1]) * .012]
      const seconds = Math.max((event.timeStamp - held[2]) / 1000, .008)
      spin += step[0]
      tilt = Math.max(-1.3, Math.min(1.3, tilt + step[1]))
      turning = step.map(value => Math.max(-3, Math.min(3, value / seconds / 2)))
      held = [event.clientX, event.clientY, event.timeStamp]
      dragged = true
      due = Math.min(due, last + 1000 / 60 + early)
    } else if (event.pointerType === 'mouse' && !still) {
      [touch[0], touch[1]] = local(event)
      wanted = 1
    }
    stir(.55)
    wake()
  })
  stage.addEventListener('pointerleave', () => { wanted = 0; wake() })
  canvas.addEventListener('pointerdown', event => {
    held = [event.clientX, event.clientY, event.timeStamp]
    turning = [0, 0]
    wanted = 0
    canvas.setPointerCapture(event.pointerId)
    wake()
  })
  for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { held = null; if (still) turning = [0, 0]; wake() })

  arrange()
  wake()
}

start().catch(error => {
  console.warn('The page works without the drawings.', error)
  for (const plate of document.querySelectorAll('canvas[data-shape]')) plate.hidden = true
})
