import {stamp} from './opening.js'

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
  // A long name is written smaller, so all of it stays in sight.
  name.style.fontSize = ''
  if (name.scrollWidth > name.clientWidth) name.style.fontSize = `${Math.max(.45, name.clientWidth / name.scrollWidth * .98) * parseFloat(getComputedStyle(name).fontSize)}px`
}
name.addEventListener('input', sign); addEventListener('resize', sign); document.fonts.ready.then(sign); sign()
$('.printed').addEventListener('click', () => name.focus())

// ---------------------------------------------------------------- the paper

const stage = $('.first'), image = $('.paper img'), canvas = $('.first > canvas'), count = $('.count'), back = $('.back'), forth = $('.forth')
const pages = [1, 2, 3, 4, 5, 6, 7].map(n => new URL(`pages/${n}.webp`, import.meta.url).href)
const paint = value => { const pen = document.createElement('canvas').getContext('2d'); pen.fillStyle = value; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v / 255) }
const {printout} = await import('./sheets.js')
const paper = printout({
  stage, image, canvas, pages, moves,
  colours: () => { const style = getComputedStyle(root); return {sheet: paint(style.getPropertyValue('--sheet')), shade: paint(style.getPropertyValue('--shade'))} },
  stamp(pen, n, wide) { if (!n) stamp(pen, wide) },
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

// ---------------------------------------------------------------- the paper comes apart once it is seen

new IntersectionObserver((entries, watch) => { for (const e of entries) if (e.isIntersecting) { watch.disconnect(); e.target.classList.add('apart') } }, {threshold: .35}).observe($('.layers'))

// ---------------------------------------------------------------- the sources and what connects them

const about = zh ? {
  by: p => `${p.author} 等，${p.date.slice(0, 4)} 年`, ours: p => '这个 agent 写的，2025 年 12 月', cites: n => n ? `引用了其中 ${n} 篇` : '没有引用其中任何一篇', cited: n => n ? `被其中 ${n} 篇引用` : '没有被其中任何一篇引用', now: t => `现在叫 ${t}`,
} : {
  by: p => `${p.author} et al., ${p.date.slice(0, 4)}`, ours: p => 'Written by the agent, December 2025', cites: n => n ? `cites ${n} of these` : 'cites none of these', cited: n => n ? `cited by ${n}` : 'cited by none', now: t => `Now called ${t}`,
}
const clean = text => text.replace(/[&<>]/g, c => `&#${c.charCodeAt()};`)
const words = (p, ours) => {
  const by = ours ? about.ours(p) : about.by(p), links = [about.cites(p.cites.length), ...ours ? [] : [about.cited(p.cited.length)]]
  return {
    lines: [['b', clean(p.title) + '. '], ['i', clean(by)], ['span', links.map(l => `<u>${l}</u>`).join('')], ...p.now ? [['em', clean(about.now(p.now))]] : []],
    aloud: [p.title, by, ...links, ...p.now ? [about.now(p.now)] : []].join('. '),
  }
}
const list = $('.titles'), sky = $('.space')
const scene = new Promise(done => new IntersectionObserver((entries, watch) => { if (entries.some(e => e.isIntersecting)) { watch.disconnect(); import('./space.js').then(({space}) => done(space({stage: sky, tell: $$('.tell > *'), card: $('.card'), live: $('.real .unseen'), words, moves}))) } }, {rootMargin: '100%'}).observe(sky))
// A link to a title shows that paper in the scene. The list below opens at it, and is all there is without WebGL.
const aim = async () => {
  const link = location.hash.length > 1 && document.getElementById(location.hash.slice(1))
  if (!link || !link.closest('.titles')) return
  list.open = true; sky.scrollIntoView({block: 'center'})
  const drawn = await scene; drawn ? drawn.show(link.href.split('/abs/')[1]) : link.scrollIntoView({block: 'center'})
}
addEventListener('hashchange', aim); aim()

// ---------------------------------------------------------------- copying the commands

for (const button of $$('[data-copy]')) {
  const label = button.textContent; let timer
  button.hidden = false
  button.addEventListener('click', async () => {
    let done = false; try { await navigator.clipboard.writeText($(button.dataset.copy).textContent); done = true } catch {}
    button.textContent = done ? say.copied : say.failed; clearTimeout(timer); timer = setTimeout(() => { button.textContent = label }, 2000)
  })
}
