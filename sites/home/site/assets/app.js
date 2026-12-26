// Brings the wall to life. Every poster is drawn once and then stands still. One that is
// looked at moves until it is left alone and has come to rest.
const root = document.documentElement
const base = new URL(document.body.dataset.posters, document.baseURI)
const seed = Math.random()
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const moves = () => root.dataset.motion === 'on'

const tiles = [...document.querySelectorAll('canvas[data-lead], canvas[data-art]')].map(canvas => {
  const {lead, art} = canvas.dataset
  return {canvas, link: canvas.closest('a'), lead, art: art && JSON.parse(art), made: null, losses: 0, looked: false, time: 0, near: 0, life: 0, x: 0, y: 0, towards: [0, 0]}
})

const paint = tile => tile.made.draw({time: tile.time, near: tile.near, x: tile.x, y: tile.y, night: root.dataset.theme === 'night'})

function fit(tile) {
  const {canvas} = tile, wide = canvas.offsetWidth, high = canvas.offsetHeight
  const density = Math.min(devicePixelRatio, 2, Math.sqrt(2.8e6 / (wide * high)))
  const size = [wide, high, density].join()
  if (size === tile.size) return
  tile.size = size
  tile.made.size(wide, high, density)
}

async function hang(tile) {
  if (tile.hung) return
  tile.hung = true
  try {
    const {poster} = await import(new URL(tile.lead ? `${tile.lead}.js` : 'media.js', base))
    tile.made = await poster({canvas: tile.canvas, base, seed, ...tile.art})
    fit(tile)
    paint(tile)
    tile.canvas.classList.add('drawn')
    tile.canvas.addEventListener('webglcontextlost', () => again(tile), {once: true})
    // The six large posters settle in after the page opens.
    if (tile.lead) { tile.life = 1; wake(tile) }
  } catch (error) {
    console.warn('This poster stays plain.', tile.lead ?? tile.art.object, error)
  }
}

// The system can take the graphics away, on a phone above all. Then a fresh canvas starts over.
function again(tile) {
  rest(tile)
  const fresh = tile.canvas.cloneNode()
  fresh.classList.remove('drawn')
  tile.canvas.replaceWith(fresh)
  Object.assign(tile, {canvas: fresh, made: null, size: '', hung: false})
  if (++tile.losses < 3) near.observe(tile.link)
}

const awake = new Set()
let request = 0, last = 0
function wake(tile) {
  if (!tile.made || !moves()) return
  awake.add(tile)
  request ||= requestAnimationFrame(frame)
}
function frame(now) {
  const passed = Math.min((now - (last || now)) / 1000, .05), ease = pace => 1 - Math.exp(-passed * pace)
  last = now
  for (const tile of awake) {
    const target = tile.looked ? 1 : 0
    tile.near += (target - tile.near) * ease(5)
    tile.life += (target - tile.life) * ease(tile.looked ? 5 : 1.4)
    tile.x += (tile.towards[0] - tile.x) * ease(6)
    tile.y += (tile.towards[1] - tile.y) * ease(6)
    tile.time += passed * tile.life
    if (!tile.looked && Math.max(tile.near, tile.life, Math.abs(tile.x), Math.abs(tile.y)) < .004) rest(tile)
    paint(tile)
  }
  request = awake.size ? requestAnimationFrame(frame) : 0
  if (!request) last = 0
}
function rest(tile) {
  tile.near = tile.life = tile.x = tile.y = 0
  awake.delete(tile)
}

function look(tile, looked) {
  tile.looked = looked
  if (!looked) tile.towards = [0, 0]
  wake(tile)
}
for (const tile of tiles) {
  const {link} = tile
  link.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') look(tile, true) })
  link.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') look(tile, false) })
  link.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return
    const box = tile.canvas.getBoundingClientRect()
    tile.towards = [(event.clientX - box.left) / box.width * 2 - 1, (event.clientY - box.top) / box.height * 2 - 1]
  })
  link.addEventListener('focus', () => { if (link.matches(':focus-visible')) look(tile, true) })
  link.addEventListener('blur', () => look(tile, false))
}

const of = link => tiles.find(tile => tile.link === link)
const near = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) if (isIntersecting) { near.unobserve(target); hang(of(target)) }
}, {rootMargin: '60% 0px'})
for (const tile of tiles) near.observe(tile.link)

// Without a mouse, the poster in the middle of the screen is the one that is looked at.
if (matchMedia('(hover: none)').matches) {
  const middle = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      const tile = of(target)
      clearTimeout(tile.timer)
      look(tile, isIntersecting)
      if (isIntersecting) tile.timer = setTimeout(() => look(tile, false), 6000)
    }
  }, {rootMargin: '-46% 0px -46% 0px'})
  for (const tile of tiles) middle.observe(tile.link)
}

let pause
const repaint = () => { for (const tile of tiles) if (tile.made) { fit(tile); paint(tile) } }
addEventListener('resize', () => { clearTimeout(pause); pause = setTimeout(repaint, 120) })

const keep = (key, value) => { try { localStorage.setItem(key, value) } catch {} }
const read = key => { try { return localStorage.getItem(key) } catch { return null } }
const theme = document.querySelector('.theme'), motion = document.querySelector('.motion')
function show() {
  const night = root.dataset.theme === 'night'
  theme.setAttribute('aria-label', night ? 'Use light colours' : 'Use dark colours')
  motion.setAttribute('aria-pressed', moves())
  for (const source of document.querySelectorAll('.leads source')) source.media = night ? 'all' : 'not all'
  document.querySelector('meta[name="theme-color"]').content = night ? '#000000' : '#ffffff'
}
function dress(night) {
  root.dataset.theme = night ? 'night' : 'day'
  show()
  repaint()
}
theme.addEventListener('click', () => {
  const night = root.dataset.theme !== 'night'
  keep('aa-mode', night ? 'dark' : 'light')
  dress(night)
})
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', event => { if (!read('aa-mode')) dress(event.matches) })
function allow(on) {
  root.dataset.motion = on ? 'on' : 'off'
  show()
  if (!on) for (const tile of [...awake]) { rest(tile); paint(tile) }
}
motion.addEventListener('click', () => { const on = !moves(); keep('aa-motion', on ? 'on' : 'off'); allow(on) })
calm.addEventListener('change', event => allow(!event.matches))
theme.hidden = motion.hidden = false
show()
