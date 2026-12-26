// Four synthetic voices talk about lunch. One megaphone, four spot inks, and the real sound.
//
// mlx-speech.json holds the talk as syllables, loudness and pitch, one tape for each voice.
// mlx-speech.bin holds the megaphone (Megaphone_01, CC0, polyhaven.com), cut down to 5000 triangles.

export const type = {
  family: 'Clash Display',
  weight: 700,
  size: 1,
  spacing: '-0.025em',
  ink: {day: '#14226b', night: '#fff3dc'},
}

const MESH_VS = `#version 300 es
layout(location=0) in vec3 place; layout(location=1) in vec4 skin;
uniform mat3 turn; uniform vec3 at; uniform vec4 lens; uniform vec2 px; uniform float fat;
out vec3 N, V; out float light;
void main(){
  vec3 v = turn*place*lens.x + at; N = turn*skin.xyz; light = skin.w; V = vec3(0,0,lens.y) - v;
  float w = (lens.y - v.z)/lens.y;
  vec4 c = vec4(v.xy*lens.zw, 0., w); c.z = -v.z*.0025*w;
  c.xy += normalize(N.xy + 1e-5)*fat*px*w;
  gl_Position = c;
}`

// The mesh pass writes how much ink each plate wants, not a colour: red is pink, green is blue, blue is mint.
const MESH_FS = `#version 300 es
precision highp float;
in vec3 N, V; in float light; uniform float fat, night; out vec4 o;
float lit(vec3 n, vec3 l){ return dot(n, normalize(l))*.5 + .5; }
void main(){
  vec3 n = normalize(N), v = normalize(V); if(!gl_FrontFacing) n = -n;
  float graze = pow(1. - abs(dot(n, v)), 3.), a = light;
  if(night < .5){
    if(fat > 0.){ o = vec4(0., 1., 0., 1.); return; }
    float shade = 1. - lit(n, vec3(-.55, .8, .5))*(.35 + .65*a), warm = 1. - lit(n, vec3(.75, .15, .55))*(.6 + .4*a);
    float blue = max(shade*1.7 - .5, graze*.9), pink = smoothstep(.22, .85, warm)*.95;
    o = vec4(pink, blue, 0., 1.);
  } else {
    if(fat > 0.){ o = vec4(0., 0., 0., 1.); return; }
    float key = lit(n, vec3(-.55, .8, .5))*(.45 + .55*a), side = lit(n, vec3(.8, -.1, .6))*(.4 + .6*a);
    o = vec4(smoothstep(.35, .95, key), smoothstep(.2, .85, side) + graze*.5, smoothstep(.6, .95, key)*.8, 1.);
  }
}`

const FULL_VS = `#version 300 es
void main(){ gl_Position = vec4(vec2(gl_VertexID&1, gl_VertexID>>1)*4. - 1., 0., 1.); }`

const PRINT_FS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D mesh, tape, grain;
uniform vec2 size, mouth; uniform float px, night, seed, kick;
uniform vec4 head, loud, count, span; uniform vec2 slip[4];
out vec4 o;
const float PI = 3.14159265;

// tape: rows 0 to 3 are contours (loudness, pitch, syllable), rows 4 to 7 are syllables (peak, start, end, loudness).
vec4 contour(int v, float t){
  float n = span[v]*.5; t = mod(t*.5, n); int i = int(t); int j = i + 1 >= int(n) ? 0 : i + 1;
  vec4 a = texelFetch(tape, ivec2(i, v), 0), b = texelFetch(tape, ivec2(j, v), 0);
  return vec4(mix(a.xy, b.xy, fract(t)), a.z, 0.);
}
vec4 syllable(int v, int i){ int n = int(count[v]); return texelFetch(tape, ivec2((i + n)%n, v + 4), 0); }
float near(float d, float n){ return d - n*round(d/n); }

