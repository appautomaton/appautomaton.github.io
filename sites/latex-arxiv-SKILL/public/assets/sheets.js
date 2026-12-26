// The printed paper, stapled in one corner. A page that is turned rolls up from the opposite corner,
// goes over the staple and down behind the stack. The stapled corner goes down with it, so from then
// on the paper ends at a diagonal. That state is plain CSS, the class `folded`.
// The picture is made only while a page moves. At rest the page shows an ordinary image.
const TALL = 1584 / 1224, CUT = .15 * Math.SQRT1_2, SPAN = Math.SQRT1_2 * (1 + TALL)

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D top, under; uniform vec3 page; uniform vec2 fold, way; uniform vec3 sheet, shade; uniform float high, over, away;
out vec4 result;
const vec2 HALF = vec2(.5, ${(TALL / 2).toFixed(6)});
// How far a point is outside the sheet, in widths of the page.
float off(vec2 p) { vec2 d = abs(p - HALF) - HALF; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
float on(vec2 p) { return clamp(.5 - off(p) * page.z, 0., 1.); }
// Print on the paper. The highlighter keeps its colour on the dimmed paper of the night.
vec3 ink(vec3 c) { return c * mix(sheet, vec3(1.), smoothstep(.35, .55, c.g - c.b)); }
vec3 print(sampler2D t, vec2 p) { return texture(t, p / vec2(1., ${TALL.toFixed(6)}), -.6).rgb; }
vec4 lay(vec4 below, vec3 c, float a) { return vec4(c, 1.) * a + below * (1. - a); }
#define ACROSS vec2(-way.y, way.x)
// A sheet that lies flat. When its corner is folded to the back, it swells a little before the fold,
// catches the light where it bends away, and ends there. The same is in style.css.
vec4 leaf(vec4 below, sampler2D t, vec2 p) {
  float e = (p.x + p.y) * .70711 - ${CUT.toFixed(6)}, swell = .13 * smoothstep(.003, .019, e) * (1. - smoothstep(.019, .055, e)), glow = .5 - .5 * smoothstep(0., .014, e);
  return lay(below, mix(mix(ink(print(t, p)), vec3(1.), away * glow), shade, away * swell), on(p) * (away > 0. ? clamp(e * page.z + .5, 0., 1.) : 1.));
}
// The part that has been turned over. It swings around the fold and down behind the stack, a flat
// sheet all the way. Its far end is then deeper than the fold and looks smaller, most of all at the
// end, so that no long tips stick out next to the paper.
vec2 turned(vec2 p) {
  float x = fold.x - dot(p, way), low = 1. - over * over, deep = sqrt(low) / .6 + 3.5 * low * low * low * low, d = x / max(over - x * deep, 1e-4);
  return way * (fold.x + 3.1416 * fold.y + d) + ACROSS * dot(p, ACROSS) * (1. + d * deep);
}
void main() {
  vec2 p = (vec2(gl_FragCoord.x, high - gl_FragCoord.y) - page.xy) / page.z;
  float x = dot(p, way), t = dot(p, ACROSS), f = fold.x, r = fold.y, one = 1. / page.z, sink = 1. - over * over;
  #define AT(s) (way * (s) + ACROSS * t)
  // The page below, in the shade of the roll, and what still lies flat.
  vec4 c = leaf(vec4(0.), under, p);
  float near = smoothstep(.12, -.02, off(AT(f + 3.1416 * r)));
  c = lay(c, shade, c.a * over * .42 * near * exp(-max(x - f - r, 0.) / (r * 1.3 + .004)));
  if (x <= f) c = leaf(c, top, p);
  // The soft shadow of the part that has been turned over.
  vec2 q = p - vec2(.35, .8) * r; float blur = (r * 1.5 + .004) * sqrt(.5 / (over * over + 1e-6) + .5);
  c = lay(c, shade, smoothstep(blur, -blur, off(turned(q))) * smoothstep(f + r, f - r * .2, dot(q, way)) * .34 * over);
  // The roll itself: its inner front, then its outer back.
  float seen = min(over * 40., 1.);
  if (x > f && x < f + r + one) {
    float a = asin(clamp((x - f) / r, 0., 1.)), edge = clamp((f + r - x) * page.z + .5, 0., 1.) * seen;
    c = lay(c, ink(print(top, AT(f + r * a))) * (1. - .5 * a * a / 2.4674), on(AT(f + r * a)) * edge);
    float b = 3.1416 - a, light = .80 + .23 * sin(clamp((b - 1.2) / 1.95, 0., 1.) * 3.1416);
    vec2 w = AT(f + r * b);
    c = lay(c, mix(vec3(1.), print(top, w), .07) * sheet * light, on(w) * edge);
  }
  vec2 w = turned(p); float d = dot(w, way) - f - 3.1416 * r, o = off(w), fine = length(vec2(dFdx(o), dFdy(o)));
  if (x <= f) c = lay(c, mix(vec3(1.), print(top, w), .07) * sheet * (.97 - .17 * exp(-d / (r * 1.2 + .002))) * (1. - .32 * sink * min(d, 1.)), clamp(.5 - o / fine, 0., 1.) * step(o, .5) * seen);
  result = c;
}`

const ease = x => x < .5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2
const mix = (a, b, t) => a + (b - a) * t
const picture = async src => { const image = new Image(); image.src = src; await image.decode(); return image }

export function printout({stage, image, canvas, pages, colours, moves, stamp, turned}) {
  const wide = image.naturalWidth || 1224, loaded = new Map(), load = n => { if (!loaded.has(n)) loaded.set(n, picture(pages[n]).catch(error => { loaded.delete(n); throw error })); return loaded.get(n) }
  let gl, uniform, at = 0, top = 0, busy = false, request = 0
  canvas.addEventListener('webglcontextlost', event => event.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { gl = null })

  function open() {
    if (gl && !gl.isContextLost()) return true
    gl = canvas.getContext('webgl2', {antialias: false, depth: false, stencil: false, powerPreference: 'low-power'})
    if (!gl || gl.isContextLost()) return false
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s) }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(program)); gl = null; return false }
    gl.useProgram(program); uniform = name => gl.getUniformLocation(program, name)
    for (const unit of [0, 1]) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
      const sharp = gl.getExtension('EXT_texture_filter_anisotropic'); if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
    }
    gl.uniform1i(uniform('top'), 0); gl.uniform1i(uniform('under'), 1)
    return true
  }
  function show(unit, n, source) {
    const paper = Object.assign(document.createElement('canvas'), {width: wide, height: Math.round(wide * TALL)}), pen = paper.getContext('2d')
    pen.drawImage(source, 0, 0, paper.width, paper.height); stamp?.(pen, n, wide)
    gl.activeTexture(gl.TEXTURE0 + unit); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paper); gl.generateMipmap(gl.TEXTURE_2D)
  }
  // The canvas covers the whole first screen, because the turned part leaves the paper.
  function fit() {
    const all = stage.getBoundingClientRect(), box = image.getBoundingClientRect(), k = Math.min(devicePixelRatio, 2, Math.sqrt(6e6 / (all.width * all.height)))
    canvas.width = Math.round(all.width * k); canvas.height = Math.round(all.height * k); gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform3f(uniform('page'), (box.left - all.left) * k, (box.top - all.top) * k, box.width * k); gl.uniform1f(uniform('high'), canvas.height)
    const {sheet, shade} = colours(); gl.uniform3fv(uniform('sheet'), sheet); gl.uniform3fv(uniform('shade'), shade)
  }
  function draw({f, r, angle, over = 1}) {
    gl.uniform2f(uniform('fold'), f, r * Math.min(1, over * 4) + 1e-4); gl.uniform2f(uniform('way'), Math.cos(angle), Math.sin(angle))
    gl.uniform1f(uniform('over'), over); gl.uniform1f(uniform('away'), top ? 1 : Math.sqrt(1 - over * over))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    // The turned page hides the corner while the paper below changes its shape.
    stage.classList.toggle('folded', top > 0 || over < 1)
  }
  async function begin(n) {
    const [a, b] = await Promise.all([load(n), load(n + 1)])
    if (!open()) return false
    top = n; show(0, top, a); show(1, top + 1, b); fit(); return true
  }
  async function end(n) {
    at = n; image.src = pages[n]; try { await image.decode() } catch {}
    stage.classList.toggle('folded', n > 0); turned(n); canvas.hidden = true; busy = false
    if (pages[n + 1]) load(n + 1).catch(() => {})
  }
  const flat = {f: SPAN + .02, r: .1, angle: Math.PI / 4}, gone = {f: CUT, r: .012, angle: Math.PI / 4}
  // Everything is a place between a start and an end, so a pull that is let go carries on from there.
  function glide(from, to, over, time) {
    return new Promise(done => {
      const start = performance.now()
      const step = now => {
        const k = Math.min(1, (now - start) / time), e = ease(k)
        draw({f: mix(from.f, to.f, e), r: mix(from.r, to.r, e), angle: mix(from.angle, to.angle, e), over: over(k)})
        if (k < 1) request = requestAnimationFrame(step); else { request = 0; done() }
      }
      request = requestAnimationFrame(step)
    })
  }
  // How far the turned part still lies over the stack, from 1 to 0. It starts to go down once it covers the corner.
  const swing = (k, start = .57) => Math.cos(Math.PI / 2 * Math.min(1, Math.max(0, (k - start) / (.99 - start))) ** 1.3)
  async function turn(by) {
    const next = at + by
    if (busy || next < 0 || next >= pages.length) return
    busy = true
    const ready = await begin(Math.min(at, next)).catch(() => false)
    if (!moves() || !ready) return end(next)
    draw(by > 0 ? flat : {...gone, over: 0}); canvas.hidden = false; turned(by > 0 ? next : at, true)
    if (by > 0) await glide(flat, gone, k => swing(k), 1050); else await glide(gone, flat, k => swing(1 - k), 950)
    await end(next)
  }

  // A corner that is pulled follows the hand.
  let pull = null
  const place = event => { const box = image.getBoundingClientRect(); return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.width] }
  function bend([x, y]) {
    const dx = 1 - x, dy = TALL - y, angle = Math.min(1.4, Math.max(.14, Math.atan2(Math.max(dy, .0001), Math.max(dx, .0001)))), n = [Math.cos(angle), Math.sin(angle)]
    const corner = n[0] + n[1] * TALL, r = Math.min(.1, .02 + .12 * Math.hypot(dx, dy))
    return {f: Math.max(CUT, Math.min(corner, (x * n[0] + y * n[1] + corner - Math.PI * r) / 2)), r, angle}
  }
  image.addEventListener('pointerdown', async event => {
    if (event.button || busy || at + 1 >= pages.length) return
    const start = place(event); pull = {start, now: start, id: event.pointerId, moved: false}
  })
  addEventListener('pointermove', async event => {
    if (!pull || event.pointerId !== pull.id) return
    pull.now = place(event)
    if (!pull.moved) {
      if (Math.hypot(pull.now[0] - pull.start[0], pull.now[1] - pull.start[1]) < .04 || !moves()) return
      pull.moved = busy = true; const mine = pull
      if (!await begin(at).catch(() => false)) { busy = false; pull = null; if (mine.end !== 'pointercancel') turn(1); return }
      if (pull !== mine && !mine.end) { busy = false; return }
      mine.ready = true; draw(bend(mine.now)); canvas.hidden = false; turned(at + 1, true)
      if (mine.end) finish(mine)
      return
    }
    if (pull.ready) request ||= requestAnimationFrame(() => { request = 0; if (pull?.ready) draw(bend(pull.now)) })
  })
  async function finish(p) {
    cancelAnimationFrame(request); request = 0
    const from = bend(p.now)
    if (p.end !== 'pointercancel' && from.f < SPAN * .62) { await glide(from, gone, k => swing(k, .57 * Math.min(1, from.f * 2)), 800); await end(at + 1) } else { await glide(from, {...flat, angle: from.angle, f: Math.cos(from.angle) + Math.sin(from.angle) * TALL + .02}, () => 1, 420); await end(at) }
  }
  for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, event => {
    if (!pull || event.pointerId !== pull.id) return
    const p = pull; pull = null
    if (!p.moved) { if (kind === 'pointerup') turn(1); return }
    p.end = kind; if (p.ready) finish(p)
  })
  return {turn, ready: () => load(1).catch(() => {}), get at() { return at }}
}
