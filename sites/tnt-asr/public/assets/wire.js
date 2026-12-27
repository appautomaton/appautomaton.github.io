// The voice on its way into the terminal: one wire, wound into a coil. The louder the voice, the
// wider the coil, and in silence it is a straight line. All lengths are CSS pixels. The wire is
// built once, and a frame only needs the width of the coil at a few places along it.
export const PLACES = 224 // widths along the wire, from the terminal to the edge of the window
const PITCH = 5.4, STEPS = 40, SIDES = 6, TURNS = 340

export const PAINTS = {
  day: {low: [.88, .10, .02], high: [1, .40, .07], quiet: [.96, .27, .05], far: [1, .66, .40], shade: [.10, .16, .10, .20], shine: .5},
  night: {low: [.86, .17, .05], high: [1, .56, .22], quiet: [.95, .36, .11], far: [.20, .16, .09], shade: [0, .02, .01, .62], shine: .5},
}

const SHARED = `#version 300 es
precision highp float;
uniform vec2 size; uniform vec3 port; uniform float reach, lift, thick, tall; uniform vec4 wide[${PLACES / 4}];
float at(int n) { n = clamp(n, 0, ${PLACES - 1}); return wide[n >> 2][n & 3]; }
float width(float d) { float p = clamp(d / reach, 0., 1.) * ${PLACES - 1}., f = fract(p); int n = int(p); return mix(at(n), at(n + 1), f * f * (3. - 2. * f)); }
// From the terminal to the edge of the window. On a phone it first rises by lift and turns a corner.
// On its way it sags a little and comes towards the reader.
const float BEND = 22.;
vec3 axis(float d) {
  vec2 p = vec2(0.); float e = d;
  if (lift > 0.) {
    float up = lift - BEND, a = clamp((d - up) / BEND, 0., 1.5708);
    p = vec2(-BEND * (1. - cos(a)), -min(d, up) - BEND * sin(a)); e = max(0., d - up - BEND * 1.5708);
  }
  float far = e / 1000.;
  return port + vec3(p.x - e, p.y + 108. * far * exp(-2.5 * far), 210. * far * far / (.35 + far));
}
vec4 look(vec3 p) { float w = (1500. - p.z) / 1500.; vec2 c = vec2(port.x - min(reach, 720.) * .56, port.y), q = c + (p.xy - c) / w; return vec4(q.x / size.x * 2. - 1., 1. - q.y / size.y * 2., -p.z / 1200., 1.); }
`
const WIRE_VERTEX = SHARED + `
layout(location=0) in vec2 a; out vec3 n, v; out float loud, d, back;
const float PI = 3.14159265;
vec3 out_(float t) { float r = t * 2. * PI / ${STEPS}. + .4, d = t * ${(PITCH / STEPS).toFixed(6)}; vec2 g = normalize(axis(d + .5).xy - axis(d - .5).xy); return vec3(vec2(-g.y, g.x) * cos(r), sin(r)); }
vec3 wire(float t) { float d = t * ${(PITCH / STEPS).toFixed(6)}; return axis(d) + out_(t) * width(d); }
void main() {
  float t = min(a.x, reach / ${(PITCH / STEPS).toFixed(6)}); d = t * ${(PITCH / STEPS).toFixed(6)};
  vec3 p = wire(t), along = normalize(wire(t + .5) - wire(t - .5)), o = out_(t);
  vec3 side = normalize(o - along * dot(o, along)), up = cross(along, side);
  float r = a.y * 2. * PI / ${SIDES}.;
  n = side * cos(r) + up * sin(r); loud = width(d) / tall; back = o.z;
  vec3 place = p + n * thick; v = vec3(port.x - 340., port.y, 1500.) - place;
  gl_Position = look(place);
}`
const WIRE_FRAGMENT = `#version 300 es
precision highp float;
in vec3 n, v; in float loud, d, back; out vec4 o; uniform vec3 low, high, quiet, far; uniform float shine;
void main() {
  vec3 N = normalize(n), V = normalize(v), L = normalize(vec3(-.35, -.85, .62));
  float light = .5 + .5 * dot(N, L), gloss = pow(max(0., dot(N, normalize(L + V))), 46.), rim = pow(1. - max(0., dot(N, V)), 3.);
  vec3 c = mix(quiet, mix(high, low, smoothstep(.25, .95, loud)), smoothstep(0., .22, loud));
  // The half of the coil that is turned away lies in its own shade and in the air.
  float away = smoothstep(.35, -.9, back) * smoothstep(.04, .3, loud);
  c *= mix(.62, 1.14, light); c = mix(c, far, away * .62);
  c += shine * gloss * (1. - away) + rim * .10 * high;
  o = vec4(pow(clamp(c, 0., 1.), vec3(1. / 2.2)), 1.);
}`
const SHADE_VERTEX = SHARED + `
layout(location=0) in vec2 a; out float across, half_, there;
void main() {
  float d = a.x * reach, r = width(d); there = lift > 0. ? smoothstep(lift, lift + 60., d) : 1.; half_ = r * .8 + 20.;
  vec3 p = axis(d) + vec3(20., 40. + r * .28, -40.); p.y += a.y * (half_ + 44.); across = a.y * (half_ + 44.);
  gl_Position = look(p);
}`
const SHADE_FRAGMENT = `#version 300 es
precision highp float;
in float across, half_, there; out vec4 o; uniform vec4 shade;
void main() { float e = 1. - smoothstep(half_ * .15 - 20., half_ + 44., abs(across)); float body = smoothstep(22., 70., half_); o = vec4(shade.rgb, 1.) * shade.a * there * e * e * mix(.34, .8, body); }`