float screen(vec2 p, float angle, float pitch){
  float c = cos(angle), s = sin(angle); vec2 q = mat2(c, -s, s, c)*p*2.*PI/pitch;
  return .5 - .25*(cos(q.x) + cos(q.y));
}
float dots(vec2 p, float angle, float pitch, float tone){
  float w = 1.3/(pitch*px); return smoothstep(-w, w, tone*(1. + 2.*w) - w - screen(p, angle, pitch));
}
float edge(float d){ return clamp(.5 - d*px, 0., 1.); }
// The same for a shape whose distance is only roughly right. The step hides the seam where the angle wraps around.
float rough(float d){ return clamp(.5 - d/max(length(vec2(dFdx(d), dFdy(d))), 1e-4), 0., 1.)*step(d, 4.); }
vec4 meshAt(vec2 p){ return texture(mesh, p*px/size + .5); }

// Every voice is drawn in log-polar space around the mouth, so a shape keeps its form as it flies out and grows.
vec2 fly(vec2 p){ vec2 v = p - mouth; return vec2(log(max(length(v), .5)), atan(-v.x, v.y)); }

// The tacos: a hard, crunchy burst. One turn is the whole tape and each spike is one syllable.
float burst(vec2 p){
  vec2 q = fly(p); float r = exp(q.x), t = q.y/(2.*PI)*span.z + head.z;
  vec4 s = syllable(2, int(contour(2, t).z));
  float d = near(t - s.x, span.z), half_ = d < 0. ? near(s.x - s.y, span.z) : near(s.z - s.x, span.z);
  float hush = smoothstep(1.35, .5, abs(q.y - 2.45));   // The name of the project stands down there.
  float tall = s.w*mix(1.05, .1, hush)*loud.z, f = max(0., 1. - abs(d)/max(half_, 1.));
  float slope = tall/(max(half_, 1.)*2.*PI/span.z);
  return (q.x - log(132.) - tall*f)*r/sqrt(1. + slope*slope);
}
// The meeting: square slabs, one for each syllable.
vec2 slabs(vec2 p){
  vec2 q = fly(p); float r = exp(q.x), k = 118., t = head.x - (q.x - 4.6)*k;
  vec4 s = syllable(0, int(contour(0, t).z));
  float d = near(t - s.x, span.x), len = (d < 0. ? near(s.x - s.y, span.x) : near(s.z - s.x, span.x)) - 2.6;
  float wide = (.2 + .62*s.w*s.w)*loud.x;
  float a = (abs(d) - len)/k, b = abs(q.y + .5) - wide;
  return vec2(max(a, b)*r, s.w);
}
// The ramen: five strands that move together, the way the harmonics of a voice do.
vec2 strands(vec2 p){
  vec2 q = fly(p); float r = exp(q.x), k = 74., x = q.x - 2.9, t = head.y - x*k;
  vec4 c = contour(1, t), c2 = contour(1, t + 4.);
  float grow = smoothstep(0., 1.6, x);
  float mid = 1.06 - x*.2 + (c.y - .5)*.5*grow, slope = -.2 - (c2.y - c.y)*.5*grow*k/4.;
  float gap = .15*loud.y, y = q.y - mid, j = clamp(round(y/gap), -2., 2.);
  float thick = (.014 + .06*c.x)*loud.y;
  return vec2((abs(y - j*gap) - thick)*r/sqrt(1. + slope*slope), c.x);
}
float melt(float a, float b, float k){ float h = max(k - abs(a - b), 0.)/k; return min(a, b) - h*h*k*.25; }
// The salad: a leaf. Each syllable is a lobe, left and right in turn.
float leaf(vec2 p){
  vec2 q = fly(p); float r = exp(q.x), k = 104., x = q.x - 3.1, t = head.w - x*k;
  int id = int(contour(3, t).z); vec2 m = vec2(x, q.y - 1.47 - .1*sin(x*1.5 - .9));
  float d = abs(m.y) - .05;
  for(int i = -3; i <= 3; i++){
    vec4 s = syllable(3, id + i); float at = x + near(t - s.x, span.w)/k; int n = (id + i + 280);
    float side = (n & 1) == 0 ? 1. : -1., reach = (.17 + .31*s.w*s.w)*loud.w*(side > 0. ? .8 : 1.);
    vec2 g = m - vec2(at - .1, 0.), dir = normalize(vec2(.85, side));
    float h = clamp(dot(g, dir)/reach, 0., 1.);
    d = melt(d, length(g - dir*reach*h) - .04 - .06*h, .11);
  }
  return d*r;
}

