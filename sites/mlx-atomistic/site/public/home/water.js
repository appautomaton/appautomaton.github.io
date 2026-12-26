// Draws a protein in endless water. The shapes come from a simulation. The movement of
// the water is drawn, not computed. Only what the page shows is sent to the GPU.

const SHARED = `#version 300 es
precision highp float;
uniform vec2 size, centre;
uniform float scale, time;
out vec2 at;
flat out vec3 paint;
flat out vec2 ball;
flat out vec4 lamp;
vec2 corner(int i) { return vec2(i & 1, i >> 1 & 1) * 2. - 1.; }
// The paint is not a colour yet: how light, where on the ramps, how present. Water keeps
// to the first two of the four ramps and the protein to the last two.
void place(vec3 v, float r, vec3 tone, vec2 edge) {
  at = edge;
  ball = vec2(v.z, r);
  paint = tone;
  lamp = vec4(0.);
  gl_Position = r < .05 ? vec4(2., 2., 2., 1.) : vec4((v.xy * scale + centre + edge * r * scale) / size * 2. - 1., 0., 1.);
}`

// One instance is one molecule: an oxygen and its two hydrogens, as three squares.
const WATER = SHARED + `
layout(location=1) in vec4 spot;
uniform vec4 dry[8];
uniform vec3 touch;
uniform int dryCount;
uniform float reach, thick, gather;
uniform vec2 open;
float outside(vec2 p) {
  float best = 1e5;
  for (int i = 0; i < dryCount; i++) {
    vec2 q = abs(p - dry[i].xy) - dry[i].zw;
    best = min(best, length(max(q, 0.)) + min(max(q.x, q.y), 0.));
  }
  return best;
}
void main() {
  int which = gl_VertexID / 6, n = gl_VertexID % 6;
  float seed = fract(spot.w), gap = floor(spot.w) / 4.;
  vec3 phase = seed * vec3(6.2832, 97.13, 211.7);
  vec3 v = spot.xyz + .55 * sin(phase + time * (.7 + fract(seed * vec3(7.1, 13.7, 29.3))));
  vec2 away = v.xy * scale + centre - touch.xy;
  float push = touch.z * exp(-dot(away, away) / (reach * reach));
  v.xy += normalize(away + 1e-3) * push * 4.;
  v.z -= push * 3.;
  // The water hugs the protein, then runs out to one side and thins into single molecules.
  vec2 across = vec2(-open.y, open.x);
  float shore = dot(v.xy, open) + 5. * sin(dot(v.xy, across) * .085 + 1.2) + 3. * sin(dot(v.xy, across) * .21);
  float full = max(1. - smoothstep(3.5, 11., gap), smoothstep(-16., 30., shore));
  full *= gather * smoothstep(0., 13., v.y + centre.y / scale);
  float lot = fract(seed * 419.2) * .95 + .03;
  float whole = smoothstep(lot - .05, lot + .02, full) * smoothstep(-2., 12., outside(v.xy * scale + centre) - scale * 1.3);
  whole *= step(.3, whole);
  float far = clamp(-v.z / thick, 0., 1.), r = 1.42, lift = -.06;
  if (which > 0) {
    float a = seed * 611.7 + time * .35 * sin(phase.y), b = seed * 1733.1 + time * .2, open = which == 1 ? .912 : -.912;
    vec3 x = vec3(cos(a), sin(a), 0.), y = vec3(-sin(a) * cos(b), cos(a) * cos(b), sin(b));
    v += (x * cos(open) + y * sin(open)) * .98 * whole;
    r = .98;
    lift = .16;
  }
  float d = length(v.xy);
  place(v, r * whole, vec3(.47 + lift + (fract(seed * 77.7) - .5) * .1, pow(fract(seed * 31.3), 1.6) * .4, (1. - far * .8) * mix(.45, 1., full) * mix(1., .6, smoothstep(25., 80., d))), corner(n < 3 ? n : n - 2));
  // The protein is the lamp. Its light reaches the side of each molecule that faces it.
  lamp = vec4(normalize(vec3(-v.xy, 5. - v.z)), exp(-max(d - 15., 0.) / 11.));
}`

