// One spoken sentence as a row of thin, clear sheets. Each sheet is one moment of the sound. Its
// outline is the spectrum of that moment, low tones at the foot and high tones at the top, and it is
// mirrored so that the sheet can stand. The numbers in voice.bin come from make/voice.py.
export const SHEETS = 128, TONES = 56
const ROWS = 44, COLUMNS = 6, LONG = 9.4, TALL = 2.7, DEEP = .72

const PLACE = `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 grid; layout(location=1) in vec4 sheet; // place in the row, lean, light, height
uniform sampler2D voice; uniform vec3 sun;
const float LONG = ${LONG.toFixed(2)}, TALL = ${TALL.toFixed(2)}, DEEP = ${DEEP.toFixed(2)}, STEP = LONG / ${SHEETS}.;
float half_(float t, float v) {
  if (v < 0. || v > 1. || t < 0. || t > 1.) return 0.;
  // The sheet closes at its tip and stands on a narrower foot.
  float w = texture(voice, vec2(v, t)).r;
  return DEEP * w * smoothstep(1., .86, v) * (.72 + .28 * smoothstep(0., .09, v));
}
vec3 stand(vec4 s, vec2 g, out float w) {
  w = half_(s.x, g.y) + .0035;
  float y = g.y * TALL * s.w;
  return vec3((s.x - .5) * LONG + sin(s.y) * y, cos(s.y) * y + .004, g.x * w);
}
`
const SHEET_VERTEX = PLACE + `
uniform mat4 view; uniform vec3 eye;
out vec2 at; out float wide, fresh, moment, lit, lean; out vec3 where;
void main() {
  vec3 p = stand(sheet, grid, wide);
  at = grid; fresh = sheet.z; moment = sheet.x; lean = sheet.y; where = p;
  // How many sheets the sunlight has passed before it gets here.
  float through = 0., before = 0.;
  for (int n = 0; n < 9; n++) {
    float k = 1.5 * pow(1.52, float(n)), along = k * STEP / abs(sun.x);
    float w = half_(sheet.x + sign(sun.x) * k / ${SHEETS}., (p.y + sun.y * along) / (TALL * sheet.w));
    through += (k - before) * smoothstep(-.05, .09, w - abs(p.z + sun.z * along));
    before = k;
  }
  lit = mix(through, 6., smoothstep(.2, 1.3, abs(lean)));
  gl_Position = view * vec4(p, 1);
}`
const SHEET_FRAGMENT = `#version 300 es
precision highp float;
in vec2 at; in float wide, fresh, moment, lit, lean; in vec3 where;
uniform vec3 eye, sun, clear_, low, high, glow; uniform float body, rim;
out vec4 paint;
void main() {
  vec3 look = normalize(eye - where), face = vec3(cos(lean), -sin(lean), 0);
  // A sheet that is seen from its side has no width on the screen.
  float side = abs(dot(look, face)); if (side < .012) discard;
  float inside = (1. - abs(at.x)) * wide, line = min(fwidth(inside), .1);
  // The cut edge of a clear sheet collects the light that travels inside it.
  float edge = smoothstep(line * 1.6 + .006, 0., inside), glowing = exp(-inside * 26.);
  // Light that has passed many sheets is deep, light that has passed few is pale.
  vec3 depth = mix(high, low, smoothstep(.95, .05, at.y));
  vec3 passed = exp(-lit * depth * .055);
  vec3 tone = clear_ * passed;
  float graze = pow(1. - side, 3.);
  tone += .22 * graze + glowing * .18 * passed;
  tone = mix(tone, glow * mix(vec3(1), passed, .5), fresh * .8);
  float veil = body * (1. + 1.2 * glowing + fresh * 1.4) + rim * edge + .3 * smoothstep(.04, .5, abs(lean));
  veil *= smoothstep(.006, .05, wide) * smoothstep(.012, .06, side);
  veil = clamp(veil, 0., 1.);
  tone = mix(tone, clear_ * mix(passed, vec3(1), .45), edge * .8);
  paint = vec4(sqrt(max(tone, 0.)) * veil, veil);
}`
const SHADOW_VERTEX = PLACE + `
uniform vec4 field; out float tall;
void main() {
  float w; vec3 p = stand(sheet, grid, w);
  tall = p.y;
  vec2 q = p.xz - sun.xz / sun.y * p.y;
  gl_Position = vec4((q - field.xy) / field.zw, 0, 1);
}`
const SHADOW_FRAGMENT = `#version 300 es
precision highp float; in float tall; out vec4 paint;
void main() { paint = vec4(1., tall, 0., 1.) * .02; }`
const WHOLE = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`
const GROUND_FRAGMENT = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D shadow; uniform mat4 back; uniform vec3 eye, ground, tint_, spill; uniform vec4 field; uniform vec2 size; uniform float dark;
out vec4 paint;
void main() {
  vec4 far = back * vec4(gl_FragCoord.xy / size * 2. - 1., 1, 1);
  vec3 ray = normalize(far.xyz / far.w - eye);
  vec3 tone = ground * ground;
  if (ray.y < 0.) {
    vec2 q = eye.xz - ray.xz * eye.y / ray.y, uv = (q - field.xy) / field.zw * .5 + .5;
    // What stands higher throws a softer shadow.
    vec2 wide = textureLod(shadow, uv, 4.5).rg;
    float tall = wide.g / max(wide.r, .002);
    vec2 near = textureLod(shadow, uv, clamp(tall * 2.4, .6, 4.6)).rg;
    vec2 s = abs(uv * 2. - 1.); float in_ = smoothstep(1., .8, max(s.x, s.y));
    float sheets = near.r * 50. * in_;
    // The light under the sheets has their colour. Only the thick middle is a real shadow.
    vec3 light = exp(-sheets * tint_ * .03) * mix(1., dark, 1. - exp(-sheets * .06));
    tone = tone * light + spill * (1. - exp(-near.r * in_ * 3.));
  }
  paint = vec4(sqrt(tone), 1);
}`

