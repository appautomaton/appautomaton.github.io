const root = document.documentElement
const $ = (query, from = document) => from.querySelector(query), $$ = (query, from = document) => [...from.querySelectorAll(query)]
const still = () => root.dataset.motion === 'off'
const night = () => root.dataset.theme === 'night'

// What the page says in the language it is written in. Everything the scripts print stays as they print it.
const say = root.lang.startsWith('zh') ? {
  term: {open: '把 30 天改成了 45 天', accepted: '期限现在是 45 天。', rejected: '期限还是 30 天。'},
  clause: {open: '删掉了这一条', accepted: '这一条已经删掉。', rejected: '这一条保留下来。'},
  orders: '第 1 周的订单数',
  refused: '借书证申请表，还没有填。',
  filled: (name, adult, state) => `借书证申请表。姓：${name || '未填'}。已满 18 岁一栏${adult ? '已勾选' : '未勾选'}。州：${state}。`,
} : {
  term: {open: 'changed 30 days to 45 days', accepted: 'The term is now 45 days.', rejected: 'The term stays 30 days.'},
  clause: {open: 'deleted this clause', accepted: 'The clause is gone.', rejected: 'The clause stays.'},
  orders: 'Orders in week 1',
  refused: 'The library card form, still empty.',
  filled: (name, adult, state) => `A library card form. Last name ${name || 'empty'}. Over 18 ${adult ? 'ticked' : 'not ticked'}. State ${state}.`,
}

// ---------------------------------------------------------------- the visitor's choices

const read = key => { try { return localStorage.getItem(key) } catch { return null } }
const dark = matchMedia('(prefers-color-scheme: dark)'), calm = matchMedia('(prefers-reduced-motion: reduce)')
function choose() {
  const mode = read('aa-mode')
  const theme = mode === 'light' ? 'day' : mode === 'dark' ? 'night' : dark.matches ? 'night' : 'day'
  if (root.dataset.theme !== theme) root.dataset.theme = theme
  root.dataset.motion = read('aa-motion') === 'off' || calm.matches ? 'off' : 'on'
  $('meta[name="theme-color"]').content = night() ? '#072f26' : '#0f5a48'
}
choose()
for (const query of [dark, calm]) query.addEventListener('change', choose)
addEventListener('storage', choose)
addEventListener('pageshow', choose)
// The language a reader picks stays picked.
for (const link of $$('header a[hreflang]')) link.addEventListener('click', () => { try { localStorage.setItem('aa-language', link.lang.slice(0, 2)) } catch {} })

// The strip of the mark goes back and slides through the sheet again. It always arrives, even when the pointer has left.
const title = $('.name'), easing = 'cubic-bezier(.6,.02,.14,1)'
const slide = () => { if (!still() && !title.getAnimations({subtree: true}).length) for (const strip of $$('.strip', title)) strip.animate([{transform: 'none', easing}, {transform: 'translateX(-24.2px)', offset: .32, easing}, {transform: 'none'}], 1150) }
for (const event of ['pointerenter', 'focus']) title.addEventListener(event, slide)

// Each sheet of card stays while the next one slides over it, once its own end has been seen.
const heights = new ResizeObserver(entries => { for (const e of entries) e.target.style.setProperty('--tall', `${Math.ceil(e.borderBoxSize[0].blockSize)}px`) })
const cards = $$('.card')
cards.forEach(card => heights.observe(card))
// What gets the focus may lie under a later sheet. Then the page goes back to where it can be seen.
function uncover(part) {
  const card = part.closest('.card'), next = card?.nextElementSibling; if (!next) return
  const box = part.getBoundingClientRect(), own = card.getBoundingClientRect()
  if (box.bottom <= next.getBoundingClientRect().top) return
  const start = cards.slice(0, cards.indexOf(card)).reduce((sum, c) => sum + c.offsetHeight, 0)
  const free = start + Math.max(0, card.offsetHeight - innerHeight)
  scrollTo({top: Math.min(free, start + box.top - own.top - Math.max(0, innerHeight - box.height) / 2), behavior: 'instant'})
}
document.addEventListener('focusin', ({target}) => requestAnimationFrame(() => uncover(target)))
const chord = event => event.metaKey || event.ctrlKey || event.altKey

