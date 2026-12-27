// The page is complete without this file. Here the recording gets its picture: what a voice says leaves
// the megaphone as a speech balloon in the ink of that voice, and the words stand in it as they are heard.
// The picture is a function of the place in the recording, so nothing is drawn while nothing moves.
import {build, listen, soft} from './scene.js'

const root = document.documentElement, $ = selector => document.querySelector(selector), $$ = selector => [...document.querySelectorAll(selector)]
const first = $('.first'), stage = $('.stage'), line = $('.line'), mac = $('.mac'), says = $$('.say'), score = $('.score')
const audio = $('#talk'), play = $('.play'), tape = $('.tape'), seek = $('#seek'), at = $('#at'), told = $$('.told li')
const calm = matchMedia('(prefers-reduced-motion: reduce)'), dark = matchMedia('(prefers-color-scheme: dark)')
const keep = name => { try { return localStorage.getItem(name) } catch { return null } }
const moves = () => root.dataset.motion === 'on'
const clamp = v => Math.min(1, Math.max(0, v))
// A balloon that is blown up goes a little too far and comes back.
const blow = v => { const t = clamp(v) - 1; return v <= 0 ? 0 : 1 + 2.1 * t ** 3 + 1.1 * t ** 2 }

// ---------------------------------------------------------------- copying

for (const copy of $$('[data-copy]')) {
  let labelling
  copy.hidden = false
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($(copy.dataset.copy).textContent); copy.textContent = 'Copied' } catch { copy.textContent = 'Couldn’t copy' }
    clearTimeout(labelling); labelling = setTimeout(() => { copy.textContent = 'Copy' }, 2000)
  })
}

const get = async (url, kind) => { const answer = await fetch(url); if (!answer.ok) throw new Error(url); return answer[kind]() }
const [json, raw] = await Promise.all([get(new URL('talk.json', import.meta.url), 'json'), get(new URL('megaphone.bin', import.meta.url), 'arrayBuffer')])
  .catch(error => { still(); throw error })
const talk = listen(json), {spans, seconds} = talk

// ---------------------------------------------------------------- the words

// The transcript is in the page. Here each of its words learns when it is heard.
const lines = told.map((item, turn) => {
  const words = item.textContent.split(' ').map((text, i) => ({text, from: talk.lines[turn][i][1] / 100, small: document.createElement('span'), large: document.createElement('span')}))
  item.replaceChildren(...words.flatMap(({text, small}, i) => { small.textContent = text; return i ? [' ', small] : [small] }))
  return words
})
let shown = -1
function open(turn) {
  if (turn === shown) return
  shown = turn
  line.className = `line ${told[turn].className}`
  line.replaceChildren(...lines[turn].flatMap(({text, large}, i) => { large.textContent = text; return i ? [' ', large] : [large] }))
}

// ---------------------------------------------------------------- the picture