const multiply = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l) }
export const SUN = unit([.62, .74, -.35])

// The paints. low and high say how fast light loses its green and blue on the way through the sheets, at
// the foot and at the tip. tint_ does the same for the light on the ground.
export const PAINTS = {
  day: {ground: [.85, .914, .843], clear_: [1, .93, .78], low: [.6, 5, 12], high: [.12, 1.9, 6], glow: [1, .7, .26], body: .3, rim: .3, dark: .78, tint_: [.35, 1.1, 1.5], spill: [0, 0, 0]},
  night: {ground: [.07, .145, .1], clear_: [1, .88, .66], low: [.5, 4.4, 11], high: [.1, 1.7, 5.5], glow: [1, .74, .34], body: .3, rim: .34, dark: .7, tint_: [0, .4, .8], spill: [.05, .014, .002]},
}
// A canvas without wide colours gets the nearest colour of sRGB.
const narrow = c => { const [r, g, b] = c.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return [1.2249 * r - .2247 * g, -.042 * r + 1.0419 * g, -.0196 * r - .0786 * g + 1.0979 * b].map(v => { v = Math.min(1, Math.max(0, v)); return v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055 }) }

// Stands the sculpture on the lower edge of a rectangle. The point of view stays, only the lens changes.
export function place(size, box, slender) {
  const look = {yaw: slender ? 1.06 : .98, pitch: slender ? .13 : .035, far: slender ? 10 : 7.4, at: [.2, 1.15, 0]}
  const [cy, sy, cp, sp] = [Math.cos(look.yaw), Math.sin(look.yaw), Math.cos(look.pitch), Math.sin(look.pitch)], low = [9, 9], top = [-9, -9]
  for (const x of [-LONG / 2, LONG / 2]) for (const y of [0, TALL * .96]) for (const z of [-DEEP * .8, DEEP * .8]) {
    const [a, b, c] = [x - look.at[0], y - look.at[1], z - look.at[2]], away = sy * cp * a + sp * b + cy * cp * c - look.far
    const seen = [(cy * a - sy * c) / -away, (-sy * sp * a + cp * b - cy * sp * c) / -away]
    seen.forEach((v, n) => { low[n] = Math.min(low[n], v); top[n] = Math.max(top[n], v) })
  }
  const zoom = Math.min(box.width / (top[0] - low[0]), box.height / (top[1] - low[1])) * 2 / size.height
  look.lens = 2 * Math.atan(1 / zoom)
  look.shift = [(box.left + box.width / 2) / size.width * 2 - 1 - (low[0] + top[0]) / 2 * zoom * size.height / size.width, 1 - (box.top + box.height) / size.height * 2 - low[1] * zoom]
  return look
}