// ---------------------------------------------------------------- Word: accept or reject

const contract = $('.contract'), sheet = $('.sheet'), spoken = $('.spoken')

// A copy of the paper that leaves the page falls to the table.
function fall(piece, look, turn) {
  if (still()) return
  const from = sheet.getBoundingClientRect(), at = piece.getBoundingClientRect(), scrap = document.createElement('div')
  scrap.className = `scrap ${look}`; scrap.append(...[...piece.childNodes].map(n => n.cloneNode(true)))
  if (look === 'new') { const strip = document.createElement('ins'); strip.append(...scrap.childNodes); scrap.append(strip) }
  Object.assign(scrap.style, {left: `${at.left - from.left}px`, top: `${at.top - from.top}px`, width: `${at.width}px`, font: getComputedStyle(piece).font})
  scrap.setAttribute('aria-hidden', 'true'); sheet.append(scrap)
  const deep = Math.min(from.height * .5, from.bottom - at.top), side = look === 'new' ? 90 : 40
  scrap.animate([
    {transform: 'none', opacity: 1},
    {transform: `translate(${side * .3}px, -10px) rotate(${turn * .2}deg)`, opacity: 1, offset: .22, easing: 'cubic-bezier(.5,0,.9,.6)'},
    {transform: `translate(${side}px, ${deep * .8}px) rotate(${turn}deg)`, opacity: 1, offset: .86},
    {transform: `translate(${side * 1.1}px, ${deep}px) rotate(${turn * 1.15}deg)`, opacity: 0},
  ], {duration: 900, easing: 'ease-out'}).finished.catch(() => {}).then(() => scrap.remove())
}

$$('[data-change]').forEach(part => {
  const change = part.dataset.change, note = $('.note', part), [name, what] = [$('b', note), $('.what', note)]
  note.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return
    const answer = button.dataset.answer, before = contract.dataset[change]
    if (before === 'open' && answer !== 'open') {
      if (change === 'clause') { if (answer === 'accepted') fall($('.fold', part), 'old', 7) }
      else $$(answer === 'accepted' ? 'del' : 'ins', part).forEach((word, i) => fall(word, answer === 'accepted' ? 'old' : 'new', 24 - i * 17))
    }
    $$('.swap > *', part).forEach(word => word.classList.toggle('out', answer === 'accepted' && word.localName === 'del' || answer === 'rejected' && word.localName === 'ins'))
    contract.dataset[change] = answer
    what.textContent = say[change][answer]; name.hidden = answer !== 'open'
    if (answer !== 'open') spoken.textContent = say[change][answer]
    $$('button', note).forEach(b => { b.hidden = (b.dataset.answer === 'open') === (answer === 'open') })
    $('button:not([hidden])', note).focus({preventScroll: true})
  })
})

// ---------------------------------------------------------------- Excel: a workbook that recalculates

const excel = $('.excel'), report = $('.report code'), canvas = $('canvas', excel)
const Price = 20, Rent = 30, Upkeep = 5, Keep = .5
const money = v => `$${v}`
// The same formulas as in plan.xlsx.
function recalculate(orders) {
  const rows = []
  for (let r = 0; r < 4; r++) {
    const b = r ? Math.round(rows[r - 1][0] * Keep) : orders, c = b * Price, d = Rent + b * Upkeep
    rows.push([b, c, d, c ? (c - d) / c : null])
  }
  return rows
}
const shown = ([b, c, d, e]) => [String(b), money(c), money(d), e === null ? '#DIV/0!' : `${Math.round(e * 100)}%`]
const lift = ([b, c, d, e]) => [b / 20 * 1.05, c / 400 * .95, d / 130 * .62, e === null ? 0 : Math.max(0, e) * .85]
// While the block is pulled, the paper moves between whole numbers too.
const between = orders => { const rows = []; for (let r = 0, b = orders; r < 4; r++, b *= Keep) { const c = b * Price, d = Rent + b * Upkeep; rows.push(lift([b, c, d, c > 1 ? (c - d) / c : null])) } return rows }

