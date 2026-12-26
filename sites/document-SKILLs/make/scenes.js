// The paper props of the page. `build` and `pose` run inside the poster of the homepage and use
// its helpers: sheet, sector, bend, ease, CARD and TAU. One unit is about 350 CSS pixels.
// `view` is the picture in units: left, bottom, right, top.

const table = `{name: 'ground', quads: sheet([-16, -12, 16, 22], [40, 40]), s0: -16, s1: 16, lift: -CARD / 2, thick: CARD, phi: 0, stretch: 1, ground: true, box: [-4.6, -3.4, 5.2, 4.4], texels: [392, 312]}`
const helpers = `
  const yaw = a => [[Math.cos(a), Math.sin(a), 0], [-Math.sin(a), Math.cos(a), 0], [0, 0, 1]]
  const by = Object.fromEntries(pieces.map(p => [p.name, p])), gone = globalThis.EMPTY ? -40 : 0
  const lie = profile => { let low = 9; for (let i = 1; i < profile.length; i += 4) low = Math.min(low, profile[i]); for (let i = 1; i < profile.length; i += 4) profile[i] -= low; return profile }
  const set = (name, turn, [x, y, z], profile) => Object.assign(by[name], {axes: yaw(turn), origin: [x, y, z + gone], profile})
  Object.assign(by.ground, {axes: yaw(0), origin: [0, 0, 0], profile: bend(-16, 16, () => 0)})`
const follow = `
  for (const p of pieces) if (p.like !== undefined) { const {axes, origin, profile} = pieces[p.like]; Object.assign(p, {axes, origin, profile}) }`
const lamps = (x, y) => ({
  day: {lamp: [x - 7.6, y + 5.4, 6.6], aim: [x, y, .1], radius: 1.15, pool: [6, 30], spread: .32},
  night: {lamp: [x - 4.6, y + 3.6, 4.2], aim: [x, y, .1], radius: .6, pool: [3, 9], spread: .52, key: [1.9, 1.54, 1.16]},
})
// The same lamps, for paper of another colour than on the poster.
const dressed = (lamp, day, night) => ({day: {...lamp.day, ...day}, night: {...lamp.night, ...night}})
const card = `lift: CARD / 2, thick: CARD, stretch: 1`

