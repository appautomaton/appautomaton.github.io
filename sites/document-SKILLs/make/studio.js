// The paper of this page is photographed in the studio of the homepage poster. This module
// takes that poster, puts other paper on the table and hangs the camera straight above it.
// Open make/index.html to use it. Nothing here is published.

const source = await (await fetch('/home/posters/documents.js')).text()

// `set.build` and `set.pose` replace the paper. They may use every helper of the poster.
export async function studio({build, pose, light = {}, scale, aim = [0, 0], rise = Math.PI / 2, far = 60}) {
  let code = source
  const swap = (from, to) => { if (!code.includes(from)) throw new Error('The poster changed: ' + from); code = code.replace(from, to) }
  swap('function build() {', `const build = ${build}\nfunction oldBuild() {`)
  swap('function pose(pieces, {time, near}) {', `const pose = ${pose}\nfunction oldPose(pieces, {time, near}) {`)
  swap('// ---------------------------------------------------------------- the set', `for (const [name, more] of Object.entries(${JSON.stringify(light)})) Object.assign(editions[name], more)`)
  swap('x = unit(cross([0, 0, 1], z))', 'x = unit(cross(Math.abs(z[2]) > .999 ? [0, 1, 0] : [0, 0, 1], z))')
  swap('const rise = .47 - y * .02, turn = x * .03, far = 10, aim = [0, 0, .6]', `const rise = ${rise}, turn = 0, far = ${far}, aim = [${aim}, 0]`)
  swap('rest.map((v, i) => mix(v, grown[i], near * near))', `[${scale}, 0, 0]`)
  swap('* far / height, 3, 40)', `* far / height, ${far} - 12, ${far} + 12)`)
  swap('const prepared = {}', 'const prepared = canvas.prepared = {}')
  const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
  const {poster} = await import(url)
  return poster
}

const pixels = canvas => {
  const flat = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', {colorSpace: 'display-p3', willReadFrequently: true})
  flat.drawImage(canvas, 0, 0); return flat.getImageData(0, 0, canvas.width, canvas.height, {colorSpace: 'display-p3'})
}

// Take the same picture on two tables of different colour. What changes with the table is
// clear, what does not is paper, and what only gets darker is shadow.
export async function cutout(set, w, h, night, shade) {
  const shots = []
  for (const empty of [false, true]) {
    globalThis.EMPTY = empty
    const canvas = document.createElement('canvas'), made = await (await studio(set))({canvas, seed: 0})
    made.size(w, h, 1)
    const state = {time: 0, near: 0, x: 0, y: 0, night}
    made.draw(state); shots.push(pixels(canvas))
    const paint = canvas.prepared[night].edition.paint
    paint[0] = [paint[0][0].map(v => v * .12), paint[0][1], 0]
    made.draw(state); shots.push(pixels(canvas))
    canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
  }
  const [paper, paperDark, table, tableDark] = shots.map(s => s.data), out = new ImageData(w, h, {colorSpace: 'display-p3'})
  for (let i = 0; i < out.data.length; i += 4) {
    let change = 0, room = 0
    for (let c = 0; c < 3; c++) { change += paper[i + c] - paperDark[i + c]; room += table[i + c] - tableDark[i + c] }
    let clear = room > 30 ? Math.min(1, Math.max(0, change / room)) : 1
    if (clear > .985) clear = 1
    if (clear < .02) clear = 0
    const cover = 1 - clear
    // Black shadow looks like dirt on coloured card. It gets a deep tone of the card instead.
    const paperHere = cover ? Math.max(0, ...[0, 1, 2].map(c => (paper[i + c] - clear * table[i + c]) / cover)) : 0, tint = clear > .3 || paperHere < 34 ? Math.min(1, Math.max(0, 1.6 - paperHere / 110)) : 0
    for (let c = 0; c < 3; c++) out.data[i + c] = cover ? Math.min(255, Math.max(0, (paper[i + c] - clear * table[i + c]) / cover) * (1 - tint) + shade[c] * tint) : 0
    out.data[i + 3] = cover * 255
  }
  // The shadow is grainy where the paper is not. Smooth it alone, then lay the paper on it.
  const layer = keep => {
    const part = new ImageData(new Uint8ClampedArray(out.data), w, h, {colorSpace: 'display-p3'})
    for (let i = 0; i < part.data.length; i += 4) if (keep(i) !== true) part.data[i + 3] = 0
    const c = document.createElement('canvas'); c.width = w; c.height = h
    c.getContext('2d', {colorSpace: 'display-p3'}).putImageData(part, 0, 0); return c
  }
  const isShadow = i => [0, 1, 2].every(c => Math.abs(out.data[i + c] - shade[c]) < 3)
  const flat = document.createElement('canvas'), c = flat.getContext('2d', {colorSpace: 'display-p3'}); flat.width = w; flat.height = h
  c.filter = 'blur(3px)'; c.drawImage(layer(isShadow), 0, 0)
  // Shadow that spread under the paper hides the seam between them.
  c.filter = 'none'; c.drawImage(layer(i => !isShadow(i)), 0, 0)
  return flat
}
