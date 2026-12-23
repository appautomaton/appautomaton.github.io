/* SPDX-License-Identifier: AGPL-3.0-only
 *
 * Draws the cloth and the threads with WebGL 2. Nothing here knows about the page: it is told where each
 * row of the cloth hangs, where the light stands and how far the song has got, and it draws one picture.
 */
import {ENDS, PICKS, YARN, linear} from './weave.js';

const ROWS = 90, COLS = 64;
export const HEM = 14, FRINGE = 26;    // Plain picks before the first note and after the last, and the loose ends below them.

const SILK = `
uniform vec3 yarn[10];
uniform vec3 lamp;                     // Where the light comes from. It follows the pointer a little.
float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
// Fine lines along a thread: they change quickly across it and slowly along it. A closed ring repeats after \`ring\` steps.
float fibre(vec2 at, float ring) {
  vec2 i = floor(at), f = fract(at); f = f * f * (3. - 2. * f); vec2 j = i + 1.; if (ring > 0.) { i.y = mod(i.y, ring); j.y = mod(j.y, ring); }
  return mix(mix(hash(i), hash(vec2(j.x, i.y)), f.x), mix(hash(vec2(i.x, j.y)), hash(j), f.x), f.y);
}
vec3 tone(vec3 c) { return pow(1. - exp(-c * 1.12), vec3(1. / 2.2)); }
// The body of a silk thread takes the light softly. Its fibres throw it back in a band that lies across them.
vec3 silk(vec3 dye, vec3 normal, vec3 tangent, float shift, float gloss) {
  vec3 halfway = normalize(lamp + vec3(0, 0, 1));
  float body = clamp(dot(normal, lamp) * .85 + .15, 0., 1.), facing = clamp(dot(normal, halfway), 0., 1.);
  float along = dot(normalize(tangent + normal * shift), halfway), b = max(0., 1. - along * along);
  float b2 = b * b, b4 = b2 * b2, b16 = b4 * b4 * b4 * b4, f3 = facing * facing * facing;
  float wide = b4 * b2 * f3, narrow = b16 * b16 * b2 * b * f3 * f3 * facing;
  return dye * (.10 + .80 * body * body) + dye * wide * gloss * .55 + mix(dye, vec3(dot(dye, vec3(.4))) + dye, .5) * narrow * gloss * 1.1;
}`;

const CLOTH_VERTEX = `#version 300 es
precision highp float; precision highp int;
uniform vec4 row[${ROWS + 1}];         // Middle, width, pick, light.
uniform vec4 hang[${ROWS + 1}];        // Folds, place on the page, how tightly it is gathered, how far its notes step back.
uniform vec2 view, reach; uniform vec4 plate, lens, touch; uniform int mode; uniform float sway, now;
out vec2 cloth, place, local, fold; out vec4 how;
// How steeply the cloth leans at this point. Wide folds where it hangs free, narrow pleats where it is gathered.
vec2 lean(float u, float y, float folds, float gathered) {
  float a = 6.2832 * u, s = y * .0019;
  float wide = 1.5 * cos(a * 1.15 + .9 + s) + 1.15 * cos(a * 2.3 - .9 - s * 1.7) + .7 * cos(a * 3.9 + 2.3 + s * 2.1);
  float tight = 3.2 * cos(a * 3. + sin(s * 3.) * 1.2) + 1.4 * cos(a * 5. - s * 2.);
  float down = (.5 * sin(a * 1.15 + .9 + s) - .45 * sin(a * 2.3 - .9 - s * 1.7)) * folds + sway * 1.1 * sin(y * .016 - now * 7. + a * .5);
  return vec2(mix(wide, tight, gathered) * folds, down) * .40;
}
void main() {
  fold = vec2(0);
  if (mode == 1) {                     // A plate: a flat piece of the cloth seen from close up.
    vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); local = c * 2. - 1.;
    place = plate.xy + c * plate.zw; cloth = lens.xy + local * lens.zw; how = vec4(1, 0, 0, 0);
  } else {
    int r = gl_InstanceID + (gl_VertexID & 1); float u = float(gl_VertexID >> 1) / ${COLS}.;
    vec4 a = row[r], b = hang[r]; float y = mix(reach.x, reach.y, float(r) / ${ROWS}.), x = a.x + (u - .5) * a.y;
    x += (sin(b.y * .0043 + now * .7) * (2. + 9. * sway) + sin(b.y * .011 - now * 1.9 + u * 2.) * 5. * sway) * b.x;
    vec2 away = vec2(x, y) - touch.xy; x += touch.z * exp(-dot(away, away) / 26000.);
    place = vec2(x, y); cloth = vec2(u * ${ENDS}., a.z); how = vec4(a.w, b.xyz); local = vec2(u, b.w);
    vec2 pull = place - touch.xy; fold = lean(u, b.y, b.x, b.z) + pull * touch.w * exp(-dot(pull, pull) / 9000.) * .02;
  }
  gl_Position = vec4(place / view * vec2(2, -2) + vec2(-1, 1), 0, 1);
}`;