const PROTEIN = SHARED + `
layout(location=1) in vec3 spot;
layout(location=2) in vec2 kind;
layout(location=3) in vec3 m0;
layout(location=4) in vec3 m1;
layout(location=5) in vec3 m2;
layout(location=6) in vec3 m3;
uniform mat3 turn;
uniform vec3 look[7];
uniform vec4 sway;
void main() {
  vec3 v = turn * (spot + m0 * sway.x + m1 * sway.y + m2 * sway.z + m3 * sway.w), as = look[int(kind.x)];
  place(v, as.x, vec3(.5 + as.y, as.z * .6 + kind.y * .4, 1.), corner(gl_VertexID));
}`

const BALL = `#version 300 es
precision mediump float;
in vec2 at;
flat in vec3 paint;
flat in vec4 lamp;
flat in highp vec2 ball;
out vec4 result;
void main() {
  float rr = dot(at, at);
  if (rr > 1.) discard;
  float up = sqrt(1. - rr);
  gl_FragDepth = .5 - (ball.x + ball.y * up) / 240.;
  vec3 n = vec3(at, up);
  result = vec4(paint.x + .3 * dot(n, vec3(-.5, .68, .53)), paint.yz, .5 + .5 * lamp.w * clamp(dot(n, lamp.xyz) * 1.3 - .3, 0., 1.));
}`

const SCREEN = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

// Turns light into colour. Each ramp runs from shadow to highlight through its own hues,
// the protein glows into the water around it, and a fine grain keeps the blends smooth.
const PRINT = `#version 300 es
precision highp float;
uniform sampler2D paints, depths;
uniform vec3 ground, glow, ramp[16];
uniform vec2 centre;
uniform float scale, shine, relief;
out vec4 result;
float deepness(ivec2 p) { return texelFetch(depths, clamp(p, ivec2(0), textureSize(depths, 0) - 1), 0).r * 240.; }
vec3 along(int from, float t) {
  t = clamp(t, 0., 1.) * 3.;
  vec3 low = mix(ramp[from], ramp[from + 1], smoothstep(0., 1., t));
  return mix(mix(low, ramp[from + 2], smoothstep(1., 2., t)), ramp[from + 3], smoothstep(2., 3., t));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(paints, p, 0);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec2 off = (gl_FragCoord.xy - centre) / scale;
  vec3 back = mix(ground, glow, shine * .22 * exp(-dot(off, off) / 620.) * smoothstep(0., 16., gl_FragCoord.y / scale));
  if (c.a < .4) { result = vec4(back + (grain - .5) * .008, 1.); return; }
  float z = deepness(p), hollow = 0.;
  vec2 lean = vec2(0.);
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + .5) / 16.), turn = float(i) * 2.39996 + grain * 6.2832;
    vec2 o = vec2(cos(turn), sin(turn)) * r;
    float over = z - deepness(p + ivec2(o * 6.5 * scale));
    hollow += smoothstep(.5, 8., over) * (1. - smoothstep(16., 40., over));
    lean += o * clamp(over, -5., 5.);
  }
  hollow /= 16.;
  lean /= 16.;
  // The wide slope of the surface matters more than each single ball.
  float solid = step(.5, c.g), shift = (c.g - solid * .6) * 2.5;
  float light = c.r + dot(lean, vec2(-.5, .68)) * relief * -.5 + (120. - z) * .012 * solid - hollow * mix(.75, 1.05, solid);
  int from = solid > .5 ? 8 : 0;
  vec3 tone = mix(along(from, light), along(from + 4, light), shift);
  float lit = shine * (c.a * 2. - 1.) * (1. - hollow * .8);
  tone = 1. - (1. - tone) * (1. - glow * lit * .75);
  result = vec4(mix(back, tone, c.b) + (grain - .5) * .012, 1.);
}`