export const scenes = {
  // The contract. Its top edge is still rolled and its bottom edge lifts from the table.
  contract: {
    view: [-.3, -.42, 2.3, 2.44], light: lamps(.9, 1.1), shade: {day: [0, 25, 18], night: [0, 12, 9]},
    build: `() => [${table}, {name: 'page', quads: sheet([0, 0, 1.7, 2.62], [.17, .02]), box: [0, 0, 1.7, 2.62], phi: Math.PI / 2 + .035, s0: -.1, s1: 2.7, lift: CARD / 2, thick: CARD * .8, stretch: 1}]`,
    pose: `pieces => {${helpers}
      set('page', 0, [0, 0, .003], lie(bend(-.1, 2.7, s => -.62 * ease(1 - (s + .1) / .5) + .05 * Math.sin((s - .4) * 3.1) * ease((s - .4) / .4) + 4.5 * ease((s - 2.02) / .74))))}`,
  },
  // A strip that comes up through one slit and goes down through another.
  strip: {
    view: [-.08, -.12, 1.28, .3], light: lamps(.6, .1), shade: {day: [18, 24, 18], night: [10, 14, 10]},
    build: `() => [${table}, {name: 'strip', quads: sheet([0, 0, 1.2, .18], [.01, 1]), box: [0, 0, 1.2, .18], phi: 0, s0: 0, s1: 1.2, ${card}, edit: true}]`,
    pose: `pieces => {${helpers}
      const up = s => .9 * (ease(s / .1) - ease((s - .06) / .12)) - .9 * (ease((s - 1.02) / .12) - ease((s - 1.1) / .1)), p = bend(0, 1.2, s => up(s) + .03 * Math.sin(s * 5.2))
      let end = p[1021]; for (let i = 0; i < 256; i++) p[i * 4 + 1] -= end * i / 255 + .03
      set('strip', 0, [0, .02, 0], p)}`,
  },
  // The form, with windows cut in it and one corner folded over.
  form: {
    view: [-.3, -.4, 2.5, 2.62], light: dressed(lamps(1.1, 1.2), {form: '#dfe9da', ear: '#f4f8f0'}, {form: '#8fae97', ear: '#cfe0cb'}), shade: {day: [22, 44, 34], night: [4, 20, 15]},
    build: `() => {
      const wide = 2.05, high = 2.4, fold = .36, ear = steps([wide - fold, wide], .06), page = 1
      const windows = [[.2, 1.24, 1.82, 1.46], [.2, .82, .42, 1.04], [.2, .3, .92, .52]]
      return [${table},
        {name: 'form', box: [0, 0, wide, high], phi: Math.PI / 2 - .5, s0: -.05, s1: 3.2, ${card}, quads: [...sheet([0, 0, wide, high], [.06, .06], [...windows, [wide - fold, high - fold, wide, high]]),
          ...ear.slice(1).map((u, i) => [[ear[i], high - fold], [u, high - fold], [u, high - fold + wide - u], [ear[i], high - fold + wide - ear[i]]])]},
        {name: 'ear', like: page, ${card}, lift: CARD * 2.4, applied: true, quads: ear.slice(1).map((u, i) => [[ear[i], high - fold + wide - ear[i]], [ear[i], high - fold], [u, high - fold], [u, high - fold + wide - u]])}]}`,
    pose: `pieces => {${helpers}
      set('form', 0, [0, 0, .07], lie(bend(-.05, 3.2, s => .26 * ease((s - 2.1) / 1) - .1 * ease(1 - s / .8))))
      ${follow}}`,
  },
  // A tick, cut in one piece and folded at its corner.
  tick: {
    view: [-.12, -.16, 1.2, 1.02], light: lamps(.5, .4), shade: {day: [22, 44, 34], night: [4, 20, 15]},
    build: `() => {
      const arm = (a, b, c, d, n) => Array.from({length: n}, (_, i) => { const at = (p, q, t) => [mix(p[0], q[0], t), mix(p[1], q[1], t)]; return [at(a, b, i / n), at(a, b, (i + 1) / n), at(d, c, (i + 1) / n), at(d, c, i / n)] })
      return [${table}, {name: 'tick', box: [0, 0, 1, .9], texels: [40, 36], phi: 0, s0: 0, s1: 1, ${card}, edit: true, quads: [...arm([0, .34], [.34, 0], [.34, .24], [.12, .45], 8), ...arm([.34, 0], [1, .74], [.86, .86], [.34, .24], 14)]}]}`,
    pose: `pieces => {${helpers}
      set('tick', 0, [0, 0, .01], lie(bend(0, 1, s => s < .34 ? -.42 : .4 - .25 * (s - .34))))}`,
  },
  // Slides, opened like a hand of cards from the lower right. The first one lies on top.
  fan: {
    view: [-2.55, -.46, .86, 2.54], light: lamps(-1, .9), shade: {day: [74, 32, 26], night: [34, 12, 10]},
    build: `() => {
      const out = [${table}], w = 2.3, h = w * 9 / 16
      for (let i = 0; i < 6; i++) out.push({name: 'slide' + i, quads: sheet([-w, 0, 0, h], [.1, .1]), box: [-w, 0, 0, h], phi: 0, s0: -w, s1: 0, ${card}})
      for (let i = 1; i < 6; i++) out.push({name: 'title' + i, like: 1 + i, quads: sheet([.2 - w, h - .3, 1.25 - w - .16 * (i % 3), h - .2], [.1, .1]), ${card}, lift: CARD + .004, thick: .01, applied: true})
      return out}`,
    pose: `pieces => {${helpers}
      for (let i = 0; i < 6; i++) set('slide' + i, -.128 * i, [-.02 * i, .012 * i, .2 - .036 * i], bend(-2.3, 0, s => i ? 0 : -.03 * ease((-s - 1.5) / .8)))
      ${follow}}`,
  },
}
