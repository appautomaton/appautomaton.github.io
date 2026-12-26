// The printed paper, stapled in one corner. A page that is turned rolls up from the opposite
// corner until the fold meets the staple, and then swings around that fold to the back of the
// stack. The corner with the staple stays flat all the time.
// The picture is made only while a page moves. At rest the page shows an ordinary image.
const TALL = 1584 / 1224, STAPLE = .1, SPAN = Math.SQRT1_2 * (1 + TALL)

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D top, under; uniform vec4 page; uniform vec2 fold, way; uniform vec3 sheet, shade; uniform float size, high, over;
out vec4 result;
const vec2 HALF = vec2(.5, ${(TALL / 2).toFixed(6)});
// How far a point is outside the sheet, in widths of the page.
float off(vec2 p) { vec2 d = abs(p - HALF) - HALF; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
float on(vec2 p) { return clamp(.5 - off(p) * page.z, 0., 1.); }
// Print on the paper. The highlighter keeps its colour on the dimmed paper of the night.
vec3 ink(vec3 c) { return c * mix(sheet, vec3(1.), smoothstep(.35, .55, c.g - c.b)); }
vec3 print(sampler2D t, vec2 p) { return texture(t, p / vec2(1., ${TALL.toFixed(6)}), -.6).rgb; }
vec4 lay(vec4 below, vec3 c, float a) { return vec4(mix(below.rgb, c, a), a + below.a * (1. - a)); }
void main() {
  vec2 p = (vec2(gl_FragCoord.x, high - gl_FragCoord.y) - page.xy) / page.z, side = vec2(-way.y, way.x);
  float x = dot(p, way), t = dot(p, side), f = fold.x, r = fold.y, one = 1. / page.z;
  #define AT(s) (way * (s) + side * t)
  vec4 c = vec4(0.);
  // The page below, in the shade of the roll.
  float reach = max(x - f - r, 0.), near = smoothstep(.12, -.02, off(AT(f + 3.1416 * r))), here = smoothstep(0., .3, over), thin = max(over, .001), limp = .9 * (1. - over);
  c = lay(c, ink(print(under, p)) * (1. - .42 * here * near * exp(-reach / (r * 1.3 + .004))), on(p));
  // What still lies flat.
  if (x <= f) c = lay(c, ink(print(top, p)), on(p));
  // The soft shadow of the part that has been turned over.
  // On its way to the back that part turns its edge to the reader and hangs down at the far end,
  // so it looks narrower and narrower.
  vec2 q = p - vec2(.35, .8) * r; float u = max(f - dot(q, way), 0.) / thin, back = f + 3.1416 * r + u + limp * u * u, s = dot(q, side), blur = r * 1.5 + .004;
  float dark = smoothstep(blur, -blur, off(way * back + side * s)) * smoothstep(f + r, f - r * .2, dot(q, way)) * .34 * over;
  c.rgb = mix(c.rgb, c.rgb * (1. - dark), c.a); c = mix(vec4(shade, 1.) * vec4(1., 1., 1., dark), c, c.a) ; c.a = max(c.a, dark);
  // The roll itself: its inner front, then its outer back.
  if (x > f && x < f + r + one) {
    float a = asin(clamp((x - f) / r, 0., 1.)), edge = clamp((f + r - x) * page.z + .5, 0., 1.);
    c = lay(c, ink(print(top, AT(f + r * a))) * (1. - .5 * a * a / 2.4674), on(AT(f + r * a)) * edge * here);
    float b = 3.1416 - a, light = .80 + .23 * sin(clamp((b - 1.2) / 1.95, 0., 1.) * 3.1416);
    vec2 w = AT(f + r * b);
    c = lay(c, mix(vec3(1.), print(top, w), .07) * sheet * light, on(w) * edge * here);
  }
  if (x <= f) {
    float d = (f - x) / thin; d += limp * d * d; vec2 w = AT(f + 3.1416 * r + d);
    c = lay(c, mix(vec3(1.), print(top, w), .07) * sheet * (.97 - .17 * exp(-d / (r * 1.2 + .002))) * mix(.74, 1., over), on(w) * smoothstep(0., .04, over));
  }
  result = vec4(c.rgb * c.a, c.a);
}`

const ease = x => x < .5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2
const mix = (a, b, t) => a + (b - a) * t
const picture = async src => { const image = new Image(); image.src = src; await image.decode(); return image }

export function printout({stage, image, canvas, pages, colours, moves, stamp, turned}) {
  const wide = image.naturalWidth || 1224, loaded = new Map(), load = n => { if (!loaded.has(n)) loaded.set(n, picture(pages[n]).catch(error => { loaded.delete(n); throw error })); return loaded.get(n) }
  let gl, uniform, at = 0, busy = false, request = 0
  canvas.addEventListener('webglcontextlost', event => event.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { gl = null })

  function open() {
    if (gl && !gl.isContextLost()) return true
    gl = canvas.getContext('webgl2', {antialias: false, depth: false, stencil: false, powerPreference: 'low-power'})
    if (!gl) return false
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
    gl.uniform4f(uniform('page'), (box.left - all.left) * k, (box.top - all.top) * k, box.width * k, box.height * k); gl.uniform1f(uniform('high'), canvas.height)
    const {sheet, shade} = colours(); gl.uniform3fv(uniform('sheet'), sheet); gl.uniform3fv(uniform('shade'), shade)
  }
  function draw({f, r, angle, over = 1}) {
    gl.uniform2f(uniform('fold'), f, r); gl.uniform2f(uniform('way'), Math.cos(angle), Math.sin(angle)); gl.uniform1f(uniform('over'), over)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  async function begin(top) {
    const [a, b] = await Promise.all([load(top), load(top + 1)])
    if (!open()) return false
    show(0, top, a); show(1, top + 1, b); fit(); return true
  }
  async function end(n) {
    at = n; image.src = pages[n]; try { await image.decode() } catch {}
    turned(n); canvas.hidden = true; busy = false
    if (pages[n + 1]) load(n + 1).catch(() => {})
  }
  const flat = {f: SPAN + .02, r: .1, angle: Math.PI / 4}, gone = {f: STAPLE, r: .002, angle: Math.PI / 4}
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
  const rise = k => ease(Math.min(1, (1 - k) / .42))
  async function turn(by) {
    const next = at + by
    if (busy || next < 0 || next >= pages.length) return
    busy = true
    const top = Math.min(at, next)
    if (!moves() || !await begin(top).catch(() => false)) return end(next)
    draw(by > 0 ? flat : {...gone, over: 0}); canvas.hidden = false; turned(by > 0 ? next : at, true)
    if (by > 0) await glide(flat, gone, rise, 1050); else await glide(gone, flat, k => ease(Math.min(1, k / .42)), 950)
    await end(next)
  }

  // A corner that is pulled follows the hand.
  let pull = null
  const place = event => { const box = image.getBoundingClientRect(); return [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.width] }
  function bend([x, y]) {
    const dx = 1 - x, dy = TALL - y, angle = Math.min(1.4, Math.max(.14, Math.atan2(Math.max(dy, .0001), Math.max(dx, .0001)))), n = [Math.cos(angle), Math.sin(angle)]
    const corner = n[0] + n[1] * TALL, r = Math.min(.1, .02 + .12 * Math.hypot(dx, dy))
    return {f: Math.max(STAPLE, Math.min(corner, (x * n[0] + y * n[1] + corner - Math.PI * r) / 2)), r, angle}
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
    if (p.end !== 'pointercancel' && from.f < SPAN * .62) { await glide(from, gone, rise, 800); await end(at + 1) } else { await glide(from, {...flat, angle: from.angle, f: Math.cos(from.angle) + Math.sin(from.angle) * TALL + .02}, () => 1, 420); await end(at) }
  }
  for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, event => {
    if (!pull || event.pointerId !== pull.id) return
    const p = pull; pull = null
    if (!p.moved) { if (kind === 'pointerup') turn(1); return }
    p.end = kind; if (p.ready) finish(p)
  })
  return {turn, ready: () => load(1).catch(() => {}), get at() { return at }}
}