async function load(address) {
  const response = await fetch(address)
  if (!response.ok) throw new Error(`The shapes returned ${response.status}`)
  const buffer = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const length = new DataView(buffer).getUint32(0, true)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)))
  const count = head.protein + head.water, start = 4 + length + count
  const places = Float32Array.from(new Uint16Array(buffer.slice(start, start + count * 6)), (value, i) => value * head.quantum + head.origin[i % 3])
  return {...head, places, kinds: new Uint8Array(buffer, 4 + length, count), motions: new Int8Array(buffer, start + count * 6)}
}

function program(gl, vertex, fragment) {
  const made = gl.createProgram()
  for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
    gl.attachShader(made, shader)
  }
  gl.linkProgram(made)
  if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made))
  const places = {}
  return {use: () => gl.useProgram(made), at: name => places[name] ??= gl.getUniformLocation(made, name)}
}

const times = (m, n) => Array.from({length: 9}, (_, i) => {
  const row = Math.floor(i / 3) * 3, column = i % 3
  return m[row] * n[column] + m[row + 1] * n[column + 3] + m[row + 2] * n[column + 6]
})
const about = (x, y) => {
  const [a, b, c, d] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y)]
  return times([1, 0, 0, 0, a, -b, 0, b, a], [c, 0, d, 0, 1, 0, -d, 0, c])
}

const ELEMENTS = ['C', 'N', 'O', 'S', 'H', 'Cl', 'Si']
const listOf = (table, rest) => ELEMENTS.map(name => table[name] ?? rest)

// Neighbours in the list get nearly the same tint, so the colour runs along the chain.
const drift = (i, pace) => Math.min(1, Math.max(0, .5 + .42 * Math.sin(i * pace + 1.8) + .3 * ((i * .61803399) % 1 - .5)))