const TOP = 76, BELOW = 90, GONE = {middle: [0, 0], half: [1, 1], grown: 0, turn: spans[0], high: 0, live: false}
let scene = null, canvas = null, broken = 0, view = null, rects = [], big = []
// resting goes from 0 to 1 as the four short sentences come back. arrival counts the seconds since they first came.
let clock = 0, resting = 1, arrival = moves() && !document.hidden ? 0 : 9
function begin() {
  if (scene) return
  if (broken > 2) return still()
  canvas = document.createElement('canvas')
  try { scene = build(canvas, talk, raw) } catch (error) { console.warn('The print cannot be drawn here.', error); broken = 3; return still() }
  first.prepend(canvas)
  // The system can take the graphics away. A moment later the page tries again with a new canvas.
  canvas.addEventListener('webglcontextlost', () => { canvas.remove(); scene = null; broken++; setTimeout(() => { begin(); wake() }, 1000) }, {once: true})
  fit()
}
// Where nothing can be printed, a picture of the print takes its place.
function still() {
  const picture = $('img.still') ?? document.createElement('img')
  picture.className = 'still'; picture.alt = ''; picture.src = new URL(`still-${root.dataset.theme}.webp`, import.meta.url)
  stage.prepend(picture)
}
function fit() {
  if (!scene) return
  const box = first.getBoundingClientRect(), frame = stage.getBoundingClientRect(), width = first.clientWidth, height = Math.round(frame.bottom - box.top) + TOP + BELOW
  const density = Math.min(devicePixelRatio, 2, Math.sqrt(6.5e6 / (width * height)))
  const wide = Math.round(width * density), high = Math.round(height * density)
  if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; canvas.style.width = `${width}px`; canvas.style.height = `${height}px` }
  // The stage is always the same number of units wide, so the whole picture grows and shrinks with it.
  const unit = frame.width / Number(getComputedStyle(stage).getPropertyValue('--across'))
  const place = (r, pad) => ({middle: [(r.left + r.width / 2 - box.left - width / 2) / unit, (height / 2 - (r.top + r.height / 2 - box.top + TOP)) / unit], half: [r.width / 2 / unit + pad[0], r.height / 2 / unit + pad[1]]})
  rects = says.map(element => place(element.getBoundingClientRect(), [14, 11]))
  big = lines.map((_, turn) => {
    open(turn)
    const range = document.createRange(); range.selectNodeContents(line)
    return place(range.getBoundingClientRect(), [17, 14])
  })
  shown = -1
  view = {unit, density, spot: [...place(mac.getBoundingClientRect(), [0, 0]).middle, 0]}
  draw()
}
function draw() {
  const now = clock, turn = Math.max(0, spans.findLastIndex(span => now >= span.start - .3))
  open(turn)
  const span = spans[turn], after = spans[turn + 1]?.start ?? 1e3
  const talking = 1 - soft(resting * 2)
  // Without motion a balloon is simply there while somebody talks.
  const fixed = !moves(), grown = fixed ? Number(talking > 0 && now > span.start - .3 && now < after - .3) : blow((now - span.start + .3) / .42) * (1 - soft((now - after + .5) / .2)) * talking
  if (scene) {
    const balloons = rects.map(({middle, half}, voice) => {
      if (resting < .5 || voice === span.voice && grown > 0) return voice === span.voice ? {...big[turn], grown, turn: span, high: [20, 14, 30, 22][voice], live: !fixed} : {...GONE, turn: spans[voice]}
      const own = blow((arrival - .25 - voice * .2) / .5)
      return {middle, half, grown: Math.min(own, blow(resting * 2 - 1)), turn: spans[voice], high: [14, 15, 26, 15][voice], live: false}
    })
    const loud = fixed ? 0 : resting < .5 ? talk.volume(now) : arrival < 1.6 ? Math.sin(clamp((arrival - .2) / 1.2) * Math.PI) * .7 : 0
    scene.draw(view, {time: now, kick: loud, night: root.dataset.theme === 'night', balloons})
    canvas.classList.add('drawn')
  }
  score.classList.toggle('talking', resting < .5)
  stage.classList.toggle('at-rest', resting > .9 && arrival > 1.1)
  line.classList.toggle('on', scene && grown > .75)
  lines.forEach((words, i) => { for (const {from, small, large} of words) { const heard = now >= from - .04; if (i === turn) large.classList.toggle('out', heard); small.classList.toggle('said', heard && resting < .5) } })
  tape.style.setProperty('--part', now / seconds)
  const text = `0:${String(Math.floor(now)).padStart(2, '0')}`
  if (at.textContent !== text) at.textContent = text
}

// ---------------------------------------------------------------- the clock