const CLOTH_FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
in vec2 cloth, place, local, fold; in vec4 how; out vec4 paint;
uniform usampler2D cells; uniform sampler2D average, ground; uniform int mode;
uniform float fell;                    // The pick up to which the cloth is woven.
uniform float play;                    // The pick that is sounding, or a negative number.
uniform vec4 alone; uniform float dim; // Parts that are lit by themselves, and how far the others have stepped back.
uniform float sway, now, circle; uniform vec4 lens;
${SILK}
const float ENDS = ${ENDS}., PICKS = ${PICKS}., HEM = ${HEM}., FRINGE = ${FRINGE}.;
uint kind(uvec4 c) { return c.a & 7u; }                                            // 1 a note, 2 a call, 3 a kick, 4 a letter.
bool raised(uvec4 c) { uint k = kind(c); return k == 1u || k == 2u || k == 4u; }

// The stretched warp before anything is woven into it, and the loose ends after the last pick.
vec4 warpThread(float x, float middle, float width, float step_, vec3 lie, float extra) {
  float d = abs(middle - ENDS * .5) / (ENDS * .5);
  vec3 c = d < .34 ? mix(yarn[2], yarn[3], d / .34) : mix(yarn[3], yarn[4], (d - .34) / .66);
  float line = mix(1. - smoothstep(width - step_, width + step_, abs(x)), width * 2., smoothstep(.35, .9, step_));
  float lit = .16 + .7 * pow(max(0., dot(lie, normalize(lamp + vec3(0, 0, 1)))), 10.);
  return vec4(tone(c * lit * how.x * (1. + extra) * (.70 + .6 * hash(vec2(floor(middle), 3.)))) * line, line);
}