void main(){
  vec2 p = (gl_FragCoord.xy - size*.5)/px;
  vec4 g = texture(grain, gl_FragCoord.xy/512.), g2 = texture(grain, p/900. + seed);
  vec2 py = p + slip[0], pp = p + slip[1], pm = p + slip[2], pb = p + slip[3];

  float yellow = edge(burst(py))*(1. - meshAt(py).a);
  vec2 S = strands(pp); vec4 M = meshAt(pp);
  float pink = max(edge(S.x), dots(pp, .26, 5.6, M.r)*M.a);
  vec4 T = meshAt(pm); float mint = max(rough(leaf(pm)), dots(pm, .9, 5.6, T.b)*T.a);
  vec4 K = meshAt(pb); vec2 B = slabs(pb);
  float blue = max(edge(B.x)*(1. - K.a)*dots(pb, 1.31, 9., B.y*1.3 - .1), dots(pb, 1.31, 5.6, K.g)*K.a);

  // Pink dots warm the burst around the horn. They keep off the other voices, where they would only make mud.
  float glow = clamp(.66 - (length(pp - mouth) - 92.)/(120. + 110.*kick), 0., .62 + .16*kick);
  glow *= yellow*(1. - M.a)*(1. - mint)*(1. - blue)*smoothstep(1., 16., S.x);
  pink = max(pink, dots(pp, .26, 11., glow));

  // Riso ink is thin where the drum ran dry, and never quite covers the tooth of the paper.
  float dry = g2.r*.6 + g2.g*.4;
  vec4 ink = vec4(yellow, pink, mint, blue)*(1. - smoothstep(.7, .98, g.x*.55 + dry*.6)*vec4(.22, .45, .45, .55)*(1. - night*.55))*(.97 + .03*g.y);

  vec3 c;
  if(night < .5){
    c = vec3(.975, .958, .918) - (g.z - .5)*.02 - (g2.b - .5)*.015;
    c *= mix(vec3(1), mix(vec3(1., .79, .01), vec3(1., .84, .03), seed), ink.x);
    c *= mix(vec3(1), mix(vec3(.45, .9, .79), vec3(.5, .92, .71), seed), ink.z);
    c *= mix(vec3(1), mix(vec3(1., .36, .66), vec3(1., .34, .76), seed), ink.y);
    c *= mix(vec3(1), vec3(.11, .28, .8), ink.w);
    // Real inks do not multiply like filters. Pink stays warm on yellow, and blue stays green on it.
    c += ink.x*ink.y*(1. - ink.w)*vec3(0, .16, .16) + ink.x*ink.w*vec3(-.06, .24, .24) + ink.y*ink.w*vec3(.2, .03, .06);
  } else {
    c = vec3(.035, .045, .1) + (g.z - .5)*.012;
    c = mix(c, vec3(1., .79, .14), ink.x*.97);
    c = c*(1. - ink.w*.72) + vec3(.2, .4, 1.)*ink.w*.9;
    c = c*(1. - ink.z*.72) + mix(vec3(.22, .96, .8), vec3(.3, .98, .66), seed)*ink.z*.9;
    c = c*(1. - ink.y*.72) + mix(vec3(1., .3, .62), vec3(1., .28, .74), seed)*ink.y*.9;
  }
  o = vec4(c, 1);
}`

export async function poster({canvas, base, seed}) {
  const [talk, raw] = await Promise.all([
    fetch(new URL('mlx-speech.json', base)).then(r => r.json()),
    fetch(new URL('mlx-speech.bin', base)).then(r => r.arrayBuffer()),
  ])
  const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false})

  const program = (vs, fs) => {
    const p = gl.createProgram()
    for (const [kind, code] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(kind)
      gl.shaderSource(s, code); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    const places = {}
    return {use: () => gl.useProgram(p), at: k => places[k] ??= gl.getUniformLocation(p, k)}
  }
  const texture = (unit, filter, wrap) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, wrap)
    return t
  }

  // The megaphone.
  const [points, faces] = new Uint32Array(raw, 0, 2), places = new Int16Array(raw, 8, points * 3)
  const skins = new Int8Array(raw, 8 + points * 6, points * 4), steps = new Int16Array(raw, 8 + points * 10, faces * 3)
  const place = new Int16Array(points * 4), skin = new Int8Array(points * 4), order = new Uint16Array(faces * 3)
  for (let i = 0; i < points; i++) {
    for (let k = 0; k < 3; k++) place[i * 4 + k] = places[k * points + i]
    for (let k = 0; k < 4; k++) skin[i * 4 + k] = skins[k * points + i]
  }
  for (let i = 0, v = 0; i < order.length; i++) order[i] = v += steps[i]
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  for (const [slot, data, kind, n] of [[0, place, gl.SHORT, 3], [1, skin, gl.BYTE, 4]]) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, n, kind, true, kind === gl.SHORT ? 8 : 4, 0)
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW)
  const empty = gl.createVertexArray()

  // The tapes.
  const WIDE = 512, tape = new Float32Array(WIDE * 8 * 4), {voices, turns} = talk
  voices.forEach((v, row) => {
    v.loud.forEach((l, i) => tape.set([l / 99, v.pitch[i] / 99], (row * WIDE + i) * 4))
    v.syllables.forEach(([from, to, peak, l], i) => tape.set([peak, from, to, l / 99], ((row + 4) * WIDE + i) * 4))
    for (let i = 0; i < v.loud.length; i++) {
      const gap = s => { const d = i * 2 - s[2]; return Math.abs(d - v.length * Math.round(d / v.length)) }
      let best = 0
      v.syllables.forEach((s, k) => {
        const inside = [0, v.length, -v.length].some(o => i * 2 + o >= s[0] && i * 2 + o < s[1])
        const held = v.syllables[best], was = [0, v.length, -v.length].some(o => i * 2 + o >= held[0] && i * 2 + o < held[1])
        if (inside && !was || inside === was && gap(s) < gap(held)) best = k
      })
      tape[(row * WIDE + i) * 4 + 2] = best
    }
  })
  texture(1, gl.NEAREST, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, WIDE, 8, 0, gl.RGBA, gl.FLOAT, tape)

  // One noise, read small for the tooth of the paper and large for the blots in the ink. Every visit gets the same stock.
  const G = 512, grain = new Uint8Array(G * G * 4)
  let state = 7
  const random = () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff
  for (let i = 0; i < grain.length; i++) grain[i] = random() * 255
  texture(2, gl.LINEAR, gl.REPEAT)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, G, G, 0, gl.RGBA, gl.UNSIGNED_BYTE, grain)

  const plate = texture(0, gl.LINEAR, gl.CLAMP_TO_EDGE), smooth = gl.createFramebuffer(), flat = gl.createFramebuffer()
  const color = gl.createRenderbuffer(), depth = gl.createRenderbuffer()
  const meshP = program(MESH_VS, MESH_FS), printP = program(FULL_VS, PRINT_FS)

  let W = 1, H = 1, px = 1, spot = [0, 0]
  const turnOf = (yaw, pitch, roll) => {
    const [a, b, c, d, e, f] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)]
    const m = [[a, 0, b], [d * b, c, -d * a], [-c * b, d, c * a]]
    return [m[0].map((v, i) => v * e - m[1][i] * f), m[0].map((v, i) => v * f + m[1][i] * e), m[2]]
  }

  // The talk with its long silences cut to a breath. Each voice has its own tape, and it moves only while that voice speaks.
  const BREATH = 34, marks = []
  let length = 0
  for (const [voice, from, to] of turns) { marks.push({voice, from, to, start: length}); length += to - from + BREATH }
  const listen = time => {
    // Start just after the first voice has asked for lunch, so its words are already in the air.
    const t = time * 100 + 238, lap = Math.floor(t / length), now = t - lap * length, heads = voices.map(v => lap * v.length), on = [0, 0, 0, 0]
    for (const m of marks) {
      heads[m.voice] += Math.min(Math.max(now - m.start, 0), m.to - m.from)
      const inside = now - m.start, left = m.to - m.from - inside
      if (inside > -12 && left > -12) on[m.voice] = Math.max(0, Math.min(1, (inside + 12) / 24, (left + 12) / 24))
    }
    return {heads: heads.map((h, i) => h % voices[i].length), on}
  }

  return {
    size(width, height, density) {
      W = canvas.width = Math.round(width * density); H = canvas.height = Math.round(height * density)
      // The wide canvas is cropped at rest. The phone shows all of it.
      const cropped = width > 600
      spot = cropped ? [140, -52] : [150, -8]
      px = Math.min(width * (cropped ? .58 : 1) / 476, height * (cropped ? .78 : 1) / 374) * density
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, plate)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
      gl.bindRenderbuffer(gl.RENDERBUFFER, color); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.RGBA8, W, H)
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.DEPTH_COMPONENT24, W, H)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth)
      gl.bindFramebuffer(gl.FRAMEBUFFER, flat)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, plate, 0)
    },

    draw({time, near, x, y, night}) {
      const {heads, on} = listen(time)
      const volumes = heads.map((h, i) => {
        const l = voices[i].loud, k = Math.floor(h / 2), a = l[k % l.length], b = l[(k + 1) % l.length]
        return on[i] * (a + (b - a) * (h / 2 - k)) / 99
      })
      const kick = Math.max(...volumes) * near

      // The megaphone, close to a wide lens.
      const turn = turnOf(.95 + x * .16, -.52 - y * .12, -.02 + kick * .02), scale = 172 * (1 + kick * .025), lens = 360
      const at = [spot[0] + kick * 3, spot[1] - kick * 3, 0]
      const show = v => {
        const q = turn.map((row, i) => (row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) * scale + at[i])
        return [q[0] * lens / (lens - q[2]), q[1] * lens / (lens - q[2])]
      }
      const mouth = show([-.72, .155, 0])

      gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
      gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.bindVertexArray(vao)
      meshP.use()
      gl.uniformMatrix3fv(meshP.at('turn'), true, turn.flat())
      gl.uniform3fv(meshP.at('at'), at)
      gl.uniform4f(meshP.at('lens'), scale, lens, 2 * px / W, 2 * px / H)
      gl.uniform2f(meshP.at('px'), 2 * px / W, 2 * px / H)
      gl.uniform1f(meshP.at('night'), night ? 1 : 0)
      for (const [side, fat] of [[gl.FRONT, 1.4], [gl.BACK, 0]]) {
        gl.cullFace(side); gl.uniform1f(meshP.at('fat'), fat)
        gl.drawElements(gl.TRIANGLES, order.length, gl.UNSIGNED_SHORT, 0)
      }
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, smooth); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat)
      gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)

      gl.viewport(0, 0, W, H); gl.bindVertexArray(empty); printP.use()
      gl.uniform1i(printP.at('mesh'), 0); gl.uniform1i(printP.at('tape'), 1); gl.uniform1i(printP.at('grain'), 2)
      gl.uniform2f(printP.at('size'), W, H); gl.uniform2fv(printP.at('mouth'), mouth)
      for (const [k, v] of Object.entries({px, night: night ? 1 : 0, seed, kick})) gl.uniform1f(printP.at(k), v)
      gl.uniform4fv(printP.at('head'), heads)
      gl.uniform4fv(printP.at('loud'), on.map((v, i) => 1 + near * (v * .3 - .12 + volumes[i] * .24)))
      gl.uniform4fv(printP.at('count'), voices.map(v => v.syllables.length))
      gl.uniform4fv(printP.at('span'), voices.map(v => v.length))
      gl.uniform2fv(printP.at('slip'), [[1.6, -1.1], [-1.3, 1.2], [-.6, -1.8], [0, 0]].flatMap(([a, b], i) => {
        const pull = [4, -5.5, 6.5, 0][i]
        const wander = seed * 6.28 + i * 2   // No two prints line up the same way.
        return [a + Math.cos(wander) * .6 + x * pull, b + Math.sin(wander) * .6 + y * pull * .8]
      }))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
  }
}