let request = 0, last = 0, seen = true
let started = false
const target = () => started ? 0 : 1
const busy = () => !audio.paused || resting !== target() || arrival < 2
function wake() { if (busy() && seen && !document.hidden && !request) { last = performance.now(); request = requestAnimationFrame(frame) } }
function frame(now) {
  request = 0
  if (!seen || document.hidden) return
  const step = Math.min(.05, (now - last) / 1000); last = now
  // The browser tells the place in the recording only now and then, so the picture runs on by itself in between.
  if (!audio.paused && audio.readyState > 1) {
    const off = audio.currentTime - clock - step
    clock += step + (Math.abs(off) > .12 ? off : off * .1)
    if (document.activeElement !== seek) seek.value = clock
  }
  resting += Math.sign(target() - resting) * Math.min(step * 2.2, Math.abs(target() - resting))
  arrival += step
  draw()
  if (busy()) request = requestAnimationFrame(frame)
}
new IntersectionObserver(entries => { seen = entries.at(-1).isIntersecting; wake() }).observe(first)
document.addEventListener('visibilitychange', wake)

// ---------------------------------------------------------------- the recording

play.addEventListener('click', () => { if (audio.paused) audio.play().catch(() => {}); else audio.pause() })
const name = () => { score.classList.toggle('playing', !audio.paused); play.setAttribute('aria-label', audio.paused ? 'Play the conversation' : 'Pause the conversation') }
audio.addEventListener('play', () => { started = true; arrival = 9; if (!moves()) resting = 0; name(); wake() })
audio.addEventListener('pause', () => { name(); clock = audio.currentTime; draw() })
audio.addEventListener('ended', () => { started = false; clock = 0; audio.currentTime = 0; seek.value = 0; if (!moves()) resting = 1; name(); draw(); wake() })
const tell = () => seek.setAttribute('aria-valuetext', `${Math.round(clock)} of 43 seconds`)
seek.addEventListener('input', () => {
  clock = Number(seek.value); audio.currentTime = clock; started = true; arrival = 9; resting = 0; tell()
  draw()
})
audio.addEventListener('timeupdate', tell)
// Some browsers forget a place that was chosen before the recording was loaded.
audio.addEventListener('loadedmetadata', () => { if (Math.abs(audio.currentTime - clock) > .3) audio.currentTime = clock })

// ---------------------------------------------------------------- the start

// The large fields of ink get the tooth of the paper too, in one small tile that is made here.
let printed = ''
function tooth() {
  if (printed === root.dataset.theme) return
  printed = root.dataset.theme
  const paper = printed === 'night' ? [9, 11, 26, 55] : [249, 244, 234, 120]
  const tile = document.createElement('canvas'), size = tile.width = tile.height = 512, pen = tile.getContext('2d'), dots = pen.createImageData(size, size)
  let state = 11
  const random = () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff
  const cells = Array.from({length: 1024}, random), blot = (x, y) => cells[(y & 31) * 32 + (x & 31)]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / 16, v = y / 16, i = Math.floor(u), j = Math.floor(v), a = soft(u - i), b = soft(v - j)
    const dry = (blot(i, j) * (1 - a) + blot(i + 1, j) * a) * (1 - b) + (blot(i, j + 1) * (1 - a) + blot(i + 1, j + 1) * a) * b
    const at = (y * size + x) * 4
    dots.data.set(paper, at); dots.data[at + 3] *= soft((random() * .78 + dry * .3 - .86) / .16)
  }
  pen.putImageData(dots, 0, 0)
  const old = root.style.getPropertyValue('--tooth').slice(4, -1)
  tile.toBlob(blob => { if (old) URL.revokeObjectURL(old); if (blob) root.style.setProperty('--tooth', `url(${URL.createObjectURL(blob)})`) })
}
function dress() {
  const mode = keep('aa-mode'), night = mode ? mode === 'dark' : dark.matches
  root.dataset.theme = night ? 'night' : 'day'
  root.dataset.motion = keep('aa-motion') === 'off' || calm.matches ? 'off' : 'on'
  if (!moves()) { arrival = 9; resting = target() }
  tooth()
  if (broken > 2) still()
  draw()
}
for (const query of [dark, calm]) query.addEventListener('change', dress)
addEventListener('storage', dress)
tooth()
audio.controls = false; audio.hidden = true; play.hidden = tape.hidden = $('.time').hidden = false
begin()
new ResizeObserver(fit).observe(first)
document.fonts.ready.then(() => { fit(); wake() })
