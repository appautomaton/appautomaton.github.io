const root = document.documentElement
const $ = (query, from = document) => from.querySelector(query), $$ = (query, from = document) => [...from.querySelectorAll(query)]
const zh = root.lang.startsWith('zh')
const say = zh ? {page: (n, all) => `论文第 ${n} 页，共 ${all} 页`, count: (n, all) => `第 ${n} 页，共 ${all} 页`, copied: '已复制', failed: '没能复制'}
  : {page: (n, all) => `Page ${n} of ${all} of the paper`, count: (n, all) => `Page ${n} of ${all}`, copied: 'Copied', failed: 'Couldn’t copy'}

// ---------------------------------------------------------------- the visitor's choices, shared with the homepage

const read = key => { try { return localStorage.getItem(key) } catch { return null } }
const dark = matchMedia('(prefers-color-scheme: dark)'), calm = matchMedia('(prefers-reduced-motion: reduce)')
const moves = () => root.dataset.motion === 'on'
function choose() {
  const mode = read('aa-mode'), theme = mode === 'light' ? 'day' : mode === 'dark' ? 'night' : dark.matches ? 'night' : 'day'
  if (root.dataset.theme !== theme) root.dataset.theme = theme
  root.dataset.motion = read('aa-motion') === 'off' || calm.matches ? 'off' : 'on'
  $('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bar').trim()
}
choose()
for (const query of [dark, calm]) query.addEventListener('change', choose)
addEventListener('storage', choose); addEventListener('pageshow', choose)
// The language a reader picks stays picked.
for (const link of $$('header a[hreflang]')) link.addEventListener('click', () => { try { localStorage.setItem('aa-language', link.lang.slice(0, 2)) } catch {} })

// ---------------------------------------------------------------- the author line

const name = $('#author'), lines = $$('[data-author]'), empty = lines[0].textContent
function sign() {
  const text = name.value.trim()
  for (const line of lines) { line.textContent = text || empty; line.classList.toggle('signed', !!text) }
}
name.addEventListener('input', sign); sign()
$('.printed').addEventListener('click', () => name.focus())

// ---------------------------------------------------------------- the paper

const stage = $('.first'), image = $('.paper img'), canvas = $('.first canvas'), count = $('.count'), back = $('.back'), forth = $('.forth')
const pages = [1, 2, 3, 4, 5, 6, 7].map(n => new URL(`pages/${n}.webp`, import.meta.url).href)
const paint = value => { const pen = document.createElement('canvas').getContext('2d'); pen.fillStyle = value; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255) }
const {printout} = await import('./sheets.js')
const paper = printout({
  stage, image, canvas, pages, moves,
  colours: () => { const style = getComputedStyle(root); return {sheet: paint(style.getPropertyValue('--sheet')), shade: paint(style.getPropertyValue('--shade'))} },
  // Every page shows the staple. The name turns over with its page.
  stamp(pen, n, wide) {
    pen.save(); pen.translate(wide * .054, wide * .044); pen.rotate(-.733); pen.shadowColor = 'rgb(0 0 0/.4)'; pen.shadowOffsetY = wide * .002; pen.shadowBlur = wide * .003
    const steel = pen.createLinearGradient(0, -wide * .0027, 0, wide * .0027); steel.addColorStop(0, '#f5f6f7'); steel.addColorStop(.55, '#8f959c'); steel.addColorStop(1, '#4a4f56')
    pen.fillStyle = steel; pen.fillRect(-wide * .02, -wide * .0027, wide * .04, wide * .0054); pen.restore()
    if (n) return
    const line = $('.printed'), box = line.getBoundingClientRect(), page = image.getBoundingClientRect(), k = wide / page.width, style = getComputedStyle(line)
    pen.fillStyle = getComputedStyle(root).getPropertyValue('--mark'); pen.fillRect((box.left - page.left) * k, (box.top - page.top) * k, box.width * k, box.height * k)
    pen.font = `${parseFloat(style.fontSize) * k}px ${style.fontFamily}`; pen.fillStyle = '#000'; pen.textAlign = 'center'; pen.textBaseline = 'alphabetic'
    const letters = pen.measureText(line.textContent), middle = (box.top + box.bottom) / 2 - page.top + .01 * parseFloat(style.fontSize)
    pen.fillText(line.textContent, wide / 2, middle * k + (letters.fontBoundingBoxAscent - letters.fontBoundingBoxDescent) / 2)
  },
  turned(n, going) {
    stage.dataset.page = going ? 'turning' : n + 1
    if (going) return
    image.alt = say.page(n + 1, pages.length); count.textContent = say.count(n + 1, pages.length)
    const focused = document.activeElement
    back.disabled = !n; forth.disabled = n === pages.length - 1
    if (focused?.disabled) (n ? back : forth).focus({preventScroll: true})
  },
})
back.addEventListener('click', () => paper.turn(-1)); forth.addEventListener('click', () => paper.turn(1))
image.addEventListener('pointerenter', paper.ready, {once: true}); forth.addEventListener('pointerenter', paper.ready, {once: true}); forth.addEventListener('focus', paper.ready, {once: true})
back.hidden = forth.hidden = false