export function build(canvas) {
  const gl = canvas.getContext('webgl2', {alpha: true, antialias: true, powerPreference: 'high-performance'})
  if (!gl) return null
  const program = (vertex, fragment) => {
    const made = gl.createProgram(), at = {}
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(made, s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(s)) }
    gl.linkProgram(made)
    if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(made))
    for (let n = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); n--;) { const name = gl.getActiveUniform(made, n).name; at[name.replace('[0]', '')] = gl.getUniformLocation(made, name) }
    return {made, at}
  }
  const mesh = (points, order) => {
    const set = gl.createVertexArray()
    gl.bindVertexArray(set)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(order), gl.STATIC_DRAW)
    return set
  }
  const wire = program(WIRE_VERTEX, WIRE_FRAGMENT), shade = program(SHADE_VERTEX, SHADE_FRAGMENT)
  const points = [], order = [], strip = [], steps = []
  for (let t = 0; t <= TURNS * STEPS; t++) for (let s = 0; s < SIDES; s++) {
    points.push(t, s)
    if (t < TURNS * STEPS) { const a = t * SIDES + s, b = t * SIDES + (s + 1) % SIDES; order.push(a, b, a + SIDES, b, b + SIDES, a + SIDES) }
  }
  for (let n = 0; n <= 240; n++) { strip.push(n / 240, -1, n / 240, 1); if (n < 240) steps.push(n * 2, n * 2 + 1, n * 2 + 2, n * 2 + 1, n * 2 + 3, n * 2 + 2) }
  const coil = mesh(points, order), ground = mesh(strip, steps)

  return {
    draw({size, port, reach, lift, widths, tall, thick}, paint) {
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      const set = ({made, at}) => {
        gl.useProgram(made)
        gl.uniform2f(at.size, ...size); gl.uniform3f(at.port, ...port, 0); gl.uniform1f(at.reach, reach); gl.uniform1f(at.lift, lift); gl.uniform1f(at.tall, tall); gl.uniform1f(at.thick, thick)
        gl.uniform4fv(at.wide, widths)
        for (const name of ['low', 'high', 'quiet', 'far']) if (at[name]) gl.uniform3fv(at[name], paint[name])
        if (at.shade) gl.uniform4fv(at.shade, paint.shade)
        if (at.shine) gl.uniform1f(at.shine, paint.shine)
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST)
      set(shade); gl.bindVertexArray(ground); gl.drawElements(gl.TRIANGLES, steps.length, gl.UNSIGNED_INT, 0)
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST)
      set(wire); gl.bindVertexArray(coil)
      gl.drawElements(gl.TRIANGLES, Math.min(TURNS * STEPS, Math.ceil(reach / PITCH * STEPS)) * SIDES * 6, gl.UNSIGNED_INT, 0)
    },
  }
}