let printed = null
function write(rows) {
  const wrong = rows.flatMap((row, r) => row[3] === null ? [`Plan!E${r + 2}`] : [])
  const lines = ['{', '  "file": "plan.xlsx",', '  "total_formulas": 15,', `  "status": "${wrong.length ? 'errors_found' : 'success'}",`, '  "recalculated": true,', `  "total_errors": ${wrong.length},`]
  $$('tbody tr', excel).forEach((tr, r) => $$('td', tr).forEach((td, c) => { td.textContent = shown(rows[r])[c] }))
  // The report is read aloud when it changes, so it is left alone when it does not.
  if (printed === String(wrong)) return
  printed = String(wrong)
  report.textContent = lines.join('\n') + '\n'
  if (!wrong.length) report.append('  "errors": {}\n}')
  else {
    report.append('  "errors": {\n    "#DIV/0!": {\n      "count": 4,\n      "locations": [\n')
    wrong.forEach((cell, i) => { const mark = document.createElement('mark'); mark.textContent = `"${cell}"`; report.append('        ', mark, i < 3 ? ',\n' : '\n') })
    report.append('      ]\n    }\n  }\n}')
  }
}

async function openWorkbook() {
  const {folded, CELL, EDGE} = await import('./sheet.js')
  const paper = folded(canvas); if (!paper) throw new Error('No WebGL 2 here.')
  const layer = document.createElement('div'); layer.className = 'labels'
  const label = (className, text, more = '') => { const e = document.createElement('div'); e.className = className; e.innerHTML = `${more}<span>${text}</span>`; e.setAttribute('aria-hidden', 'true'); layer.append(e); return e }
  const arrows = '<svg viewBox="0 0 22 44" aria-hidden="true"><path d="M4 15 11 7l7 8M4 29l7 8 7-8"/></svg>'
  const cells = [0, 1, 2, 3].map(r => [0, 1, 2, 3].map(c => r + c ? label('cell', '') : null))
  const columns = ['Orders', 'Revenue', 'Cost', 'Margin'].map((name, c) => label('axis', `<small>${'BCDE'[c]}</small>${name}`))
  const weeks = [1, 2, 3, 4].map(n => label('axis', `<small>${n + 1}</small>Week ${n}`))
  const front = label('front', '')
  const handle = document.createElement('div'); handle.className = 'handle cell'; handle.tabIndex = 0
  handle.innerHTML = `<b><span></span>${arrows}</b>`
  for (const [name, value] of Object.entries({role: 'slider', 'aria-label': say.orders, 'aria-orientation': 'vertical', 'aria-valuemin': 0, 'aria-valuemax': 20})) handle.setAttribute(name, value)
  layer.append(handle); excel.append(layer)

  let orders = 16, at = 16, frame = 0, box, ready = false, gone = false
  const unit = 1 / 200
  function draw() {
    if (gone) return
    const heights = between(at)
    paper.draw({heights, wrong: at < .5, night: night()})
    const left = c => EDGE.left + c * CELL[0], back = r => EDGE.front + (4 - r) * CELL[1]
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) (cells[r][c] ?? handle).style.transform = paper.lay([left(c), back(r), heights[r][c] + .035], [1, 0, 0], [0, -1, 0], unit)
    front.style.transform = paper.lay([left(0), back(1), heights[0][0]], [1, 0, 0], [0, 0, -1], unit)
    front.style.height = `${Math.max(1, (heights[0][0] - heights[1][0]) / unit)}px`
    if (!ready) {
      ready = true
      columns.forEach((e, c) => { e.style.transform = paper.lay([left(c) + .04, EDGE.front - .07, .02], [1, 0, 0], [0, -1, 0], unit) })
      weeks.forEach((e, r) => { e.style.transform = paper.lay([.14, back(r) - .13, .02], [1, 0, 0], [0, -1, 0], unit) })
    }
  }
  function show() {
    const rows = recalculate(orders)
    rows.forEach((row, r) => shown(row).forEach((text, c) => { const e = cells[r][c]; if (e) { $('span', e).textContent = text; e.classList.toggle('wrong', row[c] === null) } else $('span', handle).textContent = text }))
    handle.setAttribute('aria-valuenow', orders); write(rows)
  }
  // Move the paper to where it belongs, at an even pace on any screen, and then stop.
  let last = 0
  // At most 60 pictures a second, also on a faster screen.
  const early = now => now - last < 14.6
  function settle(now) {
    if (early(now)) { frame = requestAnimationFrame(settle); return }
    const step = Math.min(50, now - last); last = now
    at += (orders - at) * (1 - Math.exp(-step / 60))
    if (Math.abs(orders - at) < .01) { at = orders; frame = 0; draw(); return }
    draw(); frame = requestAnimationFrame(settle)
  }
  function go() { if (still()) { at = orders; draw() } else frame ||= requestAnimationFrame(settle) }
  function set(value) { value = Math.max(0, Math.min(20, Math.round(value))); if (value !== orders) { orders = value; show() } }

  handle.addEventListener('keydown', event => {
    if (chord(event)) return
    const step = {ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5, Home: -99, End: 99}[event.key]
    if (step) { event.preventDefault(); set(orders + step); go() }
  })
  let pull = null
  function follow(now) {
    if (pull && early(now)) { frame = requestAnimationFrame(follow); return }
    frame = 0; if (!pull) return
    last = now; at = pull.to; set(at); draw()
  }
  for (const part of [handle, front]) {
    part.addEventListener('pointerdown', event => {
      if (event.button) return
      event.preventDefault(); handle.focus({preventScroll: true}); part.setPointerCapture(event.pointerId)
      cancelAnimationFrame(frame); frame = 0; pull = {y: event.clientY, from: at, to: at}
    })
    part.addEventListener('pointermove', event => {
      if (!pull) return
      pull.to = Math.max(0, Math.min(20, pull.from + (pull.y - event.clientY) / paper.rise() / 1.05 * 20))
      frame ||= requestAnimationFrame(follow)
    })
    for (const end of ['pointerup', 'pointercancel']) part.addEventListener(end, () => { if (pull) { cancelAnimationFrame(frame); frame = 0; set(pull.to); pull = null; go() } })
  }

  const fit = () => {
    if (gone) return
    const outer = excel.getBoundingClientRect(), inner = $('.plan').getBoundingClientRect()
    const size = [outer.width, outer.height, inner.left - outer.left, inner.top - outer.top, inner.width, inner.height].map(Math.round), key = `${size} ${devicePixelRatio}`
    if (box === key) return
    box = key; ready = false
    const [w, h, ...space] = size, density = Math.min(devicePixelRatio, 2, Math.sqrt(2.8e6 / (w * h)))
    paper.size(w, h, density, space); draw()
  }
  new ResizeObserver(fit).observe(excel); addEventListener('resize', fit)
  new MutationObserver(draw).observe(root, {attributeFilter: ['data-theme']})
  canvas.addEventListener('webglcontextlost', () => { gone = true; cancelAnimationFrame(frame); layer.remove(); flat() })
  show(); fit(); excel.classList.add('live')
}
// Without the paper there is still the table.
function flat() { excel.classList.remove('live'); excel.classList.add('flat') }
new IntersectionObserver((entries, watch) => {
  if (!entries.some(e => e.isIntersecting)) return
  watch.disconnect(); openWorkbook().catch(flat)
}, {rootMargin: '700px'}).observe(excel)