export function build(canvas, voice) {
  const gl = canvas.getContext('webgl2', {antialias: true, alpha: false, powerPreference: 'high-performance'})
  if (!gl) return null
  const wide = 'drawingBufferColorSpace' in gl
  if (wide) gl.drawingBufferColorSpace = 'display-p3'
  const program = (vertex, fragment) => {
    const made = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(made, s); gl.deleteShader(s) }
    gl.linkProgram(made)
    if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(made) + gl.getAttachedShaders(made).map(s => gl.getShaderInfoLog(s)).join())
    const at = {}
    for (let n = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); n--;) { const {name} = gl.getActiveUniform(made, n); at[name] = gl.getUniformLocation(made, name) }
    return {made, at}
  }
  const sheets = program(SHEET_VERTEX, SHEET_FRAGMENT), shadows = program(SHADOW_VERTEX, SHADOW_FRAGMENT), floor = program(WHOLE, GROUND_FRAGMENT)
  const texture = (unit_, small) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit_); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, small], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t }
  texture(0, gl.LINEAR); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, TONES, SHEETS, 0, gl.RED, gl.UNSIGNED_BYTE, voice)
  const SHADOW = [1024, 512], half = gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float')
  const shade = texture(1, gl.LINEAR_MIPMAP_LINEAR); gl.texStorage2D(gl.TEXTURE_2D, 11, half ? gl.RGBA16F : gl.RGBA8, ...SHADOW)
  const target = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shade, 0)

  const grid = [], index = []
  for (let r = 0; r <= ROWS; r++) for (let c = 0; c <= COLUMNS; c++) grid.push(c / COLUMNS * 2 - 1, r / ROWS)
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLUMNS; c++) { const a = r * (COLUMNS + 1) + c, b = a + COLUMNS + 1; index.push(a, a + 1, b, b, a + 1, b + 1) }
  const list = gl.createVertexArray(), order = new Float32Array(SHEETS * 4)
  gl.bindVertexArray(list)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const rows = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, rows); gl.bufferData(gl.ARRAY_BUFFER, order.byteLength, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW)
  const none = gl.createVertexArray(), field = [1.2, .9, LONG / 2 + 2.6, 3.4]

  // state: Float32Array of [lean, light, height] for each sheet. look: {yaw, pitch, far, lens, at, shift}
  function draw(state, look, colours) {
    const {width, height} = canvas
    if (!wide) colours = {...colours, ground: narrow(colours.ground)}
    const y = look.yaw, p = look.pitch, away = [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)], eye = look.at.map((v, n) => v + away[n] * look.far)
    const right = unit(cross([0, 1, 0], away)), up = cross(away, right), f = 1 / Math.tan(look.lens / 2)
    const turn = [right[0], up[0], away[0], 0, right[1], up[1], away[1], 0, right[2], up[2], away[2], 0, -dot(right, eye), -dot(up, eye), -dot(away, eye), 1]
    const near = .1, end = 60, lens = [f * height / width, 0, 0, 0, 0, f, 0, 0, -look.shift[0], -look.shift[1], -(end + near) / (end - near), -1, 0, 0, -2 * near * end / (end - near), 0]
    const view = multiply(lens, turn)
    // The ground needs the way back from the screen: the turn is orthogonal and the lens is simple.
    const spin = [right[0], right[1], right[2], 0, up[0], up[1], up[2], 0, away[0], away[1], away[2], 0, eye[0], eye[1], eye[2], 1]
    const open = [width / height / f, 0, 0, 0, 0, 1 / f, 0, 0, 0, 0, 0, -(end - near) / (2 * near * end), -look.shift[0] * width / height / f, -look.shift[1] / f, -1, (end + near) / (2 * near * end)]
    const back = multiply(spin, open)

    // Sheets do not cross each other, so the side the eye is on gives the order from back to front.
    let n = 0
    const put = i => { order[n++] = i / (SHEETS - 1); order[n++] = state[i * 3]; order[n++] = state[i * 3 + 1]; order[n++] = state[i * 3 + 2] }
    const faces = i => { const a = state[i * 3], x = (i / (SHEETS - 1) - .5) * LONG; return Math.cos(a) * (eye[0] - x) - Math.sin(a) * eye[1] > 0 }
    for (let i = SHEETS; i--;) if (!faces(i)) put(i)
    for (let i = 0; i < SHEETS; i++) if (faces(i)) put(i)
    gl.bindVertexArray(list); gl.bindBuffer(gl.ARRAY_BUFFER, rows); gl.bufferSubData(gl.ARRAY_BUFFER, 0, order)
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND)

    gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, ...SHADOW); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(shadows.made); gl.uniform1i(shadows.at.voice, 0); gl.uniform3fv(shadows.at.sun, SUN); gl.uniform4fv(shadows.at.field, field)
    gl.blendFunc(gl.ONE, gl.ONE); gl.drawElementsInstanced(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0, SHEETS)
    gl.activeTexture(gl.TEXTURE1); gl.generateMipmap(gl.TEXTURE_2D)

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height)
    gl.disable(gl.BLEND); gl.useProgram(floor.made); gl.bindVertexArray(none)
    gl.uniform1i(floor.at.shadow, 1); gl.uniformMatrix4fv(floor.at.back, false, back); gl.uniform3fv(floor.at.eye, eye); gl.uniform4fv(floor.at.field, field); gl.uniform2f(floor.at.size, width, height); gl.uniform1f(floor.at.dark, colours.dark)
    for (const name of ['ground', 'tint_', 'spill']) gl.uniform3fv(floor.at[name], colours[name])
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.useProgram(sheets.made); gl.bindVertexArray(list)
    gl.uniform1i(sheets.at.voice, 0); gl.uniform3fv(sheets.at.sun, SUN); gl.uniform3fv(sheets.at.eye, eye); gl.uniformMatrix4fv(sheets.at.view, false, view)
    for (const name of ['clear_', 'low', 'high', 'glow']) gl.uniform3fv(sheets.at[name], colours[name])
    gl.uniform1f(sheets.at.body, colours.body); gl.uniform1f(sheets.at.rim, colours.rim)
    gl.drawElementsInstanced(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0, SHEETS)
  }
  return {gl, wide, draw}
}