export async function createScene(canvas, address) {
  const gl = canvas.getContext('webgl2', {antialias: false, alpha: false, powerPreference: 'low-power'})
  if (!gl) throw new Error('WebGL 2 is not available')
  // The colours are given in Display P3, like the screen of every recent Mac.
  if ('drawingBufferColorSpace' in gl) gl.drawingBufferColorSpace = 'display-p3'
  const data = await load(address)
  const water = program(gl, WATER, BALL), protein = program(gl, PROTEIN, BALL), print = program(gl, SCREEN, PRINT)

  function layout() {
    const array = gl.createVertexArray()
    gl.bindVertexArray(array)
    return array
  }
  function each(content, slot, size, type, normal) {
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, content, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(slot)
    gl.vertexAttribPointer(slot, size, type, normal, 0, 0)
    gl.vertexAttribDivisor(slot, 1)
    return buffer
  }
  const count = data.protein + data.water
  const proteinArray = layout()
  each(data.places.subarray(0, data.protein * 3), 1, 3, gl.FLOAT, false)
  each(Float32Array.from({length: data.protein * 2}, (_, i) => i % 2 ? drift(i >> 1, .011) : data.kinds[i >> 1]), 2, 2, gl.FLOAT, false)
  data.reach.forEach((_, i) => each(data.motions.slice(i * data.protein * 3, (i + 1) * data.protein * 3), 3 + i, 3, gl.BYTE, true))
  const waterArray = layout(), waterBuffer = each(new Float32Array(4), 1, 4, gl.FLOAT, false)

  const target = gl.createFramebuffer(), paints = gl.createTexture(), depths = gl.createTexture()
  let width = 0, height = 0, density = 1, shown = 0, listed = '', spots = new Float32Array(0)
  function fit() {
    // About four million pixels at most. A coarse screen gets finer edges, a large one costs no more.
    density = Math.min(2, Math.sqrt(4e6 / (canvas.clientWidth * canvas.clientHeight)))
    const wide = Math.round(canvas.clientWidth * density), high = Math.round(canvas.clientHeight * density)
    if (wide === width && high === height) return
    canvas.width = width = wide
    canvas.height = height = high
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    for (const [texture, inner, format, type, point] of [
      [paints, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.COLOR_ATTACHMENT0],
      [depths, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.DEPTH_ATTACHMENT]]) {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, inner, width, height, 0, format, type, null)
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, texture, 0)
    }
  }

  // Lists the water in the visible layer. The box repeats, so its copies fill any screen.
  // This runs only when the view turns or changes size.
  function list(turn, middle, zoom, front, depth) {
    const key = [turn.map(value => value.toFixed(4)), middle, zoom, front, depth, width, height].join()
    if (key === listed) return
    listed = key
    const low = [-middle[0] / zoom - 3, -middle[1] / zoom - 3, front - depth], high = [(width - middle[0]) / zoom + 3, (height - middle[1]) / zoom + 3, front]
    const half = [0, 1, 2].map(i => data.box.reduce((sum, length, j) => sum + Math.abs(turn[i * 3 + j]) * length / 2, 0))
    const [a, b, c, d, e, f, g, h, i] = turn, reach = 4
    // The depth of the protein over a map of one angstrom squares. Water never covers it.
    const roof = new Float32Array(120 * 120).fill(1e3)
    for (let n = 0; n < data.protein * 3; n += 3) {
      const [u, v, w] = [data.places[n], data.places[n + 1], data.places[n + 2]]
      const x = Math.round(a * u + b * v + c * w) + 60, y = Math.round(d * u + e * v + f * w) + 60, z = g * u + h * v + i * w
      for (let k = 0; k < 49; k++) {
        const at = x + k % 7 - 3 + (y + Math.floor(k / 7) - 3) * 120
        roof[at] = Math.min(roof[at], z)
      }
    }
    shown = 0
    for (let p = -reach; p <= reach; p++) for (let q = -reach; q <= reach; q++) for (let r = -reach; r <= reach; r++) {
      const [x, y, z] = [p * data.box[0], q * data.box[1], r * data.box[2]]
      const at = [a * x + b * y + c * z, d * x + e * y + f * z, g * x + h * y + i * z]
      if (at.some((value, n) => value + half[n] + 2 < low[n] || value - half[n] - 2 > high[n])) continue
      // Copies of the protein are drawn as water, so that they leave no hole.
      for (let n = p || q || r ? 0 : data.protein; n < count; n++) {
        const [u, v, w] = [data.places[n * 3] + x, data.places[n * 3 + 1] + y, data.places[n * 3 + 2] + z]
        const vz = g * u + h * v + i * w
        if (vz < low[2] || vz > high[2]) continue
        const vx = a * u + b * v + c * w
        if (vx < low[0] || vx > high[0]) continue
        const vy = d * u + e * v + f * w
        if (vy < low[1] || vy > high[1]) continue
        if (Math.abs(vx) < 59 && Math.abs(vy) < 59 && vz > roof[Math.round(vx) + 60 + (Math.round(vy) + 60) * 120]) continue
        if (spots.length < (shown + 1) * 4) { const more = new Float32Array(Math.max(16384, spots.length * 2)); more.set(spots); spots = more }
        spots.set([vx, vy, vz, (n * .61803399 + p * .37 + q * .19 + r * .53 + 9) % 1 + (p || q || r ? 240 : data.kinds[n])], shown++ * 4)
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, spots.subarray(0, shown * 4), gl.DYNAMIC_DRAW)
  }

  // Paints one still shape on an ordinary canvas. It borrows the screen of the large
  // picture, so the large picture has to be drawn again in the same task.
  function portrait(canvas, shape, {turn, span, look}, palette) {
    const side = Math.min(canvas.width, width, height), zoom = side / span
    shape.array ??= (() => {
      const array = layout()
      each(Float32Array.from(shape.places), 1, 3, gl.FLOAT, false)
      each(Float32Array.from(shape.elements.flatMap((name, i) => [ELEMENTS.indexOf(name), drift(i, .09)])), 2, 2, gl.FLOAT, false)
      return array
    })()
    clear(side, side)
    protein.use()
    gl.uniform2f(protein.at('size'), side, side)
    gl.uniform2f(protein.at('centre'), side / 2, side / 2)
    gl.uniform1f(protein.at('scale'), zoom)
    gl.uniformMatrix3fv(protein.at('turn'), true, about(...turn))
    gl.uniform3fv(protein.at('look'), listOf(look, [1.7, 0, 0]).flat())
    gl.uniform4f(protein.at('sway'), 0, 0, 0, 0)
    gl.bindVertexArray(shape.array)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, shape.elements.length)
    finish(palette, [side / 2, side / 2], zoom, 0)
    canvas.getContext('2d', {colorSpace: 'display-p3'}).drawImage(gl.canvas, 0, height - side, side, side, 0, 0, canvas.width, canvas.height)
  }

  function clear(wide, high) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.viewport(0, 0, wide, high)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
  }

  function finish(palette, middle, zoom, shine) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.DEPTH_TEST)
    print.use()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, paints)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, depths)
    gl.uniform1i(print.at('paints'), 0)
    gl.uniform1i(print.at('depths'), 1)
    gl.uniform3fv(print.at('ground'), palette.ground)
    gl.uniform3fv(print.at('glow'), palette.glow)
    gl.uniform3fv(print.at('ramp'), palette.ramp.flat())
    gl.uniform2fv(print.at('centre'), middle)
    gl.uniform1f(print.at('scale'), zoom)
    gl.uniform1f(print.at('shine'), shine)
    gl.uniform1f(print.at('relief'), .5)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function draw({time, tilt, spin, centre, scale, gather, open, touch, palette, dry, front = -1, depth = 11}) {
    fit()
    const turn = times(about(tilt, spin), data.axes)
    const middle = [centre[0] * density, height - centre[1] * density], zoom = scale * density
    list(turn, middle, zoom, front, depth)
    clear(width, height)
    const common = shader => {
      shader.use()
      gl.uniform2f(shader.at('size'), width, height)
      gl.uniform2fv(shader.at('centre'), middle)
      gl.uniform1f(shader.at('scale'), zoom)
      gl.uniform1f(shader.at('time'), time)
    }
    common(protein)
    gl.uniformMatrix3fv(protein.at('turn'), true, turn)
    gl.uniform3fv(protein.at('look'), listOf({C: [1.95, 0, 1], N: [1.75, .03, 1], O: [1.75, -.03, 1], S: [2, .12, 1]}, [1.75, 0, 1]).flat())
    gl.uniform4fv(protein.at('sway'), data.reach.map((reach, i) => reach * 2.2 * Math.sin(time * [.31, .43, .59, .71][i] + i * 1.7)))
    gl.bindVertexArray(proteinArray)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.protein)

    common(water)
    gl.uniform1f(water.at('thick'), depth)
    gl.uniform1f(water.at('gather'), gather)
    gl.uniform2fv(water.at('open'), open)
    gl.uniform1f(water.at('reach'), 90 * density)
    gl.uniform3f(water.at('touch'), touch[0] * density, height - touch[1] * density, touch[2])
    const rooms = dry.slice(0, 8)
    gl.uniform1i(water.at('dryCount'), rooms.length)
    if (rooms.length) gl.uniform4fv(water.at('dry'), rooms.flatMap(([x, y, w, h]) => [(x + w / 2) * density, height - (y + h / 2) * density, w / 2 * density, h / 2 * density]))
    gl.bindVertexArray(waterArray)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, shown)

    finish(palette, middle, zoom, 1)
  }
  return {fit, draw, portrait}
}