// ---------------------------------------------------------------- PDF: fill in a form

const form = $('.form'), outcome = $('.outcome'), field = id => document.getElementById(id)
function fill() {
  const name = field('last_name').value, adult = field('over_18').value === '/Yes', state = field('state').value, refused = state === 'Moon'
  form.classList.toggle('refused', refused); form.classList.toggle('off', refused || !adult)
  for (const [slip, text] of [['.name-slip', name], ['.state-slip', state]]) { $(slip).classList.toggle('empty', refused || !text); if (!refused) $('b', $(slip)).textContent = text }
  const said = refused ? "ERROR: fix field_values.json and run again:\n  `state` accepts ['CA', 'NY', 'TX'], not 'Moon'" : 'Filled 3 fields; saved library-card.pdf'
  if (outcome.textContent !== said) outcome.textContent = said
  form.setAttribute('aria-label', refused ? say.refused : say.filled(name, adult, state))
}
$('.values').addEventListener('input', fill); fill()

// ---------------------------------------------------------------- PowerPoint: a slide that stays editable

const pie = $('.chart svg'), slice = $('.slice'), edge = $('.edge'), texts = $$('.chart text')
let share = 34
function cut() {
  const a = share / 100 * Math.PI * 2, at = (r, angle) => `${(Math.sin(angle) * r).toFixed(2)} ${(-Math.cos(angle) * r).toFixed(2)}`
  slice.setAttribute('d', `M0 0L${at(103, 0)}A103 103 0 ${share > 50 ? 1 : 0} 1 ${at(103, a)}Z`)
  edge.setAttribute('d', `M${at(28, a)}L${at(103, a)}`)
  ;[[a / 2, share], [a / 2 + Math.PI, 100 - share]].forEach(([angle, value], i) => { const [x, y] = at(62, angle).split(' '); texts[i].setAttribute('x', x); texts[i].setAttribute('y', y); texts[i].textContent = `${value}%` })
  pie.setAttribute('aria-valuenow', share); pie.setAttribute('aria-valuetext', `${share}%`)
}
const share100 = value => { share = Math.max(5, Math.min(95, Math.round(value))); cut() }
pie.addEventListener('keydown', event => {
  if (chord(event)) return
  const step = {ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10, Home: -99, End: 99}[event.key]
  if (step) { event.preventDefault(); share100(share + step) }
})
// The angle of the pointer in hundredths of a turn. Only its change counts, so the edge stops near
// the top and does not jump to the other side.
const turned = event => { const box = pie.getBoundingClientRect(); return Math.atan2(event.clientX - box.left - box.width / 2, box.top + box.height / 2 - event.clientY) / Math.PI / 2 * 100 }
let turn = 0, pulled = 0
edge.addEventListener('pointerdown', event => {
  if (event.button) return
  event.preventDefault(); edge.setPointerCapture(event.pointerId); pie.focus({preventScroll: true})
  turn = turned(event); pulled = share
})
edge.addEventListener('pointermove', event => {
  if (!edge.hasPointerCapture(event.pointerId)) return
  const next = turned(event)
  pulled += (next - turn + 150) % 100 - 50; turn = next
  share100(pulled)
})
cut()

// A slide has room for so much. Chinese characters take twice the width.
const room = text => [...text].reduce((sum, letter) => sum + (letter === '\n' ? 20 : letter > '\u2e80' ? 2 : 1), 0)
for (const [box, most] of [[$('.box.title'), 64], [$('.box.text'), 170]]) {
  const trim = () => {
    let text = box.textContent; if (room(text) <= most) return
    while (room(text) > most) text = [...text].slice(0, -1).join('')
    box.textContent = text; getSelection().selectAllChildren(box); getSelection().collapseToEnd()
  }
  box.addEventListener('input', event => { if (!event.isComposing) trim() }); box.addEventListener('compositionend', trim)
}