void main() {
  vec2 at = cloth; vec2 step_ = vec2(fwidth(cloth.x), fwidth(cloth.y)); float far = max(step_.x, step_.y);
  if (circle > 0.) { float r = length(local); if (r > 1.) discard; at -= local * lens.zw * .16 * r * r; }   // A lens bends what lies near its rim.
  float across = at.x / ENDS; if (across < 0. || across >= 1. || at.y < -HEM || at.y >= PICKS + HEM + FRINGE) { paint = vec4(0); return; }
  vec2 slope = mode == 1 ? vec2(.12, .1) * (at - lens.xy) / max(vec2(1), lens.zw) : fold;
  vec3 lie = normalize(vec3(-slope, 1.)); float side_ = max(.003, fwidth(across) * 1.5), edge = mode == 1 ? 1. : smoothstep(0., side_, across) * smoothstep(1., 1. - side_, across);

  if (at.y >= PICKS + HEM) {           // The warp ends, knotted in bunches of six, each cut a little differently.
    float t = (at.y - PICKS - HEM) / FRINGE, bunch = floor(at.x / 6.), middle = bunch * 6. + 3.;
    float swing = sin(now * 1.3 + bunch) * sway * 2. + (hash(vec2(bunch, 5.)) - .5) * 1.6; float x = at.x - swing * t * t * 2.;
    float squeeze = mix(1., .52, smoothstep(0., .3, t)), own = (x - middle) / squeeze + middle, end = floor(own);
    if (floor(own / 6.) != bunch || t > .72 + .28 * hash(vec2(end, 8.))) { paint = vec4(0); return; }
    paint = warpThread(fract(own) - .5, end + .5, .40, step_.x / squeeze, lie, .9 * (1. - t)) * edge; return;
  }
  ivec2 cell = ivec2(floor(at)); vec2 f = fract(at); bool plain = cell.y < 0 || cell.y >= int(PICKS);
  if (at.y > fell) {
    paint = warpThread(f.x - .5, floor(at.x) + .5, .23, step_.x, lie, 3.5 * exp(-(at.y - fell) / 4.) * step(0., play)) * edge; return;
  }
  vec3 dye = texelFetch(ground, ivec2(0, clamp(cell.y, 0, int(PICKS) - 1)), 0).rgb; dye *= dye;
  uvec4 c = plain ? uvec4(0) : texelFetch(cells, cell, 0); bool top = raised(c), cord = kind(c) == 3u;
  float mine = any(equal(alone, vec4(c.a >> 3))) ? 1. : 0., hush = mix(1., mine > 0. ? 1.35 : .13, dim), low_ = mix(1., .42, dim); if (mode == 0 && kind(c) != 2u) hush *= 1. - local.y;   // Behind words only the calls stay lit.

  // The ground is a twill of two over two under. Its ribs run outwards and down, beside the calls.
  float merged = smoothstep(.30, .8, far); vec3 near = vec3(0), glow = vec3(0), blur = vec3(0);
  if (merged < 1.) {
  bool right = at.x >= ENDS * .5; int turn = (right ? cell.x - cell.y + 8192 : cell.x + cell.y) & 3; bool warp = turn < 2 && !cord;
  float side = (warp ? f.x : f.y) - .5, run = warp ? (right ? float(1 - turn) : float(turn)) + f.y : float(turn - 2) + f.x; if (cord) run = mod(at.x, 4.) * .5;
  float arc = sin(3.1416 * clamp(run * .5, 0., 1.)), rnd = hash(vec2(warp ? float(cell.x) : float(cell.y) + 700., 1.)), round_ = side * 2.;
  float high = sqrt(max(0., 1. - round_ * round_)) * (.30 + .70 * arc), fine = smoothstep(.16, .05, far);
  float twist = sin(((warp ? f.y + float(cell.y) : f.x + float(cell.x)) * 2.4 + side * 2.2) * 6.2832) * fine, bend = cos(3.1416 * run * .5) * .5;
  vec3 N = normalize(vec3(lie.xy * 1.1 + (warp ? vec2(round_ * .8, -bend) : vec2(bend, round_ * .8)) * .62, 1.)), T = warp ? vec3(0, 1, -slope.y) : vec3(1, 0, -slope.x);
  vec3 low = dye * (warp ? .62 : 1.) * (.80 + .40 * rnd) * (1. + .22 * twist); if (cord) low = mix(dye * 1.5, yarn[6], float(c.g) / 255. * .42);
  if (cell.x == 0 || cell.x == int(ENDS) - 1) low = mix(low, yarn[6], .22);        // The edge is bound with a lighter end.
  near = silk(low, N, T, twist * .12, cord ? 2.4 : 2.6) * mix(.16, 1., high) * low_;

  // Threads that lie on top throw a soft shadow down and to the right.
  if (far < .4 && !plain) {
    ivec2 last = ivec2(ENDS, PICKS) - 1;
    if (raised(texelFetch(cells, clamp(cell - ivec2(1, 0), ivec2(0), last), 0))) near *= 1. - .55 * smoothstep(.75, 0., f.x);
    if (raised(texelFetch(cells, clamp(cell - ivec2(0, 1), ivec2(0), last), 0))) near *= 1. - .45 * smoothstep(.8, 0., f.y);
  }
  if (top) {
    float from = float(c.b >> 4), to = float(c.b & 15u); if (kind(c) == 4u) from = to = 1.;
    float light = float(c.g) / 255., lines = 0.;
    if (fine > 0.) lines = (fibre(vec2(f.x * 5. + float(cell.x) * 17., at.y * .5), 0.) * .55 + fibre(vec2(f.x * 13. + float(cell.x) * 31., at.y * .9), 0.) * .45 - .5) * fine;
    // Each stitch comes up out of the cloth, lies on it and goes down again. The ends narrow, and the threads lie close.
    float start = from + f.y, stop = to + 1. - f.y, tip = min(1., min(start, stop) / .85); tip = sqrt(max(0., 1. - (1. - tip) * (1. - tip)));
    float s = f.x - .5, w = mix(.30, .52, tip) + lines * .06, a = (1. - smoothstep(w - step_.x * .8, w + step_.x * .8, abs(s))) * smoothstep(0., max(.10, step_.y), min(start, stop) - .02);
    float r = clamp(s / w, -1., 1.), h = sqrt(1. - r * r * .9), whole = start + stop, tilt = from >= 15. || to >= 15. ? 0. : (start / whole - .5) * -min(1.5, 5. / whole);
    vec3 M = normalize(vec3(lie.xy * 1.1 + vec2(r * .62 + lines * .8, tilt * -.55), 1.));
    vec3 up = silk(yarn[c.r] * light * (1. + lines * .9) * 1.25, M, vec3(0, 1, tilt - slope.y), lines * .55, 1.3) * mix(.46, 1., h) * mix(.5, 1., tip) * hush;
    near = mix(near * mix(1., .5, tip), up, a);
    float age = play - at.y; if (play >= 0. && age > -1. && age < 40.) glow = yarn[c.r] * light * (2.6 * exp(-age / 3.) + .5 * exp(-age / 14.)) * a * hush;
  }

  }

  // From far away the threads merge, and only their colour and the folds are left.
  if (merged > 0.) {
  vec2 uv = vec2(at.x / ENDS, at.y / PICKS); vec3 mean = plain ? sqrt(dye) : textureGrad(average, uv, vec2(step_.x / ENDS, 0.), vec2(0., step_.y / PICKS)).rgb; mean *= mean;
  blur = silk(mean, lie, vec3(0, 1, -slope.y), 0., 1.5) * .74 * (top ? hush : low_);
  }
  vec3 col = (mix(near, blur, merged) + glow * mix(1., .6, merged)) * how.x;
  if (circle > 0.) {
    float r = length(local), aa = fwidth(r) * 1.4; col *= mix(1., .35, smoothstep(.80, 1., r)); col += vec3(.75, .7, 1.) * .5 * smoothstep(1. - circle * 2.2, 1. - circle * 1.6, r);
    edge = 1. - smoothstep(1. - aa, 1., r);
  }
  paint = vec4(tone(col * 1.9), 1.) * edge;
}`;

const THREAD_VERTEX = `#version 300 es
precision highp float;
in vec2 spot, normal; in vec4 info;    // Along, across, half its width, the length of a closed ring.
uniform vec2 view; uniform vec3 set; uniform vec4 pluck, hold; uniform float now;
out float along, across; flat out float ring; out vec2 out_;
void main() {
  along = info.x; across = info.y; ring = info.w; out_ = normal; vec2 at = spot;
  if (pluck.y != 0.) {                 // A plucked thread sends its bend both ways and rings until it is still.
    float t = now - pluck.z, d = along - pluck.x, g = pluck.w * (90. + 260. * t);
    at += normal * pluck.y * (exp(-pow((d - 900. * t) / g, 2.)) + exp(-pow((d + 900. * t) / g, 2.))) * exp(-t * 2.4) * cos(t * 46.);
  }
  if (hold.y != 0.) at.y += hold.y * clamp(along < hold.x ? (along - hold.z) / (hold.x - hold.z) : (hold.w - along) / (hold.w - hold.x), 0., 1.);   // Taut between its two ends, and pulled by a finger.
  vec2 q = (at + normal * info.y * info.z) * set.z + set.xy;
  gl_Position = vec4(q / view * vec2(2, -2) + vec2(-1, 1), 0, 1);
}`;

const THREAD_FRAGMENT = `#version 300 es
precision highp float;
in float along, across; flat in float ring; in vec2 out_; out vec4 paint;
uniform float drawn, ends, lit, which; uniform int cover;
${SILK}
void main() {
  float aa = fwidth(across) * .75, a = 1. - smoothstep(1. - aa * 2., 1., abs(across));
  if (along > drawn) discard;
  if (cover == 1) { paint = vec4(0, 0, 0, a); return; }                              // Clears a little room around a thread that passes over another.
  if (cover == 2) { paint = vec4(0, 0, 0, .62 * pow(1. - abs(across), 1.4)); return; }   // Its shadow on the cloth.
  float r = clamp(across, -1., 1.), h = sqrt(1. - r * r * .94), fine = smoothstep(7., 1.5, fwidth(along));
  // Two plies laid around each other, each of many fine fibres.
  float plies = ring > 0. ? ring / max(1., floor(ring / 30. + .5)) : 30., turn = fract(along / plies + asin(r * .98) * .30 + which * .37), roll = (turn * 2. - 1.) * fine;
  float ply = mix(1., sqrt(max(0., 1. - pow(turn * 2. - 1., 2.))), .85 * fine);
  float k = ring > 0. ? along / ring : along / 1000., R1 = ring > 0. ? floor(ring * .006 + 1.) : 6., R2 = ring > 0. ? floor(ring * .013 + 1.) : 13., R3 = ring > 0. ? floor(ring * .03 + 1.) : 30.; float w = ring > 0. ? 1. : 0.;
  float lines = (fibre(vec2(r * 3.5 + which * 19., k * R1), R1 * w) * .38 + fibre(vec2(r * 9. + which * 7., k * R2), R2 * w) * .36 + fibre(vec2(r * 21. + which * 3., k * R3), R3 * w) * .26 - .5) * fine;
  vec2 way = vec2(-out_.y, out_.x); vec3 N = normalize(vec3(out_ * (r * .72 + lines * .9) + way * roll * .38, 1.)), dye = yarn[2 + int(which)];
  vec3 col = silk(dye * (1.02 + lines) * mix(.42, 1., ply), N, vec3(way + out_ * .45, 0.), lines * .5, 1.05) * mix(.46, 1., h);
  col *= mix(1., .12, smoothstep(ends - 34., ends, along));                          // Where it goes down into the cloth.
  col += dye * lit * (.35 + .9 * h);
  paint = vec4(tone(col * 1.7), 1.) * a;
}`;

export class Loom {
  /** Throws when the browser has no WebGL 2, so that the page can fall back to a picture. The cloth comes later, with `fill`. */
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power'});
    if (!gl) throw new Error('WebGL 2 is not available.');
    Object.assign(this, {canvas, gl, sets: {}, rows: new Float32Array((ROWS + 1) * 4), hang: new Float32Array((ROWS + 1) * 4), empty: gl.createVertexArray()});
    this.weaving = this.build(CLOTH_VERTEX, CLOTH_FRAGMENT); this.spinning = this.build(THREAD_VERTEX, THREAD_FRAGMENT);
  }

  /** The driver may need a while to prepare the shaders. Asking for the result too early would make the whole page wait. */
  async ready() {
    const {gl, weaving, spinning} = this, watch = gl.getExtension('KHR_parallel_shader_compile');
    for (const {program, shaders} of [weaving, spinning]) {
      while (watch && !gl.isContextLost() && !gl.getProgramParameter(program, watch.COMPLETION_STATUS_KHR)) await new Promise(r => setTimeout(r, 12));
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error([gl.getProgramInfoLog(program), ...shaders.map(s => gl.getShaderInfoLog(s))].filter(Boolean).join('\n') || 'The shaders did not compile.');
    }
  }

  fill(cloth) {
    const {gl} = this; this.cloth = cloth;
    const table = (unit, width, height, inside, format, data, smooth) => {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, inside, width, height, 0, format, gl.UNSIGNED_BYTE, data);
      if (smooth) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    table(0, ENDS, PICKS, gl.RGBA8UI, gl.RGBA_INTEGER, cloth.cells, false); table(1, ENDS, PICKS, gl.RGBA8, gl.RGBA, cloth.average, true); table(2, 1, PICKS, gl.RGBA8, gl.RGBA, cloth.ground, false);
    const dyes = new Float32Array(YARN.flatMap(linear));
    for (const p of [this.weaving, this.spinning]) { gl.useProgram(p.program); gl.uniform3fv(p.at('yarn[0]'), dyes); }
    gl.useProgram(this.weaving.program); ['cells', 'average', 'ground'].forEach((name, unit) => gl.uniform1i(this.weaving.at(name), unit));
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  build(vertex, fragment) {
    const gl = this.gl, program = gl.createProgram(), places = new Map();
    const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, source]) => { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); return shader; });
    gl.linkProgram(program); return {program, shaders, at: name => places.has(name) ? places.get(name) : places.set(name, gl.getUniformLocation(program, name)).get(name)};
  }

  /** Put new stitches into the cloth after `weave` or the page has changed `cloth.cells` between two picks. */
  mend(from, to) {
    const {gl, cloth} = this, a = from * ENDS * 4, b = to * ENDS * 4;
    gl.activeTexture(gl.TEXTURE0); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, ENDS, to - from, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, cloth.cells.subarray(a, b));
    gl.activeTexture(gl.TEXTURE1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, ENDS, to - from, gl.RGBA, gl.UNSIGNED_BYTE, cloth.average.subarray(a, b)); gl.generateMipmap(gl.TEXTURE_2D);
  }

  /**
   * @param pieces from mark.js. Each becomes a strip of triangles along its thread. The pieces of one thread go to the
   * graphics card together, and only what lies over other threads has to wait for its turn.
   */
  string(name, pieces) {
    const gl = this.gl, data = new Float32Array(pieces.reduce((n, p) => n + p.points.length + 1, 0) * 16), runs = [], groups = []; let at = 0, open = {};
    for (const p of pieces) if (p.cover) { groups.push([p]); open = {}; } else (open[p.thread] ??= groups[groups.push([]) - 1]).push(p);
    const corner = (p, side, wide, ring) => { data[at++] = p[0]; data[at++] = p[1]; data[at++] = p[2]; data[at++] = p[3]; data[at++] = p[4]; data[at++] = side; data[at++] = wide; data[at++] = ring; };
    for (const group of groups) {
      const first = at / 8;
      for (const {points, wide, half, ring = 0} of group) points.forEach((p, i) => {
        const w = wide ? wide[i] : half;
        if (!i && at / 8 > first) { data.copyWithin(at, at - 8, at); at += 8; corner(p, -1, w, ring); }     // On to the next piece, through triangles without any area.
        corner(p, -1, w, ring); corner(p, 1, w, ring);
      });
      runs.push({first, count: at / 8 - first, thread: group[0].thread, cover: group[0].cover || 0, end: group.at(-1).end});
    }
    const set = this.sets[name] ||= {vao: gl.createVertexArray(), buffer: gl.createBuffer()}; set.runs = runs;
    gl.bindVertexArray(set.vao); gl.bindBuffer(gl.ARRAY_BUFFER, set.buffer); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, at), gl.STATIC_DRAW);
    [['spot', 2, 0], ['normal', 2, 8], ['info', 4, 16]].forEach(([field, size, offset]) => { const place = gl.getAttribLocation(this.spinning.program, field); gl.enableVertexAttribArray(place); gl.vertexAttribPointer(place, size, gl.FLOAT, false, 32, offset); });
    gl.bindVertexArray(null);
  }

  resize(width, height, ratio) {
    this.width = width; this.height = height; const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  /**
   * @param s.reach   the first and last y in the window that the cloth fills
   * @param s.hangs   (y in the window) => {middle, width, pick, light, folds, gathered, quiet, page}
   * @param s.over    pieces of the cloth seen from close up: {x, y, width, height, end, pick, ends, picks}, through a round lens
   * @param s.threads [{set, x, y, scale, drawn, ends: number | 'own', lit: [3], pluck: [{along, by, since, wide}], hold: [{along, by, from, to}]}]
   */
  draw(s) {
    const {gl, width, height} = this, c = this.weaving, length = Math.hypot(...s.lamp), lamp = s.lamp.map(x => x / length);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(c.program); gl.bindVertexArray(this.empty); gl.uniform2f(c.at('view'), width, height); gl.uniform3fv(c.at('lamp'), lamp);
    gl.uniform1f(c.at('fell'), s.fell ?? 1e9); gl.uniform1f(c.at('play'), s.play ?? -1); gl.uniform1f(c.at('sway'), s.sway || 0); gl.uniform1f(c.at('now'), s.now || 0);
    gl.uniform4fv(c.at('touch'), s.touch || [0, 0, 0, 0]); gl.uniform4fv(c.at('alone'), [0, 1, 2, 3].map(i => s.alone?.[i] ?? -1)); gl.uniform1f(c.at('dim'), s.dim || 0); gl.uniform1f(c.at('circle'), 0);
    if (s.reach && s.reach[1] > s.reach[0]) {
      const [top, bottom] = s.reach;
      for (let r = 0; r <= ROWS; r++) {
        const h = s.hangs(top + (bottom - top) * r / ROWS), i = r * 4;
        this.rows[i] = h.middle; this.rows[i + 1] = h.width; this.rows[i + 2] = h.pick; this.rows[i + 3] = h.light; this.hang[i] = h.folds; this.hang[i + 1] = h.page; this.hang[i + 2] = h.gathered; this.hang[i + 3] = h.quiet || 0;
      }
      gl.uniform2f(c.at('reach'), top, bottom); gl.uniform1i(c.at('mode'), 0); gl.uniform4fv(c.at('row[0]'), this.rows); gl.uniform4fv(c.at('hang[0]'), this.hang);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (COLS + 1) * 2, ROWS);
    }
    for (const t of s.threads || []) if (this.sets[t.set]) this.drawThreads(t, lamp, s.now || 0);
    if (s.over?.length) {
      gl.useProgram(c.program); gl.bindVertexArray(this.empty); gl.uniform1i(c.at('mode'), 1);
      for (const p of s.over) { gl.uniform4f(c.at('plate'), p.x, p.y, p.width, p.height); gl.uniform4f(c.at('lens'), p.end, p.pick, p.ends / 2, p.picks / 2); gl.uniform1f(c.at('circle'), 2 / p.width); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    }
  }

  drawThreads(t, lamp, now) {
    const {gl, width, height} = this, p = this.spinning, set = this.sets[t.set];
    gl.useProgram(p.program); gl.bindVertexArray(set.vao); gl.uniform2f(p.at('view'), width, height); gl.uniform3fv(p.at('lamp'), lamp); gl.uniform3f(p.at('set'), t.x, t.y, t.scale);
    gl.uniform1f(p.at('drawn'), t.drawn ?? 1e9); gl.uniform1f(p.at('now'), now);
    for (const run of set.runs) {
      const pluck = t.pluck?.[run.thread], hold = t.hold?.[run.thread];
      gl.uniform1i(p.at('cover'), run.cover); gl.uniform1f(p.at('ends'), t.ends === 'own' ? run.end : t.ends ?? 1e9); gl.uniform1f(p.at('which'), run.thread); gl.uniform1f(p.at('lit'), t.lit?.[run.thread] || 0);
      gl.uniform4f(p.at('pluck'), pluck?.along || 0, pluck?.by || 0, pluck?.since || 0, pluck?.wide || 1); gl.uniform4f(p.at('hold'), hold?.along || 0, hold?.by || 0, hold?.from || 0, hold?.to || 1);
      if (run.cover === 1) gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, run.first, run.count);
      if (run.cover === 1) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }
}