// ---------------------------------------------------------------- the box that has to be ticked

const box = $('#gate'), gate = $('.gate')
box.checked = false
function check() { gate.classList.toggle('open', box.checked); $('.printout').textContent = $(box.checked ? '#yes' : '#no').content.textContent.trim() }
box.addEventListener('change', check); check()

// ---------------------------------------------------------------- threads from a citation to its source

const real = $('.real'), web = $('.threads'), cites = $$('.excerpt a')
const threads = cites.map(cite => {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'), source = document.getElementById(cite.hash.slice(1))
  path.setAttribute('pathLength', 1); web.append(path)
  const lit = on => { path.classList.toggle('lit', on); source.classList.toggle('lit', on); cite.classList.toggle('lit', on) }
  for (const end of [cite, source]) { end.addEventListener('pointerenter', () => lit(true)); end.addEventListener('pointerleave', () => lit(false)); end.addEventListener('focus', () => lit(true)); end.addEventListener('blur', () => lit(false)) }
  return {cite, source, path}
})
function tie() {
  const all = real.getBoundingClientRect()
  web.setAttribute('viewBox', `0 0 ${all.width} ${all.height}`)
  for (const {cite, source, path} of threads) {
    const a = cite.getBoundingClientRect(), b = source.getClientRects()[0]
    const x = a.left + a.width / 2 - all.left, y = a.bottom - all.top + 2, u = b.left - all.left + Math.min(14, b.width / 2), v = b.top - all.top + 3, drop = (v - y) * .5
    path.setAttribute('d', `M${x} ${y}C${x} ${y + drop} ${u} ${v - drop} ${u} ${v}`)
  }
}
// On a phone the list opens with a button, or when something in its hidden part gets the focus.
const wall = $('.wall'), all = $('.all')
wall.classList.add('short')
const unfold = () => wall.classList.remove('short')
all.addEventListener('click', () => { unfold(); $('a:nth-of-type(24)', wall).focus({preventScroll: true}) })
wall.addEventListener('focusin', unfold)
const aim = () => { if ($(':target')?.closest('.wall')) { unfold(); $(':target').scrollIntoView({block: 'center'}) } }
addEventListener('hashchange', aim); aim()
new ResizeObserver(tie).observe(real); document.fonts.ready.then(tie)
new IntersectionObserver((entries, watch) => { if (entries.some(e => e.isIntersecting)) { watch.disconnect(); web.classList.add('tied') } }, {rootMargin: '0px 0px -35%'}).observe($('.excerpt'))

// ---------------------------------------------------------------- copying the commands

for (const button of $$('[data-copy]')) {
  const label = button.textContent; let timer
  button.hidden = false
  button.addEventListener('click', async () => {
    let done = false; try { await navigator.clipboard.writeText($(button.dataset.copy).textContent); done = true } catch {}
    button.textContent = done ? say.copied : say.failed; clearTimeout(timer); timer = setTimeout(() => { button.textContent = label }, 2000)
  })
}
