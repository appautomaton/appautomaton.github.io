/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
globalThis.SetloomVisuals = (() => {
// ---- loom.js
const host = {};
// One renderer for every song. It knows sound data, states and passes; it knows
// nothing about silk, watercolour or any particular track.
//
// Ingredient: {name, states: {name: {param: number | number[]}}, passes: [{name, scale | size, glsl, when?, mips?, still?}]}
//   Each pass writes `out vec4 o` and reads earlier passes as `uniform sampler2D <name>`.
//   `mips` builds smaller copies of a pass, for those that are read blurred. The last pass needs them if the lens blooms.
//   `still` marks a texture that never changes with time or sound, so it is drawn once per window size, and again when a shot
//   moves the sun and the texture shows it.
//   `when` says from the numbers it would get whether a pass has anything to show. Until it does, nothing is made for it
//   and the passes that read it see black. Two looks that share a pass share its picture too.
//   The last pass is linear light. The shared lens turns it into the final image.
// Recipe: {ingredient, chapters, colors | palette, threads, groups, lens, timeline: [{at, state, over, with}], forms, strings}
//   Every frame is a pure function of song time, so seeking and export match playback.
(function (global) {
  const HISTORY = 128;        // Rows of recent energy, newest first.
  const HISTORY_STEP = 0.04;  // Seconds per row.
  const NOTES = 96;           // Most recent notes visible to an ingredient.
  const SWELL = Array.from({length: 13}, (_, k) => (1 - Math.cos((k + 1) * 2 * Math.PI / 14)) / 14); // Half-second rise and fall.

  const VERT = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec2 uRes;            // Pixels in this pass.
uniform float uTime;          // Song seconds.
uniform vec3 uPal[6];         // Linear light.
uniform vec3 uHue[8];         // A ring of hues in OKLab, for palettes that carry one.
uniform vec3 uSky[3], uSun[2]; // Horizon to zenith, and top to bottom. Linear light.
uniform vec3 uInk[2];         // What lines are drawn with, left and right.
uniform float uRich;          // 0: six colours. 1: the whole ring.
uniform sampler2D uEnergy;    // x: thread, y: age. r: measured energy, g: the same with mass.
uniform sampler2D uNotes;     // Row 0: age, length, pitch, velocity. Row 1: thread, seed.
uniform float uThreads;
uniform int uNoteCount;
out vec4 o;
// A colour anywhere on the ring. Blended in OKLab so nothing between two hues turns grey.
vec3 hue(float x) {
  float y = fract(x) * 8., i = floor(y), k = smoothstep(0., 1., y - i);
  vec3 a = uHue[int(i)], b = uHue[(int(i) + 1) % 8], c = mix(a, b, k);
  c.yz *= mix(1., mix(length(a.yz), length(b.yz), k) / max(length(c.yz), 1e-3), .6);   // The straight way between two far hues runs through grey.
  vec3 q = vec3(c.x + .3963377774 * c.y + .2158037573 * c.z, c.x - .1055613458 * c.y - .0638541728 * c.z, c.x - .0894841775 * c.y - 1.2914855480 * c.z);
  q = q * q * q;
  return max(vec3(4.0767416621 * q.x - 3.3077115913 * q.y + .2309699292 * q.z, -1.2684380046 * q.x + 2.6097574011 * q.y - .3413193965 * q.z, -.0041960863 * q.x - .7034186147 * q.y + 1.7076147010 * q.z), 0.);
}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= .5; } return v; }
float energy(float thread, float age) {
  return texture(uEnergy, vec2((clamp(floor(thread), 0., uThreads - 1.) + .5) / uThreads, (age / ${HISTORY_STEP} + .5) / ${HISTORY}.)).r;
}
// Energy as a heavy material feels it. Smooth enough to displace a surface.
float swell(float thread, float age) {
  float y = age / ${HISTORY_STEP}, f = fract(y), g = 1. - f, sum = 0.;
  vec4 w = vec4(g * g * g, 4. - 6. * f * f + 3. * f * f * f, 4. - 6. * g * g + 3. * g * g * g, f * f * f) / 6.;
  for (int k = 0; k < 4; k++) sum += w[k] * texelFetch(uEnergy, ivec2(int(clamp(thread, 0., uThreads - 1.)), clamp(int(y) + k - 1, 0, ${HISTORY - 1})), 0).g;
  return sum;
}
// Cubic B-spline lookup. Hides texel edges when magnifying small passes and mips.
vec4 smoothLod(sampler2D s, vec2 uv, float lod) {
  vec2 size = vec2(textureSize(s, int(lod))), st = uv * size - .5, f = fract(st); st -= f;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (st - .5 + w1 / g0) / size, b = (st + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(s, a, lod) + g1.x * textureLod(s, vec2(b.x, a.y), lod))
       + g1.y * (g0.x * textureLod(s, vec2(a.x, b.y), lod) + g1.x * textureLod(s, b, lod));
}
// The same spline from exact texels. Use it when the result will be differentiated:
// hardware filtering has 8-bit weights, which show up as a grid in the normals.
vec4 exactLod(sampler2D s, vec2 uv, int lod) {
  ivec2 size = textureSize(s, lod);
  vec2 st = uv * vec2(size) - .5, f = fract(st), g = 1. - f;
  ivec2 at = ivec2(floor(st));
  vec4 wx = vec4(g.x * g.x * g.x, 4. - 6. * f.x * f.x + 3. * f.x * f.x * f.x, 4. - 6. * g.x * g.x + 3. * g.x * g.x * g.x, f.x * f.x * f.x) / 6.;
  vec4 wy = vec4(g.y * g.y * g.y, 4. - 6. * f.y * f.y + 3. * f.y * f.y * f.y, 4. - 6. * g.y * g.y + 3. * g.y * g.y * g.y, f.y * f.y * f.y) / 6.;
  vec4 sum = vec4(0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++)
    sum += wx[x] * wy[y] * texelFetch(s, clamp(at + ivec2(x, y) - 1, ivec2(0), size - 1), lod);
  return sum;
}
`;

  const LENS = `
uniform sampler2D image;
uniform float uExposure, uBloom, uVignette, uGrain, uFlat, uFrame, uVivid;
// Filmic curve fitted per channel, with highlights allowed to desaturate toward white.
vec3 film(vec3 x) {
  float peak = max(x.r, max(x.g, x.b));
  x = mix(x, vec3(dot(x, vec3(.2126, .7152, .0722))), smoothstep(.8, 6., peak) * .55);
  return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, c = uv - .5;
  vec3 col = texture(image, uv).rgb;
  vec3 glow = smoothLod(image, uv, 3.).rgb * .34 + smoothLod(image, uv, 4.).rgb * .28
            + smoothLod(image, uv, 5.).rgb * .22 + smoothLod(image, uv, 6.).rgb * .16;
  col = mix(col, glow, uBloom) * uExposure;
  col *= mix(1., smoothstep(1.05, .2, length(c * vec2(1., .82))), uVignette);
  col = mix(film(col), clamp(col, 0., 1.), uFlat);
  col = clamp(mix(vec3(dot(col, vec3(.2126, .7152, .0722))), col, 1. + uVivid), 0., 1.);
  col = mix(12.92 * col, 1.055 * pow(max(col, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, col));
  float grain = hash(gl_FragCoord.xy + fract(uFrame * .618) * 311.) + hash(gl_FragCoord.yx + fract(uFrame * .382) * 173.) - 1.;
  col += grain * (uGrain * (1. - .6 * dot(col, vec3(.333))) + .5 / 255.);
  o = vec4(col, 1.);
}`;
  const LENS_DEFAULTS = {uExposure: 1, uBloom: 0.18, uVignette: 0.5, uGrain: 0.018, uFlat: 0, uVivid: 0};
  const RICH_LENS = {uExposure: 1.08, uBloom: 0.22, uVignette: 0.4, uVivid: 0.16};

  const lerp = (a, b, k) => Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : a + (b - a) * k;
  const ease = x => { x = Math.max(0, Math.min(1, x)); return x * x * x * (x * (x * 6 - 15) + 10); };

  // Resolve the timeline at `t`. Missing params inherit the ingredient's first state.
  function resolve(states, timeline, t) {
    const base = Object.values(states)[0];
    const pose = cue => {
      if (!states[cue.state]) throw new Error('Unknown state: ' + cue.state);
      return {...base, ...states[cue.state], ...cue.with};
    };
    let now = pose(timeline[0]);
    for (const cue of timeline.slice(1)) {
      if (t < cue.at) break;
      const next = pose(cue), k = ease((t - cue.at) / Math.max(1e-3, cue.over ?? 2));
      now = Object.fromEntries(Object.keys(next).map(key => [key, lerp(now[key], next[key], k)]));
    }
    return now;
  }

  const mixHex = (a, b, k) => '#' + [1, 3, 5].map(i => {
    const x = parseInt(a.slice(i, i + 2), 16), y = parseInt(b.slice(i, i + 2), 16);
    return Math.round(x + (y - x) * k).toString(16).padStart(2, '0');
  }).join('');
  // A tone is what colour the picture is right now: six role colours, the ring with its sky and sun, and lens settings.
  // `rich` is 0 for palettes of six colours and 1 for those that carry a ring.
  function mixTone(a, b, k) {
    const keys = new Set([...Object.keys(a.lens), ...Object.keys(b.lens)]), lens = {};
    for (const key of keys) lens[key] = lerp(a.lens[key] ?? LENS_DEFAULTS[key], b.lens[key] ?? LENS_DEFAULTS[key], k);
    const both = {colors: a.colors.map((c, i) => mixHex(c, b.colors[i], k)), lens, rich: lerp(a.rich, b.rich, k)};
    // A palette without a ring borrows the other's while the two change over.
    for (const key of ['ring', 'sky', 'sun', 'rings', 'ink']) both[key] = key === 'ink' || a.rich && b.rich ? a[key].map((c, i) => global.Loom.color.mix(c, b[key][i], k)) : (a.rich ? a : b)[key];
    return both;
  }
  // `song` means the colours written for this recipe, `mix-<number>` an invented palette.
  const invented = new Map();
  function palette(name) {
    const {palettes, color} = global.Loom, seed = /^mix-(\d+)$/.exec(name);
    if (!seed) return palettes[name];
    if (!invented.has(name)) invented.set(name, color.invent(+seed[1]));
    return invented.get(name);
  }
  // A song may change its palette with its scenes. Each cue that names one hands over to it, and the recipe's own holds until then.
  function tone(recipe, name, t) {
    const cues = name === 'song' ? (recipe.forms || []).filter(c => c.palette) : [], i = cues.findLastIndex(c => t >= c.at);
    if (i < 0) return wear(recipe, name, t);
    const {at, over = 1.6, palette} = cues[i], k = over ? ease((t - at) / over) : 1, now = wear(recipe, palette, t);
    return k < 1 ? mixTone(wear(recipe, i ? cues[i - 1].palette : 'song', t), now, k) : now;
  }
  function wear(recipe, name, t) {
    const {chapters, ring, turns, lens = {}, ...rest} = name === 'song' && recipe.colors ? {chapters: recipe.colors} : palette(name === 'song' ? recipe.palette : name);
    const along = (start, step) => recipe.chapters.reduce((now, {at, over}, i) => i && t >= at ? step(now, i, ease((t - at) / (over ?? 4))) : now, start);
    if (ring) {
      // Chapters move around the ring by the shorter way, so a change of chapter is never a detour through grey.
      const turn = along(turns[0], (now, i, k) => now + ((turns[i % turns.length] - now) % 1 + 1.5) % 1 * k - 0.5 * k);
      return {...global.Loom.color.derive({ring, ...rest}, Math.round(turn * 2000) / 2000), lens: {...RICH_LENS, ...lens}};
    }
    const colors = along(chapters[0], (now, i, k) => now.map((c, j) => mixHex(c, chapters[i % chapters.length][j], k)));
    return {colors, lens, rich: 0, ink: Array(2).fill(global.Loom.color.darker(colors[1], 0.30, 1.4)), ring: Array(8).fill(colors[2]), sky: Array(3).fill(colors[1]), sun: Array(2).fill(colors[3]), rings: Array(6).fill(colors[2])};
  }

  // Everything a visual may ask about a song at time `t`. Pure lookups, shared by every layer.
  function createSound(score) {
    const bytes = Uint8Array.from(atob(score.energy), c => c.charCodeAt(0));
    const rows = new Map(score.parts.map((p, i) => [p.id, i])), byPart = score.parts.map(() => []);
    for (const note of score.notes) byPart[note[4]].push(note);
    const range = byPart.map(notes => notes.reduce(([lo, hi], n) => [Math.min(lo, n[2]), Math.max(hi, n[2])], [127, 0]));
    const row = id => {
      if (!rows.has(id)) throw new Error('Unknown part: ' + id);
      return rows.get(id);
    };
    // Presentation focus. A soloed part keeps 1 while the rest fall to 0.
    const weight = new Float32Array(score.parts.length).fill(1);
    const level = (part, t) => weight[part] * measured(part, t);
    function measured(part, t) {
      const x = Math.max(0, Math.min(score.frames - 1.001, t * score.rate)), i = Math.floor(x), at = part * score.frames + i;
      return t < 0 ? 0 : (bytes[at] + (bytes[at + 1] - bytes[at]) * (x - i)) / 255;
    }
    // A group follows its loudest members, averaged over a short window so light never flickers.
    function group(ids, t, window) {
      if (!ids.length) return 0;
      let sum = 0;
      for (let k = 0; k < 6; k++) sum += Math.max(...ids.map(id => level(row(id), t - k * window / 6)));
      return sum / 6;
    }
    // Index of the first note after `t`.
    function after(notes, t) {
      let lo = 0, hi = notes.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid][0] <= t) lo = mid + 1; else hi = mid; }
      return lo;
    }
    // Where a note sits in its part's own range (0-1), or null for a part with a single pitch.
    const place = (part, note) => { const [lo, hi] = range[part]; return hi > lo ? (note[2] - lo) / (hi - lo) : null; };
    // How recently a part was struck (0-1) and where its pitch sits in its own range (0-1).
    function touch(part, t) {
      const notes = byPart[part], i = after(notes, t) - 1;
      if (i < 0) return {strike: 0, pitch: 0.5};
      const age = t - notes[i][0], k = Math.min(1, age / 0.09), to = place(part, notes[i]) ?? 0.5, from = i ? place(part, notes[i - 1]) ?? 0.5 : to;
      return {strike: Math.exp(-age * 5) * (0.5 + notes[i][3] / 254), pitch: from + (to - from) * k * k * (3 - 2 * k)};
    }
    // Where a MIDI controller of a part stands (0-1), or null when it never moves. The part is named as in the recipe: control('Bass', 74, t).
    function control(id, number, t) {
      const line = score.controls?.[id]?.[number];
      if (!line) return null;
      let lo = 0, hi = line.length / 2 - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (line[mid * 2] <= t) lo = mid; else hi = mid - 1; }
      const [a, v, b = a, w = v] = line.slice(lo * 2, lo * 2 + 4), k = b > a ? Math.max(0, (t - a) / (b - a)) : 0;
      return (v + (w - v) * k) / 127;
    }
    // When a part is next heard, or null while it is sounding. Wraps to its first entry.
    function nextSound(part, t) {
      const heard = s => measured(part, s) > 0.1;
      for (let s = t; s < t + 1.2; s += 0.05) if (heard(s)) return null;
      for (let s = t + 1.2; s < score.duration; s += 0.05) if (heard(s)) return s;
      for (let s = 0; s < t; s += 0.05) if (heard(s)) return s;
      return null;
    }
    // Where the song is as a whole, for what changes between its first bar and its last. A solo leaves it alone.
    //   grown: how much of everything the song plays has sounded, 0-1. It climbs quickly where many parts play.
    //   full: how much sounds around now, over four bars, 0-1. The fullest moment of the song is 1.
    //   ebb: 0 until the last full moment is over, then up to 1 at the end.
    let whole;
    function story(t) {
      whole ??= survey();
      const {upTo, most, turn, end} = whole, clip = x => Math.max(0, Math.min(1, x));
      return {grown: upTo(t) / (upTo(end) || 1), full: most ? around(upTo, t) / most : 0, ebb: most ? clip((t - turn) / (end - turn)) : 0};
    }
    const around = (upTo, t) => upTo(t + 480 / score.bpm) - upTo(t - 480 / score.bpm);
    function survey() {
      const {frames, rate, duration} = score, sum = new Float64Array(frames + 1);
      for (let i = 0; i < frames; i++) { sum[i + 1] = sum[i]; for (let at = i; at < bytes.length; at += frames) sum[i + 1] += bytes[at]; }
      const upTo = t => { const x = Math.max(0, Math.min(frames - 0.001, t * rate)), i = Math.floor(x); return sum[i] + (sum[i + 1] - sum[i]) * (x - i); };
      let most = 0, turn = 0;
      for (let t = 0; t < duration; t += 0.25) most = Math.max(most, around(upTo, t));
      for (let t = 0; t < duration; t += 0.25) if (around(upTo, t) > 0.8 * most) turn = t;
      return {upTo, most, turn: Math.max(0, Math.min(turn, duration - 8)), end: duration};
    }
    return {score, notes: byPart, words: score.words || [], control, row, level, measured, weight, group, after, place, touch, nextSound, story};
  }

  // Where the sun stands, or the moon at night: [across, above the horizon, radius], in half frame heights from the middle of the
  // horizon. `at` is its share of the way across, `size` 1 is the usual one, and `high` lifts it, by shares of the frame's height.
  const sunOf = ({at = 0.64, size = 1, high = 0} = {}, aspect) => [(at * 2 - 1) * aspect, 0.48 * size + high * 2, 0.72 * size];

  // What a form is given to move by at second `t`. `bars` counts the bars since the song began, `turn` is twice that and `flow` a quarter.
  // `kick` and `lean` follow the low and the lead group of the recipe. A song without a lead voice leans neither way. `voice` lists the rows of the lead parts.
  function motion(sound, recipe, t, aspect = 16 / 9) {
    const bars = t * sound.score.bpm / 240, {low, voice} = recipe.groups;
    return {sound, t, aspect, sun: sunOf({}, aspect), bars, turn: bars * 2, flow: bars / 4, kick: sound.group(low.parts, t, 0.06), lean: voice.parts.length ? sound.group(voice.parts, t, 0.5) * 2 - 1 : 0, voice: voice.parts.map(sound.row), ...sound.story(t)};
  }

  const samePass = (a, b) => a.name === b.name && a.glsl === b.glsl && a.scale === b.scale && String(a.size) === String(b.size) && a.mips === b.mips && a.precise === b.precise && a.still === b.still;
  function createLoom(canvas, score) {
    const gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: true});
    if (!gl) throw new Error('WebGL2 is unavailable');
    if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('OES_texture_float_linear')) throw new Error('Float textures are unavailable');
    const sound = createSound(score), {row, level, group} = sound;
    let recipe, passes = [], lens, threads = [], threadOf, energyTex, notesTex, figureTex, nothing;

    // Every shader this picture has used stays, so a song can go back and forth between looks. The browser compiles one while the
    // picture goes on. Only the first question about it has to wait, so ask for it early with `prepare`, and a cut is on time.
    const programs = new Map(), patient = gl.getExtension('KHR_parallel_shader_compile');
    let waiting = [], points = {};
    function start(source) {
      if (programs.has(source)) return programs.get(source);
      const p = gl.createProgram(), shaders = [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, COMMON + source]].map(([type, text]) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, text);
        gl.compileShader(s);
        gl.attachShader(p, s);
        return s;
      });
      gl.linkProgram(p);
      programs.set(source, {p, shaders});
      return programs.get(source);
    }
    function prepare({ingredient}, numbers) {
      if (!gl.isContextLost()) for (const {glsl, when, precise} of ingredient.passes) if (!when || when(numbers)) waiting.push({made: start(glsl), precise});
    }
    // The graphics card finishes a shader only when it draws for the first time, which can hold the picture up for a tenth of a
    // second. `warm` has one of those that wait draw a single point out of sight. It returns true while there are more.
    function warm() {
      while (waiting[0]?.made.drawn) waiting.shift();
      if (gl.isContextLost() || !waiting.length) return false;
      const {made, precise} = waiting[0], {p} = made, format = precise ? 'RGBA32F' : 'RGBA16F';
      if (patient && !gl.getProgramParameter(p, patient.COMPLETION_STATUS_KHR)) return true;
      waiting.shift();
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return waiting.length > 0;   // `draw` says what is wrong with it, if it is ever needed.
      if (!points[format]) {
        points[format] = gl.createFramebuffer();
        const tex = texture(gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl[format], 1, 1, 0, gl.RGBA, precise ? gl.FLOAT : gl.HALF_FLOAT, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, points[format]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, points[format]);
      gl.useProgram(p);
      gl.viewport(0, 0, 1, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, nothing);   // Every sampler reads from here until it is told otherwise.
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return made.drawn = true;
    }
    function program(name, source) {
      const made = start(source), {p, shaders} = made;
      if (made.uniforms) return made;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const broken = shaders.find(s => !gl.getShaderParameter(s, gl.COMPILE_STATUS));
        throw new Error(name + ': ' + (broken ? gl.getShaderInfoLog(broken) : gl.getProgramInfoLog(p)));
      }
      const uniforms = made.uniforms = {};
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const u = gl.getActiveUniform(p, i), key = u.name.replace('[0]', '');
        uniforms[key] = {at: gl.getUniformLocation(p, u.name), type: u.type};
      }
      return made;
    }

    function texture(filter) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    // Everything that lives on the graphics card. A driver reset, a sleeping laptop or a greedy tab can take it all
    // away in mid-song; the browser then hands the context back empty, and the picture is rebuilt where it was.
    function furnish() {
      gl.getExtension('EXT_color_buffer_float');
      gl.getExtension('OES_texture_float_linear');
      gl.bindVertexArray(gl.createVertexArray());
      [energyTex, notesTex, figureTex] = [gl.LINEAR, gl.NEAREST, gl.LINEAR_MIPMAP_LINEAR].map(texture);
      nothing = texture(gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      lens = undefined;
      passes = [];
      programs.clear();
      waiting = [];
      points = {};
      if (recipe) use(recipe);
    }
    furnish();
    canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', furnish);

    function set(prog, name, value) {
      const u = prog.uniforms[name];
      if (!u) return;
      if (u.type === gl.INT) gl.uniform1i(u.at, value);
      else if (typeof value === 'number') gl.uniform1f(u.at, value);
      else gl[`uniform${{[gl.FLOAT]: 1, [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC4]: 4}[u.type] || 3}fv`](u.at, value);
    }

    function use(next) {
      if (gl.isContextLost()) { recipe = next; return; }
      const old = passes;
      recipe = next;
      threads = (recipe.threads || score.parts.map(p => p.id)).map(row);
      threadOf = new Map(threads.map((part, i) => [part, i]));
      passes = recipe.ingredient.passes.map(pass => ({...old.find(p => samePass(p, pass)), ...pass}));
      for (const {prog, tex, fbo} of old) if (prog && !passes.some(p => p.tex === tex)) { gl.deleteTexture(tex); gl.deleteFramebuffer(fbo); }
      lens ??= program('lens', LENS);
    }

    // Everything a pass needs on the graphics card, at this window size.
    function fit(pass, width, height) {
      const [w, h] = pass.size || [Math.round(width * (pass.scale || 1)), Math.round(height * (pass.scale || 1))];
      if (!pass.prog) Object.assign(pass, {prog: program(pass.name, pass.glsl), tex: texture(pass.mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR), fbo: gl.createFramebuffer(), w: 0});
      if (pass.w === w && pass.h === h) return;
      Object.assign(pass, {w, h, done: false});
      gl.bindTexture(gl.TEXTURE_2D, pass.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, pass.precise ? gl.RGBA32F : gl.RGBA16F, w, h, 0, gl.RGBA, pass.precise ? gl.FLOAT : gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, pass.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pass.tex, 0);
    }

    function uploadSound(t) {
      const wide = threads.length, field = new Float32Array(wide * HISTORY * 2), raw = new Float32Array(HISTORY + SWELL.length);
      for (let x = 0; x < wide; x++) {
        for (let y = 0; y < raw.length; y++) raw[y] = level(threads[x], t - y * HISTORY_STEP);
        for (let y = 0; y < HISTORY; y++) {
          const at = (y * wide + x) * 2;
          field[at] = raw[y];
          for (let k = 0; k < SWELL.length; k++) field[at + 1] += raw[y + k] * SWELL[k];
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, energyTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, wide, HISTORY, 0, gl.RG, gl.FLOAT, field);

      const data = new Float32Array(NOTES * 8);
      let count = 0;
      for (let i = sound.after(score.notes, t) - 1; i >= 0 && count < NOTES; i--) {
        const [start, length, pitch, velocity, part] = score.notes[i];
        const thread = threadOf.get(part);
        if (thread === undefined) continue;
        data.set([t - start, length, pitch, velocity / 127], count * 4);
        data.set([thread, (i * 0.61803398875) % 1, 0, 0], (NOTES + count) * 4);
        count++;
      }
      gl.bindTexture(gl.TEXTURE_2D, notesTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, NOTES, 2, 0, gl.RGBA, gl.FLOAT, data);
      return count;
    }

    function draw(t, width = canvas.width, height = canvas.height, extra = {}) {
      if (gl.isContextLost()) return;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const count = uploadSound(t);
      if (extra.figure) {
        gl.bindTexture(gl.TEXTURE_2D, figureTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, extra.figure);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      const params = resolve(recipe.ingredient.states, recipe.timeline, t);
      const groups = Object.entries(recipe.groups || {}).map(([name, g]) => ['u' + name[0].toUpperCase() + name.slice(1), group(g.parts || g, t, g.window || 0.12)]);
      const {toLab, toLinear} = global.Loom.color, {colors, ring, sky, sun, ink, rich, lens: tint} = extra.tone || tone(recipe, 'song', t);
      const arrays = {uPal: colors.flatMap(toLinear), uHue: ring.flatMap(toLab), uSky: sky.flatMap(toLinear), uSun: sun.flatMap(toLinear), uInk: ink.flatMap(toLinear)};
      const run = (prog, inputs, w, h, extra) => {
        prog.drawn = true;
        gl.useProgram(prog.p);
        gl.viewport(0, 0, w, h);
        let unit = 0;
        for (const [name, tex] of [['uEnergy', energyTex], ['uNotes', notesTex], ['uFigure', figureTex], ...inputs]) {
          if (!prog.uniforms[name]) continue;
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform1i(prog.uniforms[name].at, unit++);
        }
        set(prog, 'uRes', [w, h]);
        set(prog, 'uTime', t);
        set(prog, 'uThreads', threads.length);
        set(prog, 'uNoteCount', count);
        for (const key in arrays) if (prog.uniforms[key]) gl.uniform3fv(prog.uniforms[key].at, arrays[key]);
        set(prog, 'uRich', rich);
        for (const [name, value] of extra) set(prog, name, value);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      const known = {...params, ...extra}, values = [...Object.entries(params), ...groups, ...Object.entries(extra)], inputs = [];
      for (const pass of passes) {
        if (pass.when && !pass.when(known)) { inputs.push([pass.name, nothing]); continue; }
        fit(pass, width, height);
        const sunny = pass.still && pass.prog.uniforms.uSunSpot && String(extra.uSunSpot);
        if (!(pass.done && pass.still && pass.sunny === sunny)) {
          pass.sunny = sunny;
          gl.bindFramebuffer(gl.FRAMEBUFFER, pass.fbo);
          run(pass.prog, inputs, pass.w, pass.h, values);
          if (pass.mips) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, pass.tex);
            gl.generateMipmap(gl.TEXTURE_2D);
          }
          pass.done = true;
        }
        inputs.push([pass.name, pass.tex]);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const optics = {...LENS_DEFAULTS, ...recipe.lens, ...tint, uVivid: tint.uVivid || 0, ...recipe.ingredient.lens, uFrame: Math.floor(t * 24) % 997};
      run(lens, [['image', passes[passes.length - 1].tex]], width, height, Object.entries(optics));
    }

    return {gl, sound, use, prepare, warm, draw};
  }

  // A recipe needs `groups`: which parts are the low end, which are the lead voice and, if there is one, the air above.
  // It needs `forms` too for every look except the open cloth. Give it a `palette` by name, or `colors` of its own.
  // `score` is the song it is for, when that is not its own name. The rest starts from these.
  const PLAIN = {palette: 'tropic', chapters: [{at: 0, over: 1}], timeline: [{state: 'hang'}], strings: [{state: 'sound'}]};
  function addSong(name, given) {
    const {low, voice, air = {...voice, window: 0.4}} = given.groups || {};
    if (!low || !voice) throw new Error(`The song "${name}" needs \`groups\` with \`low\` and \`voice\`, each as {parts: [ids]}. A song without one of them gives an empty list.`);
    return global.Loom.recipes[name] = {score: name, ingredient: global.Loom.ingredients.silk, ...PLAIN, ...given, groups: {low: {window: 0.06, ...low}, voice: {window: 0.5, ...voice}, air}};
  }

  global.Loom = {createLoom, createSound, motion, sunOf, resolve, tone, mixTone, palette, addSong, ingredients: {}, palettes: {}, forms: {}, scenes: {}, recipes: {}};
})(host);
const {Loom} = host;

// ---- color.js
// Colour that stays vivid. A brilliant palette is a ring of eight hues and a night colour; everything else is
// derived from where the song stands on the ring. All blending happens in OKLab, where halfway between two
// bright colours is still a bright colour.
Loom.color = (function () {
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const step = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
  const memo = make => { const kept = new Map(); return key => { if (!kept.has(key)) { if (kept.size > 4000) kept.clear(); kept.set(key, make(key)); } return kept.get(key); }; };
  const toLab = memo(hex => {
    const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  });
  const fromLab = ([L, a, b]) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
  };
  // The nearest colour a screen can show: same lightness and hue, as much chroma as fits.
  function toHex([L, a, b]) {
    let k = 1;
    const fits = k => fromLab([L, a * k, b * k]).every(v => v > -0.002 && v < 1.002);
    if (!fits(1)) { let lo = 0; for (let i = 0; i < 9; i++) { const mid = (lo + k) / 2; if (fits(mid)) lo = mid; else k = mid; } k = lo; }
    return '#' + fromLab([L, a * k, b * k]).map(v => { v = clamp(v); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0'); }).join('');
  }
  const polar = (L, C, h) => [L, C * Math.cos(h * Math.PI / 180), C * Math.sin(h * Math.PI / 180)];
  const between = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const mix = (a, b, k) => toHex(between(toLab(a), toLab(b), k));
  // A colour at any point of a ring, 0-1.
  function sample(labs, x) {
    const y = (x - Math.floor(x)) * labs.length, i = Math.floor(y), f = y - i;
    const p = labs[i], q = labs[(i + 1) % labs.length], k = f * f * (3 - 2 * f), [L, a, b] = between(p, q, k);
    // The straight way between two far hues runs through grey, so give back most of the chroma it loses there.
    const lift = 0.4 + 0.6 * (Math.hypot(p[1], p[2]) * (1 - k) + Math.hypot(q[1], q[2]) * k) / Math.max(1e-3, Math.hypot(a, b));
    return [L, a * lift, b * lift];
  }
  // The same colour at another lightness. `rich` scales its chroma. Yellow only lives in the light: taken down as it is
  // it turns olive and orange turns brown, so both lean to crimson on the way, and yellow-green leans to emerald, as a painter would mix them.
  function tone([L, a, b], light, rich = 1) {
    const h = Math.atan2(b, a) * 180 / Math.PI, C = Math.hypot(a, b) * rich, drop = clamp((L - light) / 0.35);
    const to = 20 + 147 * step(112, 124, h), reach = step(28, 58, h) * (1 - step(150, 166, h));
    return polar(light, C, h + (to - h) * drop * reach * 0.85);
  }

  // For large flat areas. Yellow keeps its light there: a wide field of mustard dulls everything around it.
  // `keep` 0-1 lets go of that where the area is meant to be dark, and yellow then leans to crimson like any other.
  function flat(lab, light, rich, keep = 1) {
    const h = Math.atan2(lab[2], lab[1]) * 180 / Math.PI, gold = step(60, 84, h) * (1 - step(114, 130, h));
    return tone(lab, light + (Math.max(light, 0.85) - light) * gold * keep, rich);
  }

  // Two inks for drawing. Of all the hues on the ring, the ones that are still a colour when they are almost black,
  // and that stand apart from the sun they are drawn against.
  function inks(labs, sun, light) {
    const angle = ([, a, b]) => Math.atan2(b, a) * 180 / Math.PI, apart = (p, q) => Math.abs(((angle(p) - angle(q)) % 360 + 540) % 360 - 180);
    const dark = labs.map(lab => toLab(toHex(tone(lab, light, 1.5)))), rate = lab => Math.hypot(lab[1], lab[2]) + 0.0006 * apart(lab, sun);
    const first = dark.reduce((best, lab) => rate(lab) > rate(best) ? lab : best);
    const near = lab => { const d = apart(lab, first); return rate(lab) - 0.0012 * Math.abs(d - 45); };
    return [first, dark.reduce((best, lab) => near(lab) > near(best) ? lab : best)].map(toHex);
  }

  // Six roles, a sky and a sun from a ring, standing at `turn`.
  function derive({ring, night, light = false}, turn) {
    const labs = ring.map(toLab), at = x => sample(labs, turn + x), lead = at(0), warm = at(0.16), far = at(0.45), dark = toLab(night);
    const hex = (lab, L, k) => toHex(tone(lab, L, k));
    const spread = Array.from({length: 8}, (_, i) => toHex(at(i / 8)));
    if (light) return {
      colors: [hex(far, 0.52, 0.9), hex(lead, 0.62, 1.1), hex(lead, 0.86, 1.3), hex(warm, 0.975, 0.4), hex(far, 0.82, 1.5), hex(warm, 0.92, 1)],
      ink: inks(labs, at(0.3), 0.40), ring: spread, sky: [hex(warm, 0.93, 1.1), hex(lead, 0.86, 1.3), hex(far, 0.78, 1.3)], sun: [hex(at(0.3), 0.97, 0.7), hex(warm, 0.88, 1.5)], rich: 1,
      rings: [0.94, 0.90, 0.86, 0.82, 0.78, 0.74].map((L, i) => hex(at(0.02 + 0.07 * i), L, 1.35)),
    };
    return {
      colors: [toHex(between(tone(dark, 0.10), tone(lead, 0.10, 0.3), 0.3)), toHex(between(tone(dark, 0.24), tone(lead, 0.27, 0.55), 0.6)), toHex(lead), hex(warm, 0.95, 0.28), toHex(far), toHex(warm)],
      ink: inks(labs, at(0.08), 0.33), ring: spread, sky: [hex(warm, Math.min(warm[0], 0.70)), hex(lead, 0.48, 0.95), toHex(between(tone(dark, 0.17), tone(far, 0.24, 0.6), 0.6))], sun: [hex(at(0.27), 0.88, 0.9), toHex(flat(at(0.08), 0.68, 1.05))], rich: 1,
      // From the sun outward, for materials that paint the sky in flat steps.
      rings: [0.80, 0.70, 0.60, 0.49, 0.38, 0.28].map((L, i) => toHex(flat(at(0.02 + 0.07 * i), Math.min(L, at(0.02 + 0.07 * i)[0]), 1.2, Math.max(0, 1 - i / 3)))),
    };
  }

  // The lightness at which a hue is most intense on a screen: high for yellow, low for blue.
  const brightest = memo(hue => {
    let best = 0, at = 0.7;
    for (let L = 0.4; L < 0.98; L += 0.02) {
      let C = 0;
      while (C < 0.34 && fromLab(polar(L, C, hue)).every(v => v > -0.002 && v < 1.002)) C += 0.005;
      if (C > best) { best = C; at = L; }
    }
    return at;
  });

  // Endless palettes, one per number. The rules keep each one in tune: neighbours on the ring stay close,
  // each hue sits near the lightness where it is most intense, and chroma is the most the screen can give.
  function invent(seed) {
    let n = seed >>> 0;
    const next = () => { n = (n + 0x6D2B79F5) >>> 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const home = next() * 360, side = next() < 0.5 ? -1 : 1, plan = Math.floor(next() * 4), wide = 90 + 80 * next(), leap = 140 + 50 * next(), crest = Math.floor(next() * 8);
    // Out and back along an arc; an arc with one bold opposite; two arcs facing each other; the whole wheel.
    const hues = [
      i => home + side * wide * Math.sin(Math.PI * i / 8),
      i => i === 5 ? home + leap : home + side * wide * Math.sin(Math.PI * i / 8),
      i => i < 4 ? home + side * wide * 0.4 * i / 3 : home + leap + side * wide * 0.4 * (i - 4) / 3,
      i => home + side * 45 * i,
    ][plan];
    const ring = Array.from({length: 8}, (_, i) => toHex(polar(0.8 * brightest(hues(i)) + 0.15 + 0.05 * Math.cos((i - crest) * Math.PI / 4), 0.32, hues(i))));
    return {label: `Mix ${seed}`, ring, night: toHex(polar(0.13, 0.04, home + leap)), turns: [0, 0.25, 0.625, 0.375].map(t => t + next() * 0.06)};
  }
  const toLinear = memo(hex => fromLab(toLab(hex)));
  return {toLab, toHex, toLinear, mix, sample, derive, invent, darker: (hex, L, rich = 1.1) => toHex(tone(toLab(hex), Math.min(L, toLab(hex)[0]), rich))};
})();

// ---- lines.js
// Geometry shared by every material: a line with a nib, and one drawing becoming another.
Loom.lines = (function () {
  const n = v => (Math.round(v * 10) / 10).toString();
  const memo = (make, limit) => {
    const kept = new Map();
    return (key, ...rest) => {
      if (!kept.has(key)) { if (kept.size > limit) kept.clear(); kept.set(key, make(key, ...rest)); }
      return kept.get(key);
    };
  };

  // Path data to polylines: [{points, closed}]. Corners stay exact, curves become short segments.
  function read(d) {
    const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) || [], subs = [];
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, qx = 0, qy = 0, sub = null;
    const num = () => +tokens[i++], to = (u, v) => { sub.points.push([x = u, y = v]); };
    const open = () => { if (!sub) { sub = {points: [[x, y]], closed: false}; subs.push(sub); } };
    const bezier = (points, steps) => {
      for (let k = 1; k <= steps; k++) {
        let p = points;
        while (p.length > 1) p = p.slice(1).map((b, j) => [p[j][0] + (b[0] - p[j][0]) * k / steps, p[j][1] + (b[1] - p[j][1]) * k / steps]);
        sub.points.push(p[0]);
      }
      [x, y] = points.at(-1);
    };
    while (i < tokens.length) {
      if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
      const C = cmd.toUpperCase(), rel = C !== cmd, ox = rel ? x : 0, oy = rel ? y : 0;
      if (C === 'M') { x = sx = num() + ox; y = sy = num() + oy; sub = null; open(); cmd = rel ? 'l' : 'L'; continue; }
      if (C === 'Z') { sub.closed = true; x = sx; y = sy; sub = null; continue; }
      open();
      if (C === 'L') to(num() + ox, num() + oy);
      else if (C === 'H') to(num() + ox, y);
      else if (C === 'V') to(x, num() + oy);
      else if (C === 'C') bezier([[x, y], [num() + ox, num() + oy], [num() + ox, num() + oy], [num() + ox, num() + oy]], 14);
      else if (C === 'Q') { const p = [x, y]; qx = num() + ox; qy = num() + oy; bezier([p, [qx, qy], [num() + ox, num() + oy]], 8); continue; }
      else if (C === 'T') { const p = [x, y]; qx = 2 * x - qx; qy = 2 * y - qy; bezier([p, [qx, qy], [num() + ox, num() + oy]], 8); continue; }
      else if (C === 'A') {
        const rx = num(), ry = num(); num();
        const large = num(), sweep = num(), u = num() + ox, v = num() + oy, a = (x - u) / 2 / rx, b = (y - v) / 2 / ry, r = Math.max(1, Math.hypot(a, b));
        const h = Math.sqrt(Math.max(0, r * r / (a * a + b * b) - 1)) * (large === sweep ? -1 : 1), cx = (x + u) / 2 + h * b * rx, cy = (y + v) / 2 - h * a * ry;
        const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
        let turn = Math.atan2((v - cy) / ry, (u - cx) / rx) - from;
        if (sweep && turn < 0) turn += 2 * Math.PI; else if (!sweep && turn > 0) turn -= 2 * Math.PI;
        const steps = Math.max(3, Math.ceil(Math.abs(turn) / 0.15)), ex = rx * r, ey = ry * r;
        for (let k = 1; k <= steps; k++) sub.points.push([cx + ex * Math.cos(from + turn * k / steps), cy + ey * Math.sin(from + turn * k / steps)]);
        x = u; y = v;
      } else throw new Error('Unsupported path command: ' + cmd);
      qx = x; qy = y;
    }
    return subs.filter(s => s.points.length > 1);
  }
  const flatten = memo(read, 500);

  // The outline of a pen stroke. A broad nib held at an angle: thin along it, full across it,
  // lifting at both ends, and held by a hand: the pressure and the path wander very slightly. `upto` stops the pen part of the way along.
  // With `light`, the direction of the sun in radians, the line also models the form, as a draughtsman's does:
  // it thins to a hair where the edge faces the sun and swells where the edge turns away from it.
  const NIB = -0.72;
  function stroke(d, width, upto = 1, light = null) {
    let out = '';
    for (const {points: raw, closed} of flatten(d)) {
      const ring = closed ? [...raw, raw[0]] : raw, lengths = [0];
      for (let i = 1; i < ring.length; i++) lengths.push(lengths[i - 1] + Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]));
      const whole = lengths.at(-1), stop = whole * upto, step = Math.max(whole / 72, width * 0.8), points = [], along = [];
      if (whole < 1e-6 || stop <= 0) continue;
      for (let i = 1; i < ring.length && lengths[i - 1] < stop; i++) {
        const long = lengths[i] - lengths[i - 1], parts = Math.max(1, Math.ceil(long / step));
        if (long < 1e-6) continue;
        for (let k = points.length ? 1 : 0; k <= parts; k++) {
          const at = Math.min(stop, lengths[i - 1] + long * k / parts), s = (at - lengths[i - 1]) / long;
          points.push([ring[i - 1][0] + (ring[i][0] - ring[i - 1][0]) * s, ring[i - 1][1] + (ring[i][1] - ring[i - 1][1]) * s]);
          along.push(at);
          if (at === stop) break;
        }
      }
      const N = points.length;
      if (N < 2) continue;
      const slope = points.slice(1).map((p, i) => Math.atan2(p[1] - points[i][1], p[0] - points[i][0])), nib = a => Math.abs(Math.sin(a - NIB));
      let turn = 0;
      if (light !== null) for (let i = 0; i < ring.length; i++) { const [x, y] = ring[i], [u, v] = ring[(i + 1) % ring.length]; turn += x * v - u * y; }
      const press = slope.map(light === null ? a => 0.30 + 0.70 * nib(a) : a => { const away = 0.5 - 0.5 * Math.cos(a - Math.sign(turn) * Math.PI / 2 - light); return 0.13 + 0.87 * (0.76 * away ** 1.5 + 0.24 * nib(a)); });
      const shut = closed && upto >= 1, lift = Math.min(whole * 0.22, width * 9);
      let left = [], right = [], cuts = 0;
      const lay = () => { out += `M${left.join('L')}L${right.reverse().join('L')}Z`; left = []; right = []; };
      for (let i = 0; i < N; i++) {
        const a = i ? i - 1 : shut ? N - 2 : 0, b = i < N - 1 ? i : shut ? 0 : N - 2;
        let sum = 0, weight = 0;
        for (let k = -2; k <= 2; k++) { const j = shut ? (b + k + N - 1) % (N - 1) : b + k; if (j >= 0 && j < N - 1) { const w = 3 - Math.abs(k); sum += press[j] * w; weight += w; } }
        const nx = -(Math.sin(slope[a]) + Math.sin(slope[b])), ny = Math.cos(slope[a]) + Math.cos(slope[b]), k = Math.hypot(nx, ny), sharp = k < 1.2 && i > 0 && i < N - 1;
        const end = shut ? 1 : Math.min(1, 0.22 + 0.78 * Math.sin(Math.PI / 2 * Math.min(1, Math.min(along[i], stop - along[i]) / lift)));
        const half = width / 2 * sum / weight * (sharp ? 1 : Math.min(1.5, 2 / Math.max(k, 1e-6))) * end * (1 + 0.10 * Math.sin(along[i] / width * 0.31 + whole) + 0.06 * Math.sin(along[i] / width * 0.83));
        const stray = shut || closed ? 0 : width * 0.07 * Math.sin(along[i] / width * 0.19 + whole * 0.7);
        const put = (nx, ny, ahead = 0) => {
          const x = points[i][0] + ny * ahead, y = points[i][1] - nx * ahead;
          left.push(`${n(x + nx * (half + stray))} ${n(y + ny * (half + stray))}`);
          right.push(`${n(x - nx * (half - stray))} ${n(y - ny * (half - stray))}`);
        };
        // Where the line doubles back the pen is lifted and set down again, each stroke running a little past the corner.
        if (sharp) { put(-Math.sin(slope[a]), Math.cos(slope[a]), half * 0.7); lay(); cuts++; put(-Math.sin(slope[b]), Math.cos(slope[b]), -half * 0.7); }
        else put(nx / Math.max(k, 1e-6), ny / Math.max(k, 1e-6));
      }
      if (shut && !cuts) out += `M${left.join('L')}ZM${right.reverse().join('L')}Z`; else lay();
    }
    return out;
  }
  const strokes = memo(key => { const [width, upto, light, d] = key.split('|'); return stroke(d, +width, +upto, light ? +light : null); }, 500);
  const pen = (d, width, upto = 1, light = null) => strokes(`${width.toFixed(2)}|${upto.toFixed(3)}|${light === null ? '' : light.toFixed(2)}|${d}`);

  // One outline becoming another. Both are kept corner for corner, so the change begins and ends exactly on the drawings.
  // The box around a path: left, top, right, bottom.
  const reach = subs => subs.reduce((all, {points}) => points.reduce(([l, t, r, b], [x, y]) => [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)], all), [Infinity, Infinity, -Infinity, -Infinity]);
  const apply = ([a, b, c, d, e, f], subs) => subs.map(({points, closed}) => ({closed, points: points.map(([x, y]) => [a * x + c * y + e, b * x + d * y + f])}));
  function measure({points, closed}) {
    const ring = closed ? [...points, points[0]] : points, at = [0];
    for (let i = 1; i < ring.length; i++) at.push(at[i - 1] + Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]));
    const whole = at.at(-1) || 1;
    let area = 0, x = 0;
    for (let i = 1; i < ring.length; i++) { area += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]; x += (ring[i][0] + ring[i - 1][0]) / 2 * (at[i] - at[i - 1]); }
    return {ring, closed, at: at.map(v => v / whole), area, x: x / whole};
  }
  const flip = s => measure({closed: s.closed, points: (s.closed ? s.ring.slice(0, -1) : [...s.ring]).reverse()});
  function point({ring, at}, u) {
    let lo = 1, hi = at.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (at[mid] < u) lo = mid + 1; else hi = mid; }
    const s = at[lo] > at[lo - 1] ? (u - at[lo - 1]) / (at[lo] - at[lo - 1]) : 0;
    return [ring[lo - 1][0] + (ring[lo][0] - ring[lo - 1][0]) * s, ring[lo - 1][1] + (ring[lo][1] - ring[lo - 1][1]) * s];
  }
  const wrap = u => { const v = u % 1; return v < 0 ? v + 1 : v; };
  function pair(a, b) {
    const COUNT = 36, goal = Array.from({length: COUNT}, (_, i) => point(b, i / COUNT));
    const cost = (s, shift) => goal.reduce((sum, [x, y], i) => { const [u, v] = point(s, s.closed ? wrap(i / COUNT + shift) : i / COUNT); return sum + (u - x) ** 2 + (v - y) ** 2; }, 0);
    let best = {s: a, shift: 0, cost: Infinity};
    for (const s of a.closed && b.closed ? [a] : [a, flip(a)])
      for (let i = 0; i < (s.closed ? COUNT : 1); i++) { const c = cost(s, i / COUNT); if (c < best.cost) best = {s, shift: i / COUNT, cost: c}; }
    const {s, shift} = best, stops = [...new Set([...b.at, ...s.at.map(u => s.closed ? wrap(u - shift) : u)].map(u => Math.round(u * 1e5) / 1e5))].sort((p, q) => p - q);
    return {closed: b.closed && s.closed, x: b.x, from: stops.map(u => point(s, s.closed ? (u === 1 ? wrap(1 - 1e-9 + shift) : wrap(u + shift)) : u)), to: stops.map(u => point(b, u))};
  }
  // Pair every outline on one side with one on the other, left to right. The side with fewer splits or fuses.
  // All closed outlines turn the same way round, so copies that lie on each other fuse instead of cancelling out.
  const wound = s => { const m = measure(s); return m.closed && m.area < 0 ? flip(m) : m; };
  function plan(before, after) {
    const a = before.map(wound).sort((p, q) => p.x - q.x), b = after.map(wound), order = b.map((_, i) => i).sort((p, q) => b[p].x - b[q].x), pairs = b.map(() => []), most = Math.max(a.length, b.length);
    if (a.length) for (let i = 0; i < most; i++) { const j = order[Math.floor(i * b.length / most)]; pairs[j].push({...pair(a[Math.floor(i * a.length / most)], b[j]), delay: most > 1 ? i / (most - 1) : 0}); }
    return pairs;
  }
  const between = ({from, to, closed}, k) => `M${from.map(([x, y], i) => `${n(x + (to[i][0] - x) * k)} ${n(y + (to[i][1] - y) * k)}`).join('L')}${closed ? 'Z' : ''}`;
  const length = ({points, closed}) => (closed ? [...points, points[0]] : points).reduce((sum, p, i, all) => i ? sum + Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) : 0, 0);
  const trace = ({points, closed}) => `M${points.map(p => p.map(n).join(' ')).join('L')}${closed ? 'Z' : ''}`;
  return {flatten, pen, apply, reach, plan, between, length, trace};
})();

// ---- forms/_pen.js
// Outline helpers shared by the forms. All closed shapes wind the same way, so
// overlapping parts of one path fuse instead of cutting holes in each other.
Loom.pen = (function () {
  const n = v => (Math.round(v * 10) / 10).toString();
  const circle = (x, y, r, ry = r) => `M${n(x + r)} ${n(y)}A${n(r)} ${n(ry)} 0 1 0 ${n(x - r)} ${n(y)}A${n(r)} ${n(ry)} 0 1 0 ${n(x + r)} ${n(y)}Z`;
  const box = (x, y, w, h) => `M${n(x)} ${n(y)}V${n(y + h)}H${n(x + w)}V${n(y)}Z`;
  // A limb: round at both ends, thicker at one.
  function bar(x, y, u, v, r, q = r) {
    const k = Math.hypot(u - x, v - y) || 1, a = -(v - y) / k, b = (u - x) / k;
    return `M${n(x + a * r)} ${n(y + b * r)}L${n(u + a * q)} ${n(v + b * q)}A${n(q)} ${n(q)} 0 0 0 ${n(u - a * q)} ${n(v - b * q)}L${n(x - a * r)} ${n(y - b * r)}A${n(r)} ${n(r)} 0 0 0 ${n(x + a * r)} ${n(y + b * r)}Z`;
  }
  // A smooth stroke through points.
  function through(points, closed = false, start = 'M') {
    const N = points.length, at = i => closed ? points[(i + N) % N] : points[Math.max(0, Math.min(N - 1, i))];
    let d = `${start}${n(points[0][0])} ${n(points[0][1])}`;
    for (let i = 0; i < (closed ? N : N - 1); i++) {
      const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      d += `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (e[0] - b[0]) / 6)} ${n(c[1] - (e[1] - b[1]) / 6)} ${n(c[0])} ${n(c[1])}`;
    }
    return closed ? d + 'Z' : d;
  }
  // Points in the order that winds like the rest, whichever way they were listed.
  const wound = points => points.reduce((sum, [x, y], i) => { const [u, v] = points[(i + 1) % points.length]; return sum + x * v - u * y; }, 0) > 0 ? [...points].reverse() : points;
  const blob = points => through(wound(points), true);                                       // Smooth all the way round.
  const bust = points => through(wound(points)) + 'Z';                                       // Smooth, and cut straight from the last point to the first.
  const cut = points => `M${wound(points).map(p => p.map(n).join(' ')).join('L')}Z`;         // Straight sides.
  // A brush stroke through points, as wide at each one as `widths` says. Arms, tails, smoke and stems.
  function ribbon(points, widths) {
    const last = points.length - 1, p = i => points[Math.max(0, Math.min(last, i))], line = [];
    for (let i = 0; i < last; i++) for (let k = i ? 1 : 0; k <= 7; k++) {
      const s = k / 7, [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
      line.push([...[0, 1].map(j => 0.5 * (2 * b[j] + (c[j] - a[j]) * s + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * s * s + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * s ** 3)), (widths[i] + (widths[i + 1] - widths[i]) * s) / 2]);
    }
    const sides = [[], []];
    line.forEach(([x, y, r], i) => {
      const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]], k = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = -(b[1] - a[1]) / k * r, v = (b[0] - a[0]) / k * r;
      sides[0].push(`${n(x + u)} ${n(y + v)}`);
      sides[1].unshift(`${n(x - u)} ${n(y - v)}`);
    });
    const [r, q] = [line[0][2], line.at(-1)[2]].map(v => n(Math.max(v, 0.1)));
    return `M${sides[0].join('L')}A${q} ${q} 0 0 0 ${sides[1][0]}L${sides[1].slice(1).join('L')}A${r} ${r} 0 0 0 ${sides[0][0]}Z`;
  }
  // A leaf or a petal from its stem: `bend` curls the tip over.
  function leaf(x, y, a, long, wide, bend = 0) {
    const tip = [x + long * Math.sin(a + bend), y - long * Math.cos(a + bend)], mid = [x + long * 0.5 * Math.sin(a), y - long * 0.5 * Math.cos(a)], u = wide * Math.cos(a), v = wide * Math.sin(a);
    return `M${n(x)} ${n(y)}Q${n(mid[0] + u)} ${n(mid[1] + v)} ${n(tip[0])} ${n(tip[1])}Q${n(mid[0] - u)} ${n(mid[1] - v)} ${n(x)} ${n(y)}Z`;
  }
  const about = (x, y, a, k = 1) => { const c = k * Math.cos(a), s = k * Math.sin(a); return [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]; };
  const rand = i => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const ease = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  // How present a part is around `t`, smooth over a few seconds.
  const present = (sound, part, t, before = 2.4, after = 1.6) => {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += sound.level(part, t - before + (before + after) * i / 9);
    return sum / 10;
  };
  return {n, circle, box, bar, through, blob, bust, cut, ribbon, leaf, about, rand, ease, present};
})();

// ---- scenes/_scene.js
// A scene is a place that fills the picture behind the figure, computed for every pixel of the screen.
// Like a form it names no colour. For each point it says what is there, and the look decides how to paint that:
//   {about, still?, glsl, night?, floor?, paint?, numbers?(motion), far?(motion)}
//   `glsl` ends in `void main()` and writes `o = vec4(light, cover, glow, deep)`, each 0-1:
//     light: how much of the sun falls on it. cover: how much it hides the sky. glow: light of its own.
//     deep: 0 close by, 1 so far away that it melts into the sky.
//   `still` is a pass of the same kind that never changes, drawn once for each window size. It may be slow and rich.
//     `glsl` reads it as `uniform sampler2D <name>Still`.
//   `night` 0-1 turns the sun's path on the water into the moon's. The scene covers the sun and draws the moon itself.
//   `paint` holds GLSL functions that replace a look's own way of painting a scene, by look: `paint: {cut: 'vec3 sea_cut(...)'}`
//     takes what `plain_cut` below takes, and may call it.
//   `numbers(motion)` returns uniforms of the scene's own, for what the shader can't find out about the song by itself:
//     `{uSeaSwells: [...]}` fills `uniform vec4 uSeaSwells[8]`. The looks see them too, so `paint` can use them.
//   `far(motion)` returns SVG paths as a form's does, for tubes (`farline`) and single lights (`lamp`).
//     The frame is 1000 units high there, with x = 0 in the middle, y = 0 on the horizon and up negative.
//     `motion.aspect` is width over height, and `motion.sun` is where the sun stands and how large it is, as [x, y, radius] in half
//     frame heights: it is drawn at x = 500 * sun[0], y = -500 * sun[1] with a radius of 500 * sun[2].
//   `shore` is how high above the horizon its water begins, for a look that lays the water itself.
//   `floor: true` says that the scene fills the whole frame. It is then painted over the look's own ground, sunlit path and
//     reflections as well, as far as its `cover` hides them. Its `paint` can call `figureLod(uv, blur)` to mirror the figure itself.
//   `u<Name>` is how far the scene has arrived, 0-1, for one that rises, rolls in or fades up in its own way.
// In a scene, as in every pass: `p` runs from -1 to 1 up the frame and wider across, the horizon is at HORIZON,
// the sun has the radius RADIUS and its middle at `sunAt()`, which a shot may move, `uTime` is in seconds and `uBars` in bars of the song.
(function () {
  const COMMON = `
const float HORIZON = -.47;
uniform vec3 uSunSpot;        // Where a shot puts the sun: across and above the horizon, and its radius. In half frame heights.
#define RADIUS uSunSpot.z
uniform float uBars, uLow, uVoice, uAir;
vec2 place() { return (gl_FragCoord.xy * 2. - uRes) / uRes.y; }
vec2 sunAt() { return vec2(uSunSpot.x, HORIZON + uSunSpot.y); }
`;
  // What each look starts from. A scene's own version has the same name and arguments, and may call the plain one.
  const PLAIN = {
    // Silk: light in the air. `back` is the sky with the sun in it.
    cut: `
vec3 plain_cut(vec3 back, Scene s, vec2 p) {
  float up = p.y - HORIZON;
  vec3 air = mix(uPal[1] * .9 + uPal[4] * .12, mix(uSky[0], uSky[1], smoothstep(0., .62, up)) * .8, uRich);
  vec3 dark = mix(uPal[0] * .7 + uPal[1] * .22, uSky[2] * .30 + uPal[0] * .5, uRich), lit = mix(uPal[2] * .5 + uPal[5] * .3, uSun[0] * .8, uRich);
  vec3 body = mix(dark, air, s.deep) + lit * s.light * (1. - .55 * s.deep);
  return mix(back, body, s.cover) + mix(uPal[3], uSun[0], uRich * .5) * s.glow;
}`,
    // Neon: a dark room. `glow` is the light the tubes throw on this spot.
    lit: `
vec3 plain_lit(vec3 col, Scene s, vec2 p, vec3 glow) {
  vec3 haze = mix(uPal[1] * .5, uSky[1] * .10 + uSky[2] * .16, uRich);
  return mix(col, haze * (.12 + .5 * s.deep + .5 * s.light) + glow * .10, s.cover * .9) + mix(uPal[3], hue(.5 + .28 * p.x), uRich * .6) * s.glow * .8;
}`,
    // Block: flat colour with hard edges. Everything has to end in one of a few tones.
    poster: `
vec3 plain_poster(vec3 back, Scene s, vec2 p) {
  float steps = 4., tone = floor(clamp(s.deep, 0., .999) * steps) / (steps - 1.), w = fwidth(s.light) + .01;
  vec3 far = uPlanes[0], near = uPlanes[7], body = mix(near, far, tone * .72);
  body = mix(body, mix(body, uPlanes[6], .55), smoothstep(.5 - w, .5 + w, s.light));
  return mix(mix(back, body, smoothstep(.45, .55, s.cover)), uPlanes[6], smoothstep(.3, .5, s.glow));
}`,
    // Ink: how much pigment to lay down here, as absorption for each of red, green and blue. White is paper left bare.
    ink: `
vec3 plain_ink(Scene s, vec2 p, float cloud, vec3 pigment) {
  return pigment * s.cover * mix(1.5, .16, s.deep) * (1. - .85 * s.light) * (.7 + .6 * cloud) * (1. - s.glow);
}`,
    // Sketch: a print. Tone is the density of the grain, and \`plate\` is the second colour.
    print: `
vec3 plain_print(vec3 col, Scene s, vec2 p, vec3 paper, vec3 plate) {
  vec3 ground = mix(col, paper, s.cover);
  return ground * mix(vec3(1.), plate, s.cover * grains(mix(.80, .12, s.deep) * (1. - .8 * s.light)) * .85) + (paper - ground) * s.glow;
}`,
    // Glass: what colour this piece of the window has. `back` is the sky in it, `p` this point and `q` the middle of the piece.
    leaded: `
vec3 plain_leaded(vec3 back, Scene s, vec2 p, vec2 q) {
  vec3 near = mix(uPal[1] * .5, hue(.62 + .10 * q.x) * .16, uRich), far = mix(mix(uPal[1], uPal[2], .5), back * .55 + hue(.70 + .12 * q.x) * .22, uRich);
  vec3 body = mix(near, far, smoothstep(.0, .9, s.deep)) * (.75 + .5 * hash(floor(q * 97.))), lit = mix(uPal[3], uSun[0], uRich);
  float bright = .45 * s.light + .55 * smoothstep(.30, .52, s.light);
  return mix(back, mix(body, lit, .85 * bright * (1. - .5 * s.deep)), s.cover) + lit * s.glow * 1.3;
}`,
  };
  const names = () => Object.keys(Loom.scenes), amount = name => 'u' + name[0].toUpperCase() + name.slice(1);
  let settled = [];
  Loom.scenery = {
    PLAIN, amount,
    // A page may bring scenes of its own, at any time before it asks for a look. The looks are then made again with them.
    settle() {
      const now = Object.values(Loom.scenes);
      if (now.length === settled.length && now.every((scene, i) => scene === settled[i])) return;
      settled = now;
      Loom.scenery.dress();
    },
    // How far each scene in these poses has arrived, 0-1, as the numbers the passes ask for. `uScene` is the furthest of
    // those that end at the horizon, and `uFloor` of those that paint the floor too.
    amounts(poses, {flow}) {
      const out = {uBars: flow * 4, uNight: 0, uScene: 0, uFloor: 0, uShore: 0, uSunSpot: poses.find(p => p.sun)?.sun || [0.5, 0.48, 0.72]};
      for (const name of names()) out[amount(name)] = 0;
      for (const {scene, numbers, rise = 1} of poses) if (scene) {
        Object.assign(out, numbers);
        const k = Math.max(0, Math.min(1, rise));
        out[amount(scene)] = k;
        out.uShore = Math.max(out.uShore, k * (Loom.scenes[scene].shore || 0));
        out[Loom.scenes[scene].floor ? 'uFloor' : 'uScene'] = Math.max(out[Loom.scenes[scene].floor ? 'uFloor' : 'uScene'], k);
        out.uNight = Math.max(out.uNight, k * (Loom.scenes[scene].night || 0));
      }
      return out;
    },
    // The passes that work the scenes out, to go in front of the pass that paints them.
    passes: () => names().flatMap(name => {
      const {still, glsl} = Loom.scenes[name], when = v => v[amount(name)] > 0;
      return [...(still ? [{name: name + 'Still', scale: 1, still: true, when, glsl: COMMON + still}] : []), {name: name + 'Scene', scale: 1, when, glsl: `${COMMON}uniform float ${amount(name)};\n${glsl}`}];
    }),
    // What a look needs in front of its own shader: every scene's picture and the functions that paint it.
    glsl: look => `${COMMON}
uniform float uNight, uScene, uFloor;
struct Scene { float light, cover, glow, deep; };
${names().map(name => `uniform sampler2D ${name}Scene;\nuniform float ${amount(name)};`).join('\n')}
Scene sceneAt(sampler2D from, vec2 p, float amount) { vec4 s = texture(from, (p * uRes.y / uRes + 1.) * .5); return Scene(s.r, s.g * amount, s.b * amount, s.a); }
`,
    painters: look => PLAIN[look] + names().map(name => Loom.scenes[name].paint?.[look] || '').join('\n'),
    // One line for every scene that is on: `call` gets the name of the function that paints it and of its texture, and the scene is in `s`.
    // `each` has the scenes that end at the horizon, and `floors` those that go on below it.
    each: (look, at, call, floor = false) => names().filter(name => !!Loom.scenes[name].floor === floor && !(look === 'leaded' && Loom.scenes[name].shore)).map(name => `if (${amount(name)} > 0.) { Scene s = sceneAt(${name}Scene, ${at}, ${amount(name)}); ${call(`${Loom.scenes[name].paint?.[look] ? name : 'plain'}_${look}`, `${name}Scene`)} }`).join('\n  '),
    floors: (look, at, call) => Loom.scenery.each(look, at, call, true),
  };
})();

// ---- scenes/mountains.js
// A high range at first light. The land is a real height field, marched once for each window size.
// Distances are in kilometres. `x` runs across, `z` away from the viewer, and the main peak stands 9 km off.
(function () {
  // Peaks are placed by where they should stand in the picture: across, up, how far away, how wide, and the turn of their aretes.
  const PEAKS = [
    [-0.40, 0.80, 9.0, 5.6, 0.45], [-0.88, 0.30, 8.0, 3.2, 1.35], [-1.36, 0.48, 11.5, 5.2, 0.80], [-2.05, 0.46, 10.0, 4.6, 1.20],
    [0.10, 0.06, 7.4, 2.4, 1.10], [1.46, 0.40, 10.5, 4.6, 2.00], [1.02, 0.02, 9.0, 2.6, 2.20], [2.05, 0.52, 11.0, 5.0, 1.70],
  ];
  const f = v => Number(v).toFixed(4), LAND = `
const float mountains_EYE = -.26, mountains_F = 3.;   // Where the viewer's own level lies in the picture, and how long the lens is.
const vec4 mountains_peak[8] = vec4[8](${PEAKS.map(([x, y, z, r]) => `vec4(${f(x * z / 3)}, ${f(z)}, ${f((y + 0.26) * z / 3)}, ${f(r)})`).join(', ')});
const vec2 mountains_turn[8] = vec2[8](${PEAKS.map(p => `vec2(${f(Math.cos(p[4]))}, ${f(Math.sin(p[4]))})`).join(', ')});
// A tall screen is too narrow for the range, so the view turns toward the main peak, where the hut and the lanterns are.
float mountains_aside() { return .42 * smoothstep(1.4, .5, uRes.x / uRes.y); }
`;
  const aside = aspect => .42 * Loom.pen.ease(1.4, .5, aspect);
  const STILL = LAND + `
const float mountains_FLOOR = -1.1;
float mountains_noise(vec2 p) { return noise(p) * 2. - 1.; }
// The big shapes: placed peaks with three aretes each, and behind them range after range. Lesser spurs branch off all of them.
float mountains_mass(vec2 q) {
  float size = sqrt(q.y / 9.);
  vec2 s = q / size;
  float spurs = .17 * abs(mountains_noise(s * mat2(.8, .6, -.6, .8) * 1.35 + 7.)) + .06 * abs(mountains_noise(s * mat2(.6, -.8, .8, .6) * 3.1 + 2.)) + .022 * abs(mountains_noise(s * 6.7 + 11.)) + .012 * abs(mountains_noise(s * mat2(.8, .6, -.6, .8) * 14. + 11.));
  q += .26 * vec2(mountains_noise(q * 1.1 + 3.), mountains_noise(q * 1.1 + 17.));
  float h = mountains_FLOOR;
  for (int i = 0; i < 8; i++) {
    vec4 k = mountains_peak[i];
    vec2 d = q - k.xy;
    float r = length(d);
    if (r > k.w * 1.6) continue;
    vec2 u = d / max(r, 1e-3), three = vec2(u.x * (4. * u.x * u.x - 3.), u.y * (3. - 4. * u.y * u.y));
    float crest = sqrt(max(0., .5 - .5 * dot(three, mountains_turn[i])));
    float s = clamp(1. - r * (.72 + .55 * crest) / k.w, 0., 1.);
    h = max(h, mountains_FLOOR + (k.z - mountains_FLOOR) * pow(s, 1.42));
  }
  for (float i = 0.; i < 4.; i++) {
    float far = 15. * pow(1.52, i), at = q.x / far * 3.;
    if (abs(q.y - far) > far * .24) continue;
    float line = far + far * .07 * mountains_noise(vec2(at * 2.3, i * 9.));
    float ridge = 1. - abs(mountains_noise(vec2(at * (1.7 + .4 * i) + i * 13., i))), teeth = 1. - abs(mountains_noise(vec2(at * (4.6 + i) + i * 7., i + 40.)));
    float open = smoothstep(.0, 1.3, abs(at - .55)), up = -.15 + .105 * i + (.44 - .07 * i) * open + (.24 - .03 * i) * (ridge - .5) + .09 * (teeth - .5);
    float top = (up + .26) * far / 3.;
    h = max(h, mix(mountains_FLOOR, top, pow(clamp(1. - abs(q.y - line) / (far * .16), 0., 1.), 1.2)));
  }
  return h - (spurs - .06) * size * smoothstep(mountains_FLOOR, mountains_FLOOR + size, h);
}
// Couloirs that run down the slope, as water and avalanches cut them, with a sharp rib between each two. Value 0-1, then its slope.
vec3 mountains_gully(vec2 p, vec2 side) {
  vec2 cell = floor(p), f = p - cell, wave = vec2(0.);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 at = vec2(x, y), id = cell + at, v = f - at - vec2(hash(id), hash(id + 57.));
    float a = dot(v, side) * 3.1416 + 6.2832 * hash(id + 91.);
    wave += vec2(cos(a), sin(a)) * max(0., exp(-2.2 * dot(v, v)) - .02);
  }
  float len = max(length(wave), 1e-3), c = wave.x / len, s = wave.y / len, k = smoothstep(0., .25, len);
  float a = sqrt(c * c + .006);
  return vec3(1. - a, c * s / a * 3.1416 * side) * k;
}
float mountains_hollow;   // How deep in a couloir the last place looked at lies, where snow gathers.
// Height and slope of the finished land. \`fine\` is how many sizes of gully to cut. With only a few of them the slope is that of the large faces.
vec3 mountains_land(vec2 q, float fine) {
  float r = length(q), size = sqrt(r / 9.), e = .010 * size, wide = .13 * size, h = mountains_mass(q);
  vec2 slope = fine < 5. ? vec2(0.) : vec2(mountains_mass(q + vec2(e, 0.)) - h, mountains_mass(q + vec2(0., e)) - h) / e;   // Only the light asks for it.
  // Water follows the lie of the land around it. On a crest the two sides cancel, so the couloirs fade out there and leave it sharp.
  float a = mountains_mass(q + vec2(0., wide)), b = mountains_mass(q + vec2(.866, -.5) * wide), c = mountains_mass(q - vec2(.866, .5) * wide);
  vec2 fall = vec2((b - c) / 1.732, (2. * a - b - c) / 3.) / wide;
  // Far ranges are larger and carry larger gullies, but not in full proportion, so that they still look far.
  vec2 m = 6. * vec2(q.x / sqrt(2. * (r + q.y)), sqrt(.5 * (r + q.y)));
  float amp = .24, freq = .95, high = smoothstep(mountains_FLOOR, mountains_FLOOR + 1.2 * size, h);
  mountains_hollow = 0.;
  for (float i = 0.; i < fine; i++) {
    float steep = length(fall);
    vec3 g = mountains_gully(m * freq, vec2(-fall.y, fall.x) / max(steep, 1e-3));
    float k = amp * high * smoothstep(.15, 1., steep);
    h += (g.x - .3) * k * size;
    mountains_hollow += (.36 - g.x) * smoothstep(.0, .9, steep) * exp2(-abs(i - 1.) * .7);
    slope += g.yz * k * freq;
    fall += g.yz * k * freq * .8;
    amp *= .39; freq *= 2.15;
  }
  return vec3(h, fine < 5. ? fall : slope);
}
void main() {
  vec2 p = place();
  o = vec4(0.);
  float rise = (p.y - mountains_EYE) / mountains_F, across = (p.x - mountains_aside()) / mountains_F, z = 3.2, dz = 0.;
  if (p.y > .95 || p.y < HORIZON - .02) return;
  vec3 land;
  bool hit = false;
  for (int i = 0; i < 900 && z < 72.; i++) {
    vec2 q = vec2(across * z, z);
    float gap = rise * z - mountains_mass(q), shell = .31 * sqrt(z / 9.);
    if (gap < shell) {
      gap = rise * z - mountains_land(q, 3.).x;
      if (gap < 0.) { hit = true; break; }
      // Never faster than the steepest rock falls away, or thin crests slip between two steps and the ridge frays.
      dz = max(gap * .2, .0005 * z);
    } else dz = max((gap - shell) * mix(.4, .24, smoothstep(.42, .58, abs(across))), .006 * z);   // Off to the sides a ray crosses the crests aslant, and they rise faster.
    z += dz;
  }
  if (!hit) return;
  // Step back to where the ray went in.
  float before = z - dz;
  for (int i = 0; i < 6; i++) { float mid = (before + z) * .5; if (rise * mid < mountains_land(vec2(across * mid, mid), 3.).x) z = mid; else before = mid; }
  vec3 at = vec3(across * z, rise * z, z);
  land = mountains_land(at.xz, 6.);
  vec3 n = normalize(vec3(-land.y, 1., -land.z));
  // The sun is drawn close, so its light fans out from where it stands and the slopes on both sides of it turn toward it.
  vec3 sun = normalize(vec3((1.7 - at.x) * .34, .40, .62));
  float facing = dot(n, sun), shade = 1., s = .05;
  for (int i = 0; i < 64 && facing > 0.; i++) { vec3 a = at + sun * s; shade = min(shade, 9. * (a.y - mountains_land(a.xz, 2.).x + .02) / s); s += .018 + s * .06; if (shade < 0.) break; }
  float direct = max(0., facing) * smoothstep(0., 1., shade);
  // Snow lies where it is high and not too steep, and longest in the couloirs. The ribs between them are bare rock.
  float snow = smoothstep(-.12, .22, n.y - .60 + .34 * mountains_hollow + .16 * smoothstep(-.4, 2.4, at.y));
  // What is not in the sun is lit by the sky.
  float sky = (.35 + .65 * n.y) * mix(.22, 1., snow);
  // How far the large face it belongs to turns toward the sun, for a look that cuts the mountain out of flat colour.
  vec2 face = mountains_land(at.xz, 2.).yz;
  o = vec4(direct * mix(.38, 1.25, snow) + .10 * sky, 1., .5 + .5 * dot(normalize(vec3(-face.x, 1., -face.y)), sun), z / 64.);
}`;
  // The finished land at a place in the picture: light, cover, how its face is turned, distance. Four looks half a pixel apart take the steps off the ridges.
  const ROCK = `
uniform sampler2D mountainsStill;
vec4 mountains_rock(vec2 p) {
  vec2 uv = (p * uRes.y / uRes + 1.) * .5, a = .5 / uRes, b = vec2(a.x, -a.y);
  return .25 * (texture(mountainsStill, uv + a) + texture(mountainsStill, uv - a) + texture(mountainsStill, uv + b) + texture(mountainsStill, uv - b));
}
`;
  // The ridges as a glass bender would follow them: across, up, traced from the finished land. How bright, then the points.
  const RIDGES = [
    [1.7, [-2.4, -.42], [-2, -.31], [-1.82, -.18], [-1.62, -.11], [-1.45, .05], [-1.29, .1], [-1.16, .16], [-1.05, .295], [-.93, .4], [-.8, .5], [-.71, .54], [-.62, .66], [-.51, .7], [-.43, .815], [-.378, .853], [-.31, .78], [-.2, .69], [-.09, .602], [.02, .515], [.11, .447], [.22, .31], [.33, .245], [.42, .133], [.49, .055], [.62, .03], [.7, -.02], [.77, -.05]],
    [1.2, [.77, -.05], [.89, .04], [1.04, .16], [1.15, .122], [1.24, .2], [1.38, .33], [1.467, .42], [1.54, .3], [1.65, .235]],
    [1, [1.65, .235], [1.8, .38], [1.93, .48], [2.05, .47], [2.4, .3]],
    [1.2, [-2.4, .3], [-2, .42], [-1.87, .28], [-1.73, .22], [-1.62, .3], [-1.5, .42], [-1.38, .47], [-1.29, .47], [-1.2, .378], [-1.13, .276], [-1.08, .24]],
    [.7, [-1.27, .45], [-1.2, .524], [-1.13, .455], [-1.02, .484], [-.9, .455], [-.87, .44]],
    [.7, [.36, .23], [.49, .25], [.58, .187], [.65, .167], [.71, .213], [.75, .176], [.87, .233], [.93, .278], [.98, .256], [1.11, .362], [1.18, .3], [1.27, .318], [1.39, .36]],
  ];
  // The sun is a tube as well, and ends where the land hides it. On a tall screen the peak cuts it in two.
  const skyline = x => Math.max(...RIDGES.flatMap(([, ...points]) => points.slice(1).map(([u, v], i) => { const [a, b] = points[i]; return x >= a && x <= u ? b + (v - b) * (x - a) / (u - a) : -1; })));
  function sunrise(aspect, sun) {
    const {n} = Loom.pen, arcs = [[]], r = n(500 * sun[2]);
    for (let i = 0; i <= 180; i++) {
      const a = i * Math.PI / 180, x = sun[0] - sun[2] * Math.cos(a), y = sun[1] - .47 + sun[2] * Math.sin(a);
      if (y > skyline(x - aside(aspect)) + .006) arcs.at(-1).push(`${n(x * 500)} ${n((y + .47) * -500)}`);
      else if (arcs.at(-1).length) arcs.push([]);
    }
    return arcs.filter(arc => arc.length > 1).map(arc => `M${arc[0]}A${r} ${r} 0 0 1 ${arc.at(-1)}`).join('');
  }
  // The way up runs along the left ridge of the main peak, a few steps below the crest where it is dark.
  const WAY = RIDGES[0].slice(5, 16).map(([x, y]) => [x + .016, y - .030]), LAMPS = 14;
  const steps = WAY.map(([x, y], i) => i ? Math.hypot(x - WAY[i - 1][0], y - WAY[i - 1][1]) : 0), whole = steps.reduce((a, b) => a + b);
  function along(k) {
    let left = Math.max(0, Math.min(1, k)) * whole, i = 1;
    while (i < WAY.length - 1 && left > steps[i]) left -= steps[i++];
    const [a, b] = [WAY[i - 1], WAY[i]], q = Math.min(1, left / steps[i]);
    return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q];
  }
  // Who carries a lantern: the parts that are heard through most of the song, the first to come in at the front.
  const teams = new WeakMap();
  function team(sound) {
    if (!teams.has(sound)) teams.set(sound, sound.notes.map((notes, part) => ({part, notes, heard: new Set(notes.map(n => n[0] >> 3)).size})).filter(p => p.heard).sort((a, b) => b.heard - a.heard).slice(0, LAMPS).sort((a, b) => a.notes[0][0] - b.notes[0][0]).map(p => p.part));
    return teams.get(sound);
  }

  Loom.scenes.mountains = {
    about: 'A high range at sunrise, ridge behind ridge, with mist in the valleys and a hut below the summit. The mist thickens with the air of the song, the lead voice brings the light down from the summits, and up to fourteen parts each carry a lantern up the ridge that burns while they play.',
    still: STILL,
    glsl: LAND + ROCK + `uniform vec4 uMountainsLanterns[${LAMPS}];   // Where each one is and how brightly it burns.
void main() {
  vec2 p = place();
  o = vec4(0., 0., 0., 1.);
  if (p.y > .95 || p.y < HORIZON - .02) return;
  vec4 s = mountains_rock(p);
  float fine = 1.5 / uRes.y;
  vec2 sun = p - sunAt();
  p.x -= mountains_aside();   // From here on, places are those of the land.
  // One small hut on the shoulder of the main peak says how large everything else is.
  vec2 h = p - vec2(-.728, .529);
  if (abs(h.x) < .04 && abs(h.y) < .05) {
    float wall = max(abs(h.x) - .0125, abs(h.y - .006) - .012), roof = max(.80 * h.y + .60 * abs(h.x) - .0245, .014 - h.y), pipe = max(abs(h.x - .008) - .0018, abs(h.y - .026) - .008);
    float hut = smoothstep(fine, -fine, min(min(wall, roof), pipe)), pane = smoothstep(fine, -fine, max(abs(h.x + .002) - .0036, abs(h.y - .008) - .0036));
    s = mix(s, vec4(0., 1., 0., 8. / 64.), hut);
    o.b = pane;
  }
  if (s.g < .002) return;
  float z = s.a / s.g * 64., up = p.y - mountains_EYE, far = log2(z / 7.), drift = uBars * .035;
  float glare = exp(-dot(sun, sun) * 1.1);
  // Mist lies in every valley. Its surface is higher the further off it is, and heaves slowly.
  float swirl = fbm(vec2(p.x * 1.25 / (1. + .25 * far) + drift + far * .7, p.y * 3.4 - drift * .3 + far * 1.1));
  float wisp = fbm(vec2(p.x * 3.6 - drift * 1.6 + swirl * 1.4, p.y * 9. + far * .9 + swirl * 2.));
  float top = .02 + .13 * far + .85 * (swirl - .5) + .30 * (wisp - .5) + .20 * uAir + .9 * (1. - uMountains);   // It comes out of the mist as it arrives.
  float mist = smoothstep(.26, -.22, up - top);
  // Clear air takes a little of everything that is far away, but only mist takes all of it.
  float haze = min(.90, 1. - exp(-(z - 5.) / 17. * (.55 + .9 * exp(-max(0., up) * 2.2))));
  float deep = 1. - (1. - haze) * (1. - mist);
  // The first light is on the summits. The voice brings it down into the valleys.
  float line = mix(.62, -.02, uVoice), first = mix(.62, 1.12, smoothstep(line - .28, line + .22, p.y));
  float light = s.r * first / s.g * (1. - mist) + .35 * deep * glare;
  if (p.x > -1.4 && p.x < -.3) for (int i = 0; i < ${LAMPS}; i++) {
    vec4 l = uMountainsLanterns[i];
    float d = length(p - l.xy);
    if (l.z > .01 && d < .06) o.b = max(o.b, l.z * (smoothstep(.0034 + fine, .0034 - fine, d) + .28 * exp(-d * d * 12000.) + .10 * exp(-d * 80.) * smoothstep(.06, .03, d)));
  }
  o = vec4(light, s.g, o.b * (1. - .6 * mist), deep);
}`,
    paint: {
      // A lantern is a flame, so it keeps the warm end of the palette whatever colour the sun has.
      cut: `
vec3 mountains_cut(vec3 back, Scene s, vec2 p) {
  float glow = s.glow;
  s.glow = 0.;
  return plain_cut(back, s, p) + mix(mix(uPal[5], uPal[3], .5), mix(uSky[0], uPal[3], .35), uRich) * glow * 1.5;
}`,
      // The sun is one great arc of glass behind the range, and the snow catches the colour of the tubes above it.
      lit: `
vec3 mountains_lit(vec3 col, Scene s, vec2 p, vec3 glow) {
  vec3 gas = mix(uPal[5], hue(.5 + .28 * p.x + .10 * p.y), uRich);
  float off = length(p - sunAt()) - RADIUS, near = .20 * exp(-abs(off) * 26.) + .085 * exp(-abs(off) * 5.) + .030 * smoothstep(.01, -.01, off);
  col += gas * near * (.8 + .5 * uVoice) * uMountains * (1. - s.cover);
  return plain_lit(col, s, p, glow) + gas * s.light * s.cover * (1. - .7 * s.deep) * .17;
}`,
      // A poster is a few large shapes, so each mountain is cut from three flat tones by the way its faces turn.
      poster: ROCK + `
vec3 mountains_poster(vec3 back, Scene s, vec2 p) {
  vec4 land = mountains_rock(p);
  float far = log2(max(land.a / max(land.g, .01) * 64., 4.) / 5.) / 3.5, ridge = floor(far * 6.) / 6., px = 1.5 / uRes.y, face = land.b / max(land.g, .01), w = fwidth(face) + .003;
  vec3 near = uPlanes[7], pale = uPlanes[2], body = mix(near, pale, ridge * .80);
  body = mix(body, mix(near, pale, ridge * .80 + .15), smoothstep(.47 - w, .47 + w, face));
  float line = .77 - .05 * uVoice + .12 * ridge;
  body = mix(body, uPlanes[6], smoothstep(line - w, line + w, face) * (.82 - .35 * ridge));
  for (float i = 0.; i < 2.; i++) {
    float bank = -.36 + 1.1 * (1. - uMountains) + .16 * i + .30 * ridge + .06 * uAir + .15 * noise(vec2(p.x * (1.5 + i) + uBars * (.05 - .08 * i) + ridge * 23., i * 5. + ridge * 9.));
    body = mix(body, mix(near, pale, .42 + .30 * (1. - i) + .2 * ridge), smoothstep(px, -px, p.y - bank));
    if (p.y < bank) break;
  }
  return mix(mix(back, body, smoothstep(.3, .7, s.cover)), uPlanes[6], smoothstep(.36, .5, s.glow));
}`,
      // Mist is bare paper, so a wash is darkest along the crest and runs out below it. The texture strokes follow the couloirs.
      ink: ROCK + `
vec3 mountains_ink(Scene s, vec2 p, float cloud, vec3 pigment) {
  vec4 land = mountains_rock(p);
  float near = 1. - s.deep, close = smoothstep(.25, .80, near), bare = min(1., 9. * land.r / max(land.g, .01));
  float grit = noise(p * vec2(150., 95.)) * .6 + noise(p * vec2(330., 210.)) * .4, stroke = smoothstep(.62, .10, bare + .22 * (grit - .5));
  float wash = 1.6 * pow(near, 1.2) * (.65 + .7 * cloud) * mix(1., mix(.38, 1.5, stroke), close) * (1. - .92 * smoothstep(0., .7, s.light));
  // A figure is painted with the same ink, so the brush holds less of it low down, where figures stand.
  wash *= mix(mix(.34, 1., smoothstep(-.05, .50, p.y)), mix(.72, 1.15, smoothstep(-.1, .5, p.y)), uRich);
  // The sun is never painted. A pale wash is laid around it and the paper left bare is the light.
  float off = length(p - sunAt()) - RADIUS + .012 * (cloud - .5);
  float sky = smoothstep(-.004, .010, off) * (.10 + .42 * exp(-max(off, 0.) * 2.6)) * (.45 + 1.1 * cloud) * smoothstep(-.3, .35, p.y) * uMountains;
  return pigment * (s.cover * wash * (1. - s.glow) + (1. - s.cover) * sky * mix(.42, .62, uRich));
}`,
    },
    numbers({sound, t}) {
      const out = new Array(LAMPS * 4).fill(0), parts = team(sound), gone = t / sound.score.duration;
      // They walk all through the song. The first of them reaches the summit as it ends.
      parts.forEach((part, i) => out.splice(i * 4, 4, ...along(1 - .16 * (1 - gone) - .84 * (i + .75 * Loom.pen.rand(part + 5)) / LAMPS), Loom.pen.ease(0, .12, Loom.pen.present(sound, part, t, 1.6, .5)) * sound.weight[part], 0));
      return {uMountainsLanterns: out};
    },
    far: ({aspect, sun}) => [
      {d: sunrise(aspect, sun), role: 'farline', tier: 1, o: 2.1},
      ...RIDGES.map(([o, ...points]) => ({d: Loom.pen.through(points.map(([x, y]) => [(x + aside(aspect)) * 500, (y + .47) * -500])), role: 'farline', tier: 1, o})),
    ],
  };
})();

// ---- scenes/sea.js
// An open sea with the sun half sunk in it, seen from wet sand. The water is a real surface: a ray through each pixel
// meets the swell, and what it shows is whatever part of the sky its slope mirrors. Breakers stand in front of that.
(function () {
  const TOP = -0.05, EYE = 3, LENS = 2.2;   // Height of the sea's own horizon in the frame, of the eye over the water in metres, and the focal length.
  // The sun of a neon sign is a stack of slabs, from the water up. The gaps between them widen toward the water.
  const SUN = [0.01, 0.72], SLABS = [[-0.012, 0.030], [0.078, 0.140], [0.176, 0.262], [0.290, 0.73]];
  const f = v => Number.isInteger(v) ? v + '.' : String(v);
  const WATER = `
const float seaTop = ${f(TOP)}, seaEye = ${f(EYE)}, seaLens = ${f(LENS)};
`;

  // The upper part holds the sky: how much light a cloud holds, how much it hides, and the headland with the lighthouse.
  // The part under the sea's horizon holds a tile of foam, which is a net of torn cells.
  const STILL = WATER + `
float seaCloud(vec2 p) {
  float up = p.y - seaTop;
  // A deck of cloud seen from below, so its streets run together toward the horizon.
  vec2 deck = vec2((p.x - sunAt().x) / (up + .34), 1.6 / (up + .34));
  deck += (fbm(deck * 1.1 + 4.) - .5) * 1.1;
  float high = smoothstep(.50, .86, fbm(deck * vec2(1.5, 2.1) + 11.)) * smoothstep(.30, 1.05, up + .12 * abs(p.x - sunAt().x));
  // Long bars low over the water.
  float bars = fbm(vec2(p.x * 1.15 + 3.7, up * 15. + .7 * fbm(p * 2.3)) + 20.);
  bars = smoothstep(.52, .74, bars) * smoothstep(.02, .10, up) * smoothstep(.46, .16, up);
  return max(high * .9, bars);
}
float seaCells(vec2 p, vec2 wrap) {
  vec2 i = floor(p), at = p - i;
  float d = 9.;
  for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) {
    vec2 c = vec2(x, y), k = mod(i + c, wrap), q = c + vec2(hash(k + 3.), hash(k + 41.)) - at;
    d = min(d, dot(q, q));
  }
  return sqrt(d);
}
// Noise that repeats after so many cells, so the tile has no edge.
float seaWrap(vec2 p, float wrap) {
  vec2 i = floor(p), k = p - i; k = k * k * (3. - 2. * k);
  return mix(mix(hash(mod(i, wrap)), hash(mod(i + vec2(1, 0), wrap)), k.x), mix(hash(mod(i + vec2(0, 1), wrap)), hash(mod(i + 1., wrap)), k.x), k.y);
}
void main() {
  vec2 p = place(), uv = gl_FragCoord.xy / uRes;
  if (p.y < seaTop - .03) {
    vec2 q = uv / vec2(1., .46), bend = vec2(seaWrap(q * 7., 7.), seaWrap(q * 7. + 3.3, 7.)) + .5 * vec2(seaWrap(q * 19., 19.), seaWrap(q * 19. + 7.7, 19.)) - .75;
    // Far from the middle of every cell there is foam: as it thins, the holes grow until only the corners are left.
    float a = seaCells(q * vec2(26., 14.) + bend * 1.3, vec2(26., 14.)), b = seaCells(q * vec2(71., 37.) + bend * 2.2, vec2(71., 37.));
    o = vec4(clamp(a * .62 + b * .42, 0., 1.), b, 0., 1.);
    return;
  }
  float cloud = seaCloud(p), lit = 0.;
  vec2 to = sunAt() + vec2(0., -.1) - p, stride = normalize(to) * .016;
  for (float k = 1.; k < 7.; k++) lit += seaCloud(p + stride * k) * .5;
  float near = exp(-max(0., length(p - sunAt()) - RADIUS) * 1.5);
  o = vec4((.12 + 1.1 * exp(-lit * 1.5)) * mix(.25, 1., near), cloud, 0., 0.);
  // A headland lies far off on the left. The frame's own edge places it, so a narrow screen keeps it.
  float wide = uRes.x / uRes.y, x = (p.x + wide) / (.36 * wide), up = p.y - seaTop, px = 2. / uRes.y;
  float land = .088 * (1. - smoothstep(.0, 1.02, x + .05 * fbm(vec2(x * 7., 3.)))) + .030 * smoothstep(1.02, .93, x) + .020 * (fbm(vec2(x * 5., 1.)) - .5) * smoothstep(1., .7, x) - .012 * smoothstep(.98, 1.04, x);
  float cape = smoothstep(px, -px, up - land);
  // The lighthouse is the smallest thing in the picture and the only one with a known size.
  vec2 t = vec2((x - .93) * .36 * wide, up - .028);
  float tower = smoothstep(px, -px, max(abs(t.x) - mix(.0042, .0026, t.y / .036), abs(t.y - .018) - .018));
  tower = max(tower, smoothstep(px, -px, max(abs(t.x) - .0040, abs(t.y - .0365) - .0012)));
  tower = max(tower, smoothstep(px, -px, max(abs(t.x) - .0024 * smoothstep(.049, .043, t.y), abs(t.y - .042) - .006)));
  o.b = max(cape, tower);
  o.a = .5 * smoothstep(.02, .0, land - up) * fbm(vec2(x * 30., up * 60.));
}`;

  const GLSL = WATER + `
uniform sampler2D seaStill;
uniform vec4 uSeaRollers[2], uSeaGlints[20], uSeaTide;
float seaFine;   // Metres of water behind one pixel, along the view.
vec2 seaUv(vec2 p) { return vec2(p.x * uRes.y / uRes.x + 1., p.y + 1.) * .5; }
// One swell with sharp crests and long troughs: its height and slope. A swell shorter than a few pixels fades out.
vec3 seaSwell(vec2 at, vec2 k, float speed, float high) {
  float a = dot(k, at) + speed * uTime, e = exp(sin(a) - 1.) * 2. * high * exp(-pow(seaFine * length(k) * .5, 2.));
  return vec3(e, e * cos(a) * k);
}
vec3 seaRoll(vec2 at, float lift) {
  at += vec2(3.1 * sin(at.y * .041 + 1.), 2.6 * sin(at.x * .067) + 1.7 * sin(at.x * .151 + at.y * .03 + 2.));
  vec3 h = seaSwell(at, vec2(.030, .235), 1.02, .46) + seaSwell(at, vec2(-.19, .36), 1.36, .24) + seaSwell(at, vec2(.36, .52), 1.70, .12);
  h.x -= .77 * .5;
  return h * lift;
}
// Wind waves close by: short crests from all sides of the wind that pinch, cross and slide through each other.
vec2 seaChop(vec2 at) {
  vec2 sum = vec2(0.), k = vec2(.55, 2.3);
  float bend = 5. * noise(at * vec2(.23, .31) + uTime * .06), a = .085;
  for (float i = 0.; i < 5.; i++) {
    float size = length(k), s = dot(k, at) + sqrt(size) * 2.4 * uTime + bend * (1. + .5 * i);
    sum += k / size * cos(s + .6 * cos(s)) * a * exp(-pow(seaFine * size * .42, 2.));
    k = mat2(.62, i < 2.5 ? -1.24 : 1.20, i < 2.5 ? 1.24 : -1.20, .62) * k * 1.10;
    if (k.y < 0.) k = -k;
    a *= .93;
  }
  return sum;
}
// How bright the sky is at a point of the picture, for the water to mirror. Rough water sees the sun with a soft edge.
float seaSky(vec2 q, float soft) {
  float up = max(q.y - seaTop, 0.), disc = 1. - smoothstep(-soft, soft, length(q - sunAt()) - RADIUS);
  float air = .30 * exp(-up * 1.7) * (.45 + .55 * exp(-abs(q.x - sunAt().x) * .7));
  return mix(air, 1. - .22 * smoothstep(0., .7, up), disc);
}
// Ripples for a pixel this far away. Their cells keep pace with the pixels, twice as wide and four times as long
// for each doubling of the distance, so they are flecks close by and never turn into noise far off.
vec2 seaRipple(vec2 at, float z) {
  float l = log2(z), i = floor(l), k = l - i;
  vec2 sum = vec2(0.);
  for (float j = 0.; j < 2.; j++) {
    float s = exp2(i + j);
    vec2 q = at / vec2(s * .0085, s * s * .00075);
    // Turned a different way each, so that no fleck shows the square cell it came from.
    vec2 n = vec2(noise(mat2(.8, .6, -.6, .8) * q + vec2(uTime * .9, uTime * .5)), noise(mat2(.36, -.25, .31, .42) * q + vec2(17. - uTime * .7, uTime * .8)));
    sum += (n - .5) * (j < .5 ? 1. - k : k);
  }
  return sum;
}
// White water: round heads with dark creases between them.
float seaBoil(vec2 q) {
  float v = 0., a = .54;
  for (int i = 0; i < 4; i++) { float n = noise(q) * 2. - 1.; v += a * n * n * 1.7; q = mat2(1.5, 1.2, -1.2, 1.5) * q + vec2(5.3, uTime * .25); a *= .42; }
  return v;
}
// Foam stands against the light: pale and cool where the sun only shines through it, and burning along its rims.
vec4 seaFoam(float sun, float deep) { sun = clamp(sun, 0., 1.); return vec4(.10 + .87 * pow(sun, 1.4), 1., .04 + .14 * smoothstep(.0, .45, sun) * (1. - .6 * sun), deep); }
void seaRoller(inout vec4 o, vec2 p, vec4 r) {
  float depth = r.x, grow = r.y, side = r.w, px = 2. / uRes.y;
  float peak = side > 0. ? pow(clamp((p.x + .35) / 2.1, 0., 1.4), 1.5) * 1.1 : pow(clamp((.25 - p.x) / 2.1, 0., 1.4), 1.5) * .8, x = p.x * depth / seaLens;
  depth += 1.1 * sin(x * .13 + side) + .5 * sin(x * .31 + side * 2.);
  float high = 5.2 * grow * (.26 + .74 * peak) * (1. + .07 * sin(x * .27 + side * 7.) + .03 * sin(x * .71 + side * 3.)), base = seaTop - seaLens * (seaEye + .5 * smoothstep(.4, .7, r.z) * (.2 + .3 * sin(x * .7 + side * 2.))) / depth, top = base + seaLens * high / depth;
  o.r *= 1. - .55 * smoothstep(.0, .5, grow) * exp(-abs(base - p.y) * 50.);
  if (grow <= 0. || p.y < base - .02 || p.y > top + .16) return;
  // It turns over first where it is highest, and the fall runs along the crest from there.
  float curl = clamp((r.z + .26 * (peak - .8)) * 1.6, 0., 1.6), fallen = smoothstep(.75, 1.45, curl);
  float metre = depth / seaLens, m = (p.y - top) * metre, v = clamp(1. + m / max(high, .01), 0., 1.);
  vec2 q = vec2(x * 1.15 + 3. * side, (p.y - base) * metre * 1.35 + uTime * .22 * curl);
  float boil = seaBoil(q), relief = boil - seaBoil(q + vec2(.05, .20) * sign(sunAt().x - p.x + .001)), torn = boil * .75 + .25 * noise(q * 5.);
  // The face is drawn up into the crest: flat water below, then steep, then thin enough for the sun to shine through.
  float bend = x * .7 - v * v * .22 * high * sign(side), pull = noise(vec2(bend, v * 1.3 - uTime * .4)) * .45 + noise(vec2(bend * 3.7, v * 1.6 - uTime * .7)) * .33 + noise(vec2(bend * 11., v * 2.4 - uTime)) * .22;
  float near = exp(-abs(p.x - sunAt().x) * .6), rim = exp(m * 7.) * near;
  float light = seaSky(vec2(p.x, seaTop + .10 + 1.5 * v + .7 * (pull - .5)), .35) * mix(.62, .22, smoothstep(0., .6, v));
  float through = smoothstep(.25, 1., v) * near * smoothstep(.22, .72, pull) * smoothstep(.15, .6, grow) * mix(.40, 1., smoothstep(.0, .45, peak));
  vec4 wave = vec4(light + .5 * rim * smoothstep(.3, .6, pull), 1., .42 * through, clamp(depth / 150., 0., .8));
  // The lip pitches forward and comes down as a torn curtain, with a dark hollow under it.
  float edge = 1. - pow(smoothstep(0., 1.05, curl), 1.6) * 1.12, sheet = v - edge + (torn - .42) * .34 * smoothstep(0., .3, curl);
  float foam = smoothstep(-.03, .07, sheet) * smoothstep(.02, .10, curl);
  wave.r *= 1. - .7 * smoothstep(-.35, .0, sheet) * smoothstep(.1, .4, curl);
  vec2 fall = vec2(x + .25 * m * sign(side), m * .42 + uTime * .8);
  float drop = noise(fall * 2.1 + boil) * .42 + noise(fall * vec2(7., 5.) + boil * 2.) * .34 + noise(fall * vec2(19., 11.)) * .24, blaze = exp(min(m, 0.) * 2.6) * (.35 + .65 * near);
  float veil = .16 + .50 * smoothstep(.30, .80, drop) * (.4 + .6 * v) + .22 * smoothstep(.12, .0, sheet), lump = .22 + .75 * relief + .35 * (boil - .25) + .30 * v * v;
  vec4 white = seaFoam(mix(veil, lump, fallen) + .62 * blaze * smoothstep(.12, .6, mix(drop, boil, fallen)), wave.a);
  // The sheet is still clear water where it leaves the crest, and only turns white on its way down.
  float glass = smoothstep(.12, .75, (v - edge) / max(1. - edge, .05)) * (1. - fallen);
  wave = mix(wave, mix(white, vec4(.10 + .30 * smoothstep(.4, .7, pull) + .6 * rim, 1., .10 + .34 * smoothstep(.25, .75, pull) * near, wave.a), glass * .85), foam);
  // The fall throws water up from its foot.
  float foot = smoothstep(.10, -.10, (p.y - base) * metre - (1.1 + 1.4 * torn) * high * .32 * smoothstep(.75, 1.15, curl)) * smoothstep(.75, 1., curl);
  wave = mix(wave, seaFoam(.42 + .8 * relief + .4 * (boil - .3), wave.a), foot * (1. - fallen));
  float crown = (torn - .26) * (.5 + .35 * fallen) * smoothstep(.1, .6, curl) * (.35 + .65 * grow);
  float inside = smoothstep(px * metre, -px * metre * (1. + 6. * curl), m - max(crown, 0.)) * smoothstep(0., mix(.16, .03, fallen), v - (torn - .2) * .05 * fallen);
  o = mix(o, wave, inside * smoothstep(0., .12, grow));
  // Spray torn off the crest hangs in the light.
  float air = max(m, 0.), mist = smoothstep(.15, .9, curl) * smoothstep(.15, .7, grow) * exp(-air * 1.1) * smoothstep(.34, .95, fbm(vec2(x * .7 - uTime * .35, p.y * metre * .7 - uTime * .22)) + .40 * exp(-air * 2.2));
  o = mix(o, vec4(.92, max(o.g, .7), .05 * near, .5), mist * .7 * (1. - inside) * smoothstep(-.4, -.1, m));
}
void main() {
  // The tide brings the scene in: the water rises out of the shore, and the sky comes up behind it without being stretched.
  vec2 p = place(), high = vec2(p.x, seaTop + p.y - mix(HORIZON, seaTop, uSea));
  p.y = HORIZON + (p.y - HORIZON) / max(uSea, .02);
  float px = 2. / uRes.y, down = seaTop - p.y, wide = uRes.x / uRes.y;
  o = vec4(0.);
  if (down < 0.) {
    vec4 s = texture(seaStill, seaUv(high + vec2(.03 * sin(uTime * .011), 0.))), land = texture(seaStill, seaUv(high));
    s.g *= 1. - smoothstep(.8, 1., high.y) * smoothstep(0., .1, 1. - uSea);
    down = -(high.y - seaTop);
    float haze = exp(down * 16.) * (.30 + .45 * uAir);
    o = vec4(s.r, s.g * .85, 0., .62);
    o = mix(o, vec4(.35, max(o.g, haze), 0., 1.), haze * (1. - o.g));
    o = mix(o, vec4(land.a * .3, 1., 0., .52 + .35 * exp(down * 30.)), land.b);
  } else {
    float flat_ = seaEye * seaLens / max(down, px * .25);
    seaFine = flat_ * flat_ / (seaEye * seaLens) * px;
    // Each part of the song has its own lane of water, and what it plays rolls in from the horizon.
    float lane = texture(uEnergy, vec2(.5 + .42 * p.x / wide, clamp((flat_ - 15.) / 90., .01, .99))).g;
    float lift = (.55 + .5 * lane + .5 * uSeaTide.x) * smoothstep(14., 30., flat_), z = flat_;
    vec3 h = vec3(0.);
    if (flat_ < 700.) {
      // The first water the ray meets lies between the highest crest and the lowest trough, so a few steps find it.
      float a = (seaEye - .75 * lift) * seaLens / down, step_ = (1.25 * lift * seaLens / down) / 9., gap = 0., was = 1.;
      z = a;
      for (int k = 0; k < 10; k++) {
        h = seaRoll(vec2(p.x * z / seaLens, z), lift);
        gap = seaEye - down * z / seaLens - h.x;
        if (gap < 0.) break;
        was = gap; z += step_;
      }
      if (gap < 0.) { z -= step_ * gap / (gap - was); h = seaRoll(vec2(p.x * z / seaLens, z), lift); }
    }
    vec2 at = vec2(p.x * z / seaLens, z), fleck = seaRipple(at, z);
    float far = smoothstep(20., 300., z);
    vec2 slope = h.yz + fleck * mix(vec2(.10, .16), vec2(.05, .07), far) + (z < 160. ? seaChop(at) : vec2(0.));
    vec3 eye = normalize(vec3(p.x, -down, seaLens)), up = normalize(vec3(-slope.x, 1., -slope.y)), to = reflect(eye, up);
    vec2 seen = vec2(to.x, abs(to.y)) / max(to.z, .05) * seaLens + vec2(0., seaTop);
    float glance = pow(1. - max(0., -dot(eye, up)), 5.5), sky = seaSky(seen, mix(.26, .30, far));
    float light = sky * mix(.14, 1., glance) * (1. + .25 * uVoice);
    // Thin crests let the sun through.
    float crest = smoothstep(.15, .75, h.x) * exp(-abs(p.x - sunAt().x) * .8);
    o = vec4(light, 1., .16 * crest * (1. - far), 1. - exp(-max(0., z - 14.) / 130.));
    // Foam the last breakers left behind, torn into a net and thinning as it ages.
    if (z < 38.) {
      vec2 tile = vec2(at.x / (13.5 * wide), at.y / 36. + uTime * .006);
      float net = texture(seaStill, vec2(fract(tile.x), fract(tile.y) * .455 + .0005)).r;
      float patch_ = noise(at * vec2(.13, .11) + uTime * .03) * .65 + noise(at * vec2(.5, .3) - uTime * .02) * .35, left = smoothstep(40., 15., z);
      float need = 1.12 - .42 * left - .75 * (patch_ - .40), foam = smoothstep(need, need + .22, net) * smoothstep(38., 24., z);
      o = mix(o, seaFoam(.30 + .5 * sky, o.a), foam * .85);
    }
  }
  seaRoller(o, p, uSeaRollers[0]);
  seaRoller(o, p, uSeaRollers[1]);
  // The last of each wave runs up the sand in overlapping tongues, and draws back thin.
  float shore = p.y - HORIZON;
  if (shore < .12) {
    float run = uSeaTide.y, bend = p.x * 1.9 + 1.8 * noise(vec2(p.x * .9, uSeaTide.z)) + uSeaTide.z;
    float reach = .060 - (.024 + .024 * pow(abs(sin(bend)), .55)) * run - .008 * pow(abs(sin(p.x * 3.1 + 2. * sin(p.x * 1.3))), .6) + .0025 * noise(vec2(p.x * 46., 2.));
    float in_ = shore - reach, soft = px * 1.5;
    float sand = seaSky(vec2(p.x, seaTop + .34 + shore), .45) * (.46 + .34 * noise(vec2(p.x * 1.6, shore * 110.)) * noise(vec2(p.x * 5. + 9., shore * 260.)) + .10 * noise(vec2(p.x * 2.3, 6.)));
    float net = texture(seaStill, vec2(fract(p.x * .23), fract((shore - reach) * 1.7) * .455 + .0005)).r;
    float lace = exp(-max(in_, 0.) * 46.) * .55 + smoothstep(.34, .60, net) * exp(-max(in_, 0.) * 26.) * .8;
    o = mix(o, seaFoam(.35 + .55 * sand, 0.), clamp(lace, 0., 1.) * smoothstep(.0, soft, in_) * (1. - .45 * uSeaTide.w));
    // A thin shadow lies in front of the tongue, because even the edge of a wave has a thickness.
    vec4 wet = vec4(sand * (1. - .5 * exp(min(in_, 0.) * 220.)), 1., 0., .10);
    o = mix(wet, o, smoothstep(-soft, soft, in_));
  }
  // The light of the lighthouse goes round once in four bars: a beam in the haze, and a flash when it finds us.
  vec2 lamp = high - vec2(.335 * wide - wide, seaTop + .070);
  float round_ = uBars * 1.5708, aside = sin(round_), along = lamp.x * sign(aside), beam = along > 0. ? exp(-pow(abs(lamp.y) / (.0015 + .055 * along), 2.)) * exp(-along * 5. / max(abs(aside), .05)) * abs(aside) * .30 : 0.;
  beam += (pow(max(cos(round_), 0.), 14.) * .9 + .25) * exp(-dot(lamp, lamp) * 60000.) + pow(max(cos(round_), 0.), 14.) * .35 * exp(-length(lamp) * 55.);
  o.b = max(o.b, beam * step(seaTop, high.y) * (1. - step(o.a, .5) * o.g));
  // Every struck note is one glint, lying flat on the water.
  for (int i = 0; i < 20; i++) {
    vec4 g = uSeaGlints[i];
    vec2 d = (p - vec2(g.x * wide, g.y)) / g.w;
    if (g.z <= 0. || abs(d.y) > 1. || abs(d.x) > 5.) continue;
    float body = max(0., 1. - length(vec2(d.x * .22, d.y * 1.7 + .05 * sin(d.x * 2.3 + float(i)))));
    o.b = max(o.b, min(1., g.z * body * body * 1.9));
  }
}`;

  // What the song does to the water, worked out once a frame.
  const lows = new WeakMap(), mod = (a, b) => ((a % b) + b) % b, step = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  // The parts that play in the bass, by the notes they have.
  function low({score, notes}) {
    if (!lows.has(score)) lows.set(score, notes.flatMap((list, i) => list.length && list.reduce((sum, n) => sum + n[2], 0) / list.length < 50 ? [i] : []));
    return lows.get(score);
  }
  // Two breakers, half a cycle apart, each eight bars on its way: how far out, how high, how far turned over, and which side is higher.
  const rollers = flow => [0, 1].map(i => {
    const b = flow / 2 + i / 2, k = mod(b, 1), out = 15.6 + 80 * (1 - k) ** 1.5;
    return [out, step(0.02, 0.6, k) * (1 - 0.60 * step(0.64, 0.82, k) - 0.20 * step(0.8, 0.94, k)) * (1 - step(0.93, 1, k)), step(0.5, 0.86, k), (mod(Math.floor(b) + i, 2) ? -1 : 1) * (1 + 0.37 * mod(Math.floor(b), 5))];
  }).sort((a, b) => b[0] - a[0]);
  function numbers({sound, t, flow}) {
    const bass = low(sound), glints = [], {notes} = sound.score;
    // A sea has weight: it answers the last few seconds, never one beat.
    let heave = 0;
    for (let k = 0; k < 12; k++) heave += Math.max(0, ...bass.map(part => sound.level(part, t - k * 0.4))) / 12;
    const tide = mod(flow, 1), run = step(0, 0.24, tide) * (1 - step(0.34, 1, tide));
    for (let i = sound.after(notes, t) - 1; i >= 0 && glints.length < 80; i--) {
      const age = t - notes[i][0], a = mod(i * 0.7548776662, 1), b = mod(i * 0.5698402910, 1);
      if (age > 2.4) break;
      const depth = 21 + 150 * b ** 2.2;
      glints.push(a * 2 - 1, TOP - LENS * EYE / depth, Math.min(1, age * 14) * Math.exp(-age * 2.1) * (0.35 + 0.65 * notes[i][3] / 127), 0.021 * (21 / depth) ** 0.6 * (0.6 + 0.6 * notes[i][3] / 127));
    }
    return {uSeaRollers: rollers(flow).flat(), uSeaTide: [heave, run, 3.7 * mod(Math.floor(flow), 97), 1 - run], uSeaGlints: [...glints, ...Array(80 - glints.length).fill(0)]};
  }

  const PAINT = {
    // Water has no colour of its own: dark where it mirrors the top of the sky, then through its hues to the sun's.
    cut: `
vec3 sea_cut(vec3 back, Scene s, vec2 p) {
  float x = clamp(s.light, 0., 1.);
  vec3 deep_ = mix(uPal[0] * .8 + uPal[1] * .1, uPal[0] * .5 + uSky[2] * .28, uRich), body = mix(uPal[1], uSky[1] * .50 + uSky[2] * .2, uRich), warm = mix(uPal[2] * .55, uSky[0] * .95, uRich), sun = mix(mix(mix(uPal[2], uPal[5], .5), uPal[3], .55), mix(uSun[1], uSun[0], .6) * 1.1, uRich);
  // By day even the hollows are full of light, and take their colour from the shadow tone instead of the top of the sky.
  float noon = uRich * smoothstep(.03, .16, dot(uPal[0], vec3(.33)));
  deep_ = mix(deep_, uPal[0] * .88, noon); body = mix(body, mix(uPal[0], uSky[1], .30), noon);
  vec3 col = mix(mix(deep_, body, smoothstep(.0, .30, x)), mix(warm, sun, smoothstep(.55, .95, x)), smoothstep(.27, .72, x));
  vec3 air = mix(uPal[1] * .9 + uPal[4] * .12, mix(uSky[0], uSky[1], .35) * .8, uRich);
  col = mix(col, air, s.deep * s.deep * .55);
  return mix(back, col, s.cover) + mix(mix(mix(uPal[4], uSky[1] * 1.7, .34 * uRich), uPal[3], .28), mix(uPal[3], uSun[0], uRich * .5), smoothstep(.35, .7, s.glow)) * s.glow * 1.3;
}`,
    // Black water under a sun of glass: it shows only what shines on it, each lit slope in the colour of the tubes above.
    lit: `
const vec2 sea_slabs[${SLABS.length}] = vec2[${SLABS.length}](${SLABS.map(e => `vec2(${e.map(f)})`)});
vec3 sea_lit(vec3 col, Scene s, vec2 p, vec3 glow) {
  float top = mix(HORIZON, ${f(TOP)}, uSea), rise = HORIZON + (p.y - HORIZON) / max(uSea, .02), at = .5 + .28 * p.x + .10 * p.y, x = s.light * s.light;
  vec3 gas = mix(uPal[2], hue(at), uRich), cold = mix(uPal[4], hue(at + .42), uRich);
  if (s.deep > .5 && p.y > top) {
    // Each slab of the sun glows a little inside its tube, and the air glows along the rim. It rises as its tubes do.
    vec2 d = vec2(p.x, rise) - sunAt();
    float rim = abs(length(d) - RADIUS), low = 1. - (rise - ${f(TOP)}) / .75, in_ = 1. - smoothstep(-.004, .004, length(d) - RADIUS), slab = 0., level = d.y * ${f(SUN[1])} / RADIUS + ${f(SUN[0])};
    for (int i = 0; i < ${SLABS.length}; i++) { vec2 e = sea_slabs[i]; slab = max(slab, smoothstep(-.012, .012, level - e.x) * smoothstep(-.012, .012, e.y - level)); }
    col += gas * uSea * (in_ * slab * (.030 + .085 * clamp(low, 0., 1.)) + .17 * exp(-rim * 34.) * mix(1., slab, .7) + .050 * exp(-rim * 6.) * (1. + .5 * uVoice));
    return plain_lit(col, s, p, glow);
  }
  return mix(col, uPal[0] * .08 + gas * (.008 + .46 * x * (1. - .55 * s.deep)) + cold * .60 * min(s.glow, .34) * (.4 + s.light) + glow * (.05 + .5 * s.light), s.cover) + mix(gas, vec3(1.), .5) * smoothstep(.36, .9, s.glow) * .9;
}`,
    // A poster is cut from paper. It takes the breakers and the tide from the song like the others, and draws them afresh in a few large
    // shapes: lenses of dark water that crowd toward the horizon, one swoop of a wave, a road of lozenges. Four tones and no texture.
    poster: `
uniform vec4 uSeaRollers[2], uSeaGlints[20], uSeaTide;
// A lens lying flat: 1 inside, pointed at both ends, \`bow\` lifting its middle.
float sea_lens(vec2 d, vec2 size, float bow, float px) {
  float k = 1. - d.x * d.x / (size.x * size.x);
  return k <= 0. ? 0. : smoothstep(px, -px, abs(d.y - bow * k) - size.y * k);
}
// A long cloud with a flat foot and two or three round heads.
float sea_cloud(vec2 d, float long_, float high, float px) {
  float x = d.x / long_, k = 1. - x * x;
  if (k <= 0. || d.y < -px) return 0.;
  float a = 1. - (x + .38) * (x + .38) / .27, b = 1. - (x - .14) * (x - .14) / .58, heads = pow(.0008 * k * k + .30 * pow(max(a, 0.), 2.) + pow(max(b, 0.), 2.), .25);
  return smoothstep(px, -px, d.y - high * heads * smoothstep(0., .30, k)) * smoothstep(-px, px, d.y);
}
vec3 sea_poster(vec3 back, Scene s, vec2 p) {
  float top = mix(HORIZON, ${f(TOP)}, uSea), wide = uRes.x / uRes.y, px = 1.2 / uRes.y, sun = sunAt().x, away = 1. - uSea;
  vec3 dark = uPlanes[7], mid = mix(uPlanes[7], uPlanes[4], .50), warm = uPlanes[2], light = uPlanes[6], col = back;
  if (p.y > top) {
    // The clouds slide in from the sides, and swap colours with the sun where they cross it.
    vec2 c = vec2(p.x + .02 * sin(uTime * .05), p.y);
    float fit = min(1., .30 + .42 * wide), cloud = sea_cloud(c - vec2(-.60 * wide - away, .40), .46 * fit, .125 * fit, px);
    cloud = max(cloud, sea_cloud(c - vec2(.86 * wide + away, .62), .40 * fit, .105 * fit, px));
    cloud = max(cloud, sea_lens(c - vec2(-.36 * wide - away, .315), vec2(.52 * fit, .0085), 0., px));
    cloud = max(cloud, sea_lens(c - vec2(sun - .46 - away, .165), vec2(.62 * fit, .0120), 0., px));
    cloud = max(cloud, sea_lens(c - vec2(sun + .52 + away, .105), vec2(.44 * fit, .0090), 0., px));
    float disc = 1. - smoothstep(-px, px, length(p - sunAt()) - RADIUS - .028 * uVoice);
    col = mix(back, mix(mix(back, light, .46), uPlanes[1], disc), cloud);
    if (s.deep > .5) col = mix(mix(col, mix(dark, back, .26), smoothstep(.90, .97, s.cover / max(uSea, .01))), light, smoothstep(.28, .34, s.glow));
  }
  p.y = HORIZON + (p.y - HORIZON) / max(uSea, .02);
  px /= max(uSea, .2);
  float down = ${f(TOP)} - p.y;
  if (down > 0.) {
    col = mid;
    // Rows of water. Each row keeps its lenses while it comes closer, so they grow and part as real waves do.
    float roll = uBars * .125, row = 7. * sqrt(down / .42) - roll;
    for (float j = -1.; j < 2.; j++) {
      float n = floor(row) + j, y = pow(max(n + .5 + roll, 0.) / 7., 2.) * .42, size = .16 + 2.6 * y, gap = .12 * sqrt(max(y, 1e-4) / .42);
      if (y < .004) continue;
      float cell = size * 1.9, a = p.x / cell + 7.3 * hash(vec2(n, 3.)), m = floor(a), h = hash(vec2(n, m)), g = hash(vec2(m, n + 40.));
      vec2 d = vec2((a - m - .5) * cell, y - down + gap * .30 * (g - .5));
      col = mix(col, dark, sea_lens(d, vec2(cell * mix(.26, .49, g), gap * mix(.13, .36, h)), gap * .10, px) * smoothstep(.0, .02, y));
      // The road: narrow at the horizon and wide at the shore, where the look's own strokes take it over.
      float sway = sin(uBars * 1.5708 + n * 2.1), half_ = (.13 + .46 * sqrt(y / .42)) * (.80 + .16 * sway + .08 * uVoice) * mix(.72, 1., mod(n, 2.));
      vec2 e = vec2(p.x - sun - half_ * .22 * (hash(vec2(n, 9.)) - .5), y + gap * .47 - down);
      float lozenge = sea_lens(e, vec2(half_, gap * .22), 0., px);
      col = mix(col, light, lozenge);
      float beside = half_ * 1.16 + .10 + size * .10;
      col = mix(col, warm, sea_lens(vec2(abs(e.x) - beside, e.y), vec2(.04 + size * .13, gap * .10), 0., px));
    }
    for (int i = 0; i < 20; i++) { vec4 g = uSeaGlints[i]; if (g.z > 0.) col = mix(col, light, sea_lens(p - vec2(g.x * wide, g.y), g.w * vec2(2.4, .30) * smoothstep(.02, .45, g.z), 0., px)); }
  }
  for (int i = 0; i < 2; i++) {
    vec4 r = uSeaRollers[i];
    float side = sign(r.w), from = side > 0. ? p.x + .62 : .62 - p.x, reach = .62 + .92 * wide, x = max(from / reach, 0.);
    if (r.y < .01 || from <= 0.) continue;
    // One curve carries the wave: flat where it begins, and steeper all the way to its shoulder at the edge of the frame.
    float foot = ${f(TOP)} - ${f(LENS * EYE)} / r.x, high = ${f(LENS * 5.6)} * r.y / r.x * pow(x, 1.7) * (1. - .20 * smoothstep(.70, 1.15, x)), belly = .020 * sin(3.1416 * x) * min(1., r.y * 1.4);
    float v = p.y - foot + belly, body = smoothstep(-px, px, v) * smoothstep(px, -px, v - high - belly);
    vec3 wave = dark;
    float whole = high + belly;
    // Light through the shoulder, as one long blade that follows the curve.
    float blade = smoothstep(.30, .62, x) * whole * .13;
    wave = mix(wave, mid, smoothstep(-px, px, blade - abs(v - whole * .40)) * step(.001, blade));
    // Foam is one flat band along the crest with a scalloped hem. It deepens as the wave turns over, until it is all there is.
    float curl = clamp((r.z + .20 * (x - .7)) * 1.5, 0., 1.), s_ = from * r.x * .11 + r.w, scallop = sqrt(abs(sin(s_ * 3.1416))), band = mix(.05 * whole, whole * 1.02, smoothstep(.05, .95, curl)) - (1. - scallop) * whole * .16 * smoothstep(.05, .4, curl) + .0035 * smoothstep(0., .2, x);
    wave = mix(wave, light, smoothstep(-px, px, v - whole + band));
    wave = mix(wave, warm, smoothstep(-px, px, v - whole + band) * smoothstep(px, -px, v - whole + band * mix(.62, .50, scallop)) * smoothstep(.25, .6, curl));
    col = mix(col, wave, body);
  }
  // The wave runs out over the sand in one long tongue with a hem of foam.
  float run = uSeaTide.y, hem = HORIZON + .046 - .026 * run + .012 * sin(p.x * 2.1 + 1.3) * (.5 + run) + .004 * sin(p.x * 5.3 + .6), in_ = p.y - hem, thick = .0055 + .0045 * sin(p.x * 3.7 + 2.) + .004 * run;
  if (p.y < top + .02) { col = mix(col, light, smoothstep(px, -px, in_ - thick)); col = mix(col, dark, smoothstep(px, -px, in_)); }
  return col;
}`,
    // Foam, light and the sun itself are paper. The brush goes where the water is dark, and loads up in the hollows.
    ink: `
vec3 sea_ink(Scene s, vec2 p, float cloud, vec3 pigment) {
  float far = length(p - sunAt()) - RADIUS + .05 * (cloud - .5);
  // The figure is washed in the hue that belongs to its place. The sea takes the one across the ring, so the two never merge.
  vec3 other = hue(.92 + .22 * p.x + .14 * p.y + .80 * (cloud - .5));
  pigment = mix(pigment, -log(clamp(mix(other, vec3(dot(other, vec3(.33))), .10) + .035, .05, .98)) * .60, uRich);
  if (s.deep > .5 && p.y > mix(HORIZON, ${f(TOP)}, uSea)) {
    // A wide wash of sky goes round the sun, darkest where the water gathered along its edge.
    float wash = smoothstep(-.004, .012, far) * (exp(-max(far, 0.) * 1.5) * smoothstep(.20, .75, cloud + .10) + .28 * exp(-max(far, 0.) * 55.)) * (1. - .75 * s.cover * s.light);
    return pigment * wash * uSea * mix(.32, 1.10, uRich) + plain_ink(s, p, cloud, pigment) * mix(.8, 1.5, uRich) * mix(1., .35, smoothstep(.02, -.02, far) * uRich);
  }
  float dark = 1. - smoothstep(.02, mix(.50, .58, uRich), s.light), bare = smoothstep(.05, .17, s.glow);
  // A little of every other colour in the deepest pools keeps strong watercolour from turning to poster paint.
  vec3 pool = mix(pigment, pigment + .16 * dot(pigment, vec3(.33)) + .05, uRich * dark);
  return pool * s.cover * mix(.10 + 1.15 * dark * dark, .20 + 3.1 * dark * dark, uRich) * (1. - .94 * bare) * mix(1., mix(.30, .45, uRich), s.deep) * (.55 + .9 * cloud);
}`,
    // Rows of grain, and the sun's own plate where its road lies on the water.
    print: `
vec3 sea_print(vec3 col, Scene s, vec2 p, vec3 paper, vec3 plate) {
  if (s.deep > .5 && p.y > mix(HORIZON, ${f(TOP)}, uSea)) return plain_print(col, s, p, paper, plate);
  float dark = 1. - smoothstep(.03, .46, s.light), bare = smoothstep(.05, .18, s.glow);
  vec3 ground = mix(col, mix(paper, mix(uPal[2], uSun[1], uRich), .80 * grains(.95 * smoothstep(.42, .85, s.light) * (1. - bare))), s.cover);
  return ground * mix(vec3(1.), plate, s.cover * grains((.10 + .92 * dark) * (1. - .85 * bare) * mix(1., .45, s.deep))) + (paper - ground) * smoothstep(.4, .7, s.glow);
}`,
  };

  // The same crest that the shader draws, for the tubes of a neon sign.
  function crest([depth, grow, , side], x) {
    const peak = side > 0 ? 1.1 * Math.max(0, Math.min(1.4, (x + 0.35) / 2.1)) ** 1.5 : 0.8 * Math.max(0, Math.min(1.4, (0.25 - x) / 2.1)) ** 1.5, X = x * depth / LENS, far = depth + 1.1 * Math.sin(X * 0.13 + side) + 0.5 * Math.sin(X * 0.31 + side * 2);
    return TOP - LENS * (EYE - 5.2 * grow * (0.26 + 0.74 * peak) * (1 + 0.07 * Math.sin(X * 0.27 + side * 7) + 0.03 * Math.sin(X * 0.71 + side * 3))) / far;
  }
  // Glass follows every crest, in pieces as long as a bender could handle, and stops where a nearer wave hides it.
  function far({t, flow, aspect, sun: [sun, above, radius]}) {
    const waves = rollers(flow), out = [], {through, rand} = Loom.pen, middle = above - 0.47, size = radius / SUN[1], edge = aspect + 0.1;
    const tube = (points, nearer, o, thick = [0]) => {
      let run = [];
      const end = () => { if (run.length > 1) for (const low of thick) out.push({d: through(run.map(([x, y]) => [x, y + low])), role: 'farline', tier: 1, o}); run = []; };
      for (const [x, y] of points) if (nearer.every(w => y > crest(w, x) + 0.006)) run.push([x * 500, (-0.47 - y) * 500]); else end();
      end();
    };
    const along = (y, from, to) => Array.from({length: Math.max(3, Math.ceil((to - from) / 0.05) + 1)}, (_, i, all) => { const x = from + (to - from) * i / Math.max(2, Math.ceil((to - from) / 0.05)); return [x, y(x)]; });
    // The sun: every slab is one tube, bent round the rim and back along its two flat sides.
    for (const slab of SLABS) {
      const [low, high] = slab.map(y => middle + (y - SUN[0]) * size);
      const half = y => Math.sqrt(Math.max(0, radius ** 2 - (y - middle) ** 2)), top = Math.min(high, middle + radius), a = Math.asin((low - middle) / radius), b = Math.asin((top - middle) / radius);
      const rim = side => Array.from({length: 25}, (_, i) => { const k = a + (b - a) * i / 24; return [sun + side * radius * Math.cos(k), middle + radius * Math.sin(k)]; });
      for (const side of [-1, 1]) tube(rim(side), waves, 2.1, [0, 0.9]);
      tube(along(() => low, sun - half(low), sun + half(low)), waves, 1.5);
      if (top < middle + radius) tube(along(() => top, sun - half(top), sun + half(top)), waves, 1.5);
    }
    waves.forEach((w, i) => { for (let k = 0, x = -edge; x < edge; k++) { const long = 0.55 + 0.75 * rand(k + 7 * Math.abs(w[3])); tube(along(x => crest(w, x), x, x + long), waves.slice(i + 1), Math.min(1, w[1] * 2) * 2.2, [0, 1.1, -1.1]); x += long + 0.05; } });
    // The swell behind them: its crests are where the longest wave of the shader stands highest.
    const first = Math.ceil((1.02 * t + 0.235 * 24) / 6.2832);
    for (let n = first; n < first + 9; n++) {
      const z = x => { let z = 60; for (let i = 0; i < 6; i++) { const X = x * z / LENS; z = (n * 6.2832 + 1.5708 - 1.02 * t - 0.03 * (X + 3.1 * Math.sin(z * 0.041 + 1))) / 0.235 - 2.6 * Math.sin(X * 0.067) - 1.7 * Math.sin(X * 0.151 + z * 0.03 + 2); } return z; }, mid = z(0), o = 1.5 * step(21, 32, mid) * (1 - 0.6 * step(60, 240, mid));
      for (let k = 0, x = -edge + 0.6 * rand(n * 3.1); x < edge && o > 0.05; k++) { const long = 0.30 + 0.65 * rand(n * 1.7 + k * 5); tube(along(x => TOP - LENS * (EYE - 0.35) / Math.max(20, z(x)), x, x + long), waves.filter(w => w[0] < mid), o); x += long + 0.12 + 0.5 * rand(n * 2.3 + k); }
    }
    // Where the road of light breaks up it is short bright pieces, wider apart toward the shore. Each one comes and goes with the bars.
    for (let i = 0; i < 40; i++) {
      const k = (i + 0.5) / 40, down = 0.016 + 0.35 * k ** 1.1, wide = 0.16 + 0.40 * Math.sqrt(down / 0.42), x = sun + wide * (2 * rand(i * 3.7 + 1) - 1), long = (0.018 + 0.16 * down) * (0.6 + 0.8 * rand(i * 1.9)), beat = 0.5 + 0.5 * Math.sin(flow * 6.2832 * (1 + i % 3) + 6.28 * rand(i * 5.3));
      tube([[x - long, TOP - down], [x, TOP - down], [x + long, TOP - down]], waves.filter(w => w[0] < LENS * EYE / down), 2.3 * step(0.1, 0.7, beat), [0, 0.8, 1.6]);
    }
    return out;
  }

  Loom.scenes.sea = {
    about: 'An open sea under a sun half sunk in it. Breakers roll in with the bars, low notes lift the swell, and every note is a glint on the water.',
    shore: TOP + 0.47, still: STILL, glsl: GLSL, paint: PAINT, numbers, far,
  };
})();

// ---- scenes/stars.js
// A clear night far from any town. The Milky Way climbs from the hills, a huge crescent stands low behind the figure,
// and the lead voice writes constellations.
(function () {
  const NOTES = 12;   // Stars in the constellation.

  // The moon: its size, a point seen from its middle in moon radii, and whether that point is on it. The looks ask too.
  const PLACE = `
float stars_size() { return min(.60, .95 * uRes.x / uRes.y) * RADIUS / .72; }
vec2 stars_moon(vec2 p) { return (p - sunAt() - vec2(0., .12)) / stars_size(); }
float stars_disc(vec2 p) { float px = 1.5 / uRes.y / stars_size(); return 1. - smoothstep(-px, px, length(stars_moon(p)) - 1.); }
`;

  // Red is the Milky Way, green the stars too faint to twinkle, blue the moon, alpha the colour: .6 cool, .8 plain, 1 warm.
  const STILL = PLACE + `
float stars_fine(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 9; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 4.7; a *= .54; } return v / 1.08; }
vec3 stars_hash(vec3 c) { return vec3(hash(c.xy + c.z * 17.3), hash(c.yz + c.x * 31.7 + 5.), hash(c.zx + c.y * 23.1 + 9.)); }

// Creases instead of clouds: dust hangs in threads.
float stars_thread(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 7; i++) { v += a * (1. - abs(2. * noise(p) - 1.)); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 9.1; a *= .56; } return v / 1.12; }

// Sheets of stars one behind the other, each with its own dust in front, so the lanes have depth.
// Returns light, how warm it is, and how thick the stars stand.
vec3 stars_river(vec2 p) {
  vec2 d = p - vec2(-.58 * uRes.x / uRes.y, .06);
  float a = dot(d, vec2(.69, .72)), b = dot(d, vec2(-.72, .69)) + .08 * a * a;
  vec2 q = vec2(a, b), sway = vec2(fbm(q * 1.6 + 3.), fbm(q * 1.6 + 31.)) - .5, bend = vec2(stars_fine(q * 3.4), stars_fine(q * 3.4 + 19.)) - .5;
  b += .16 * sway.x;
  float bulge = exp(-a * a / .42), wide = mix(.17, .245, bulge), body = exp(-b * b / (wide * wide)), halo = exp(-abs(b) / .26);
  body *= .55 + .9 * fbm(q * vec2(2.4, 1.2) + 60.);
  float light = 0., through = 1.;
  for (float k = 0.; k < 5.; k++) {
    vec2 at = q * (1. + .17 * k) + sway * .20 + bend * (.20 + .05 * k) + k * 7.9;
    float cloud = stars_fine(at * 8. + 40.), dust = .45 * stars_fine(at * vec2(4.2, 7.5)) + .55 * stars_thread(at * vec2(2.6, 6.2) + 11.);
    // Dust keeps to the middle of the band, where it splits, thins out and closes again.
    float lane = exp(-pow((b - .03 - .30 * sway.y) / (wide * mix(.30, .62, noise(vec2(a * 2.3 + k, 5.)))), 2.));
    through *= exp(-smoothstep(.62 - .15 * lane, .76 - .11 * lane, dust) * (.14 + 1.5 * lane));
    light += through * (body * (.12 + 2.3 * pow(smoothstep(.24, .84, cloud), 1.7)) * (.66 + .95 * bulge) + halo * .09) / 5.;
  }
  float warm = mix(-.95, .66, smoothstep(-.1, .85, bulge * (.45 + .55 * body) + .6 * sway.y));
  // Knots of glowing gas, strung along the dust. Few are large.
  for (float i = 0.; i < 14.; i++) {
    vec2 c = vec2(-.16 + .13 * i + .10 * hash(vec2(i, 3.)), .13 * (hash(vec2(i, 8.)) - .4)), g = vec2(a, b) + bend * .10 - c;
    float r = .005 + .022 * pow(hash(vec2(i, 5.)), 3.), knot = exp(-dot(g, g) / (r * r)) * .7 + .3 * exp(-length(g) / r / 1.6);
    knot *= .35 + 1.3 * smoothstep(.3, .75, stars_fine(g / r * .5 + i * 9.));
    knot *= .30;
    light += knot;
    warm = mix(warm, 1., knot / (light + .03));
  }
  return vec3(light, warm, (body * 1.1 + halo * .2) * mix(.06, 1., through));
}

// One star in each cell, most of them hardly there. Every step fainter there are about three times as many.
float stars_dots(vec2 p, float cell, float seed, float fill, float px) {
  vec2 at = p / cell, id = floor(at);
  float sum = 0.;
  for (float y = -1.; y < 2.; y++) for (float x = -1.; x < 2.; x++) {
    vec2 c = id + vec2(x, y) + seed * 57.;
    if (hash(c + 3.) > fill) continue;
    vec2 d = (id + vec2(x, y) + vec2(hash(c), hash(c + 71.)) - at) * cell / px;
    float bright = min(1., .036 * pow(hash(c + 29.) + .01, -.84));
    sum += bright * exp(-dot(d, d) / (.55 + 1.3 * bright));
  }
  return sum;
}

// The slope a crater gives the ground at this point of the globe. Bowls of every size, flat-floored when large.
vec3 stars_craters(vec3 n, float cell, float seed, float fill) {
  vec3 at = n / cell, id = floor(at), slope = vec3(0.);
  for (float z = -1.; z < 2.; z++) for (float y = -1.; y < 2.; y++) for (float x = -1.; x < 2.; x++) {
    vec3 c = id + vec3(x, y, z), h = stars_hash(c + seed * 13.), g = (c + h) * cell;
    float far = length(g), pick = hash(vec2(h.x * 91. + seed, h.y * 57.));
    if (abs(far - 1.) > cell * .5 || pick > fill) continue;
    float r = cell * mix(.10, .66, pow(h.z, 3.5));
    vec3 away = n - g / far;
    float d = length(away) / r;
    if (d > 2.4) continue;
    float wall = pow(d, cell > .1 ? 6. : 2.4) * (1. - smoothstep(.84, 1.08, d)), skirt = smoothstep(.92, 1.16, d) * exp(-(d - 1.) * 3.) * .34;
    slope += away / max(length(away), 1e-4) * (wall - skirt) * mix(.15, 1., h.y * h.y);
  }
  return slope;
}
float stars_patch(vec2 m, vec2 at, vec2 size, float rough) { return 1. - smoothstep(.84, 1.08, length((m - at) / size) + rough); }
// A fresh crater throws bright dust for hundreds of kilometres.
float stars_rays(vec2 m, vec2 at, float size, float seed) {
  vec2 d = m - at;
  float r = length(d) / size, a = atan(d.y, d.x), beam = pow(noise(vec2(a * 5.1 + seed, seed)), 2.) * 1.2 + pow(noise(vec2(a * 13. + seed, 4.)), 4.) * 1.5;
  return exp(-r * r * 60.) * .8 + beam * exp(-r * mix(1.6, 6., noise(vec2(a * 7. + seed, 9.)))) * smoothstep(.02, .12, r) * (.6 + .6 * noise(d * 40.));
}
float stars_globe(vec2 m) {
  float tilt = -.55, r2 = min(dot(m, m), .9999);
  vec3 n = vec3(m, sqrt(1. - r2));
  m = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * m;
  vec3 g = vec3(m, n.z);
  // The seas lie where they do on the real one.
  vec2 real = m;
  m += .10 * (vec2(stars_fine(m * 2.3), stars_fine(m * 2.3 + 9.)) - .5);
  float rough = (stars_fine(m * 5.) - .5) * 1.2 + (noise(m * 34.) - .5) * .16 + (noise(m * 71.) - .5) * .10, open = 1.;
  open *= 1. - stars_patch(m, vec2(-.27, .53), vec2(.36, .32), rough);
  open *= 1. - stars_patch(m, vec2(.27, .46), vec2(.22, .20), rough);
  open *= 1. - stars_patch(m, vec2(.46, .16), vec2(.30, .21), rough);
  open *= 1. - stars_patch(m, vec2(.82, .29), vec2(.09, .13), rough * .5);
  open *= 1. - stars_patch(m, vec2(.72, -.10), vec2(.17, .24), rough) * .9;
  open *= 1. - stars_patch(m, vec2(.54, -.27), vec2(.13, .13), rough) * .85;
  open *= 1. - stars_patch(m, vec2(-.70, .24), vec2(.27, .46), rough) * .95;
  open *= 1. - stars_patch(m, vec2(-.44, .06), vec2(.34, .24), rough) * .8;
  open *= 1. - stars_patch(m, vec2(-.56, -.38), vec2(.15, .16), rough) * .9;
  open *= 1. - stars_patch(m, vec2(-.24, -.30), vec2(.30, .24), rough) * .85;
  open *= 1. - stars_patch(m, vec2(.06, .82), vec2(.48, .07), rough * .8) * .7;
  open *= 1. - stars_patch(m, vec2(.05, .22), vec2(.16, .12), rough) * .7;
  float sea = 1. - open;
  float bright = mix(.86, .42, sea * (.75 + .5 * stars_fine(m * 6. + 31.))) * (.80 + .42 * stars_fine(m * 9. + 5.));
  bright += stars_rays(real, vec2(-.14, -.68), .85, 3.) * .30 + stars_rays(real, vec2(-.33, .17), .26, 8.) * .16 + stars_rays(real, vec2(-.61, .14), .16, 5.) * .14 + stars_rays(real, vec2(-.67, .40), .13, 11.) * .22;
  vec3 slope = vec3(0.);
  float cell = .52;
  for (float k = 0.; k < 7.; k++) { slope += stars_craters(g, cell, k, mix(.95, k < 3. ? .04 : .26, sea)) * (k < 1. ? .5 : .74); cell *= .54; }
  slope += (vec3(stars_fine(m * 12.), stars_fine(m * 12. + 9.), .5) - .5) * mix(1.7, .30, sea);
  slope.xy = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * slope.xy;
  vec3 sun = normalize(vec3(.86, -.22, -.40));
  float high = dot(n, sun), lit = max(0., dot(normalize(n - slope * .42), sun));
  // Moon dust throws light straight back, so the disc stays flat and only the edge of night shows relief.
  float day = mix(lit / (lit + .30 * n.z + .10) * 1.28, lit * 1.25, .55) * smoothstep(-.10, .06, high + .10 * (lit - max(high, 0.)));
  return bright * day * .82 + bright * .055 * (.8 + .2 * n.z);
}
void main() {
  float px = 2. / uRes.y;
  vec2 p = (gl_FragCoord.xy / uRes * 2. - 1.) * vec2(1.05 * uRes.x / uRes.y, .835) + vec2(0., .285);
  vec3 river = stars_river(p);
  float dots = 0., thick = river.z;
  dots += stars_dots(p, .0036, 4., .9 * thick, px) * .30;
  dots += stars_dots(p, .0065, 1., .05 + .80 * thick, px) * .42;
  dots += stars_dots(p, .011, 2., .16 + .60 * thick, px) * .62;
  dots += stars_dots(p, .021, 3., .30 + .40 * thick, px);
  vec2 m = stars_moon(p);
  o = vec4(river.x, dots, length(m) < 1.02 ? stars_globe(m) : 0., .80 + .20 * river.y);
}`;

  const LIVE = PLACE + `
uniform sampler2D starsStill;
uniform vec4 uStarsNotes[${NOTES}], uStarsFall;
// The still picture is a little wider and higher than the frame, so the sky has something to turn into view.
vec2 stars_uv(vec2 p) { return vec2(p.x * uRes.y / uRes.x / 1.05, (p.y - .285) / .835) * .5 + .5; }
// Stars bright enough to see twinkle. The brightest swell with one part of the song each.
float stars_live(vec2 q, float cell, float seed, float fill, float size, float low) {
  vec2 at = q / cell, id = floor(at), c = id + seed * 41.;
  if (hash(c + 3.) > fill) return 0.;
  float big = hash(c + 29.), r = size * mix(.55, 1.6, big * big * big);
  float d = length(at - id - .2 - .6 * vec2(hash(c), hash(c + 71.))) * cell / r;
  if (d > 9.) return 0.;
  float shake = noise(vec2(uTime * (2. + 3. * big), c.x * 7. + c.y * 3.)) - .5;
  float own = size > .003 ? .65 + .9 * swell(floor(big * 97. * uThreads / 97.), 0.) : 1.;
  return (exp(-d * d) * 1.5 + .16 * exp(-d * .85) * smoothstep(9., 5., d)) * own * (1. + shake * mix(.35, 1.5, low));
}
float stars_segment(vec2 p, vec2 a, vec2 b) { vec2 d = b - a, q = p - a; return length(q - d * clamp(dot(q, d) / max(dot(d, d), 1e-6), 0., 1.)); }
float stars_ridge(float x) {
  float at = x * uRes.y / uRes.x;
  return .016 + .092 * smoothstep(-.28, -.95, at) + .022 * smoothstep(.6, 1., at) + .040 * (fbm(vec2(x * 2.3 + 5., 2.)) - .4);
}
void main() {
  vec2 p = place();
  float up = p.y - HORIZON, wide = uRes.x / uRes.y, px = 2. / uRes.y;
  if (up < -.08) { o = vec4(0.); return; }
  // The sky turns about a pole high over the figure, a quarter of a pixel in a second.
  float turn = .036 * sin(uTime * .006), disc = stars_disc(p), low = exp(-max(up, 0.) * 3.2);
  vec2 pole = vec2(-.12 * wide, .60), q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * (p - pole) + pole;
  vec4 sky = texture(starsStill, stars_uv(q));
  float clear = smoothstep(.0, .42, up), away = length(stars_moon(p)) - 1.;
  float glow = sky.g * mix(.25, 1., clear) + stars_live(q, .075, 1., .34, .0017, low) * .7 + stars_live(q + 3., .27, 2., .42, .0036, low);
  glow *= mix(.15, 1., clear) * smoothstep(-.02, .34, away);
  float light = sky.r * (.72 + .55 * uAir) * mix(.35, 1., clear) * mix(.55, 1., smoothstep(0., .6, away)) + .20 * low * low;
  // Quieter where the figure stands.
  light *= 1. - .40 * smoothstep(.75 * wide, .40 * wide, abs(p.x)) * smoothstep(.40, .10, p.y);
  // The glow comes from the lit side.
  light += (.10 * exp(-away * 8.) + .15 * exp(-away * 2.2)) * (.30 + .90 * smoothstep(-.7, 1., dot(normalize(stars_moon(p)), vec2(.97, -.24))));
  light = mix(light, texture(starsStill, stars_uv(p)).b, smoothstep(.5 * px / stars_size(), 0., away));   // A little past the edge, so no halo shows inside it.
  if (p.y > .05) for (int i = 0; i < ${NOTES}; i++) {
    vec4 n = uStarsNotes[i];
    if (n.z <= 0.) break;
    vec2 at = vec2(n.x * wide, n.y);
    float d = length(p - at), r = .0042 + .0030 * n.w;
    glow += n.z * (1.5 * exp(-d * d / (r * r)) + (.10 + .5 * n.w) * exp(-d / (r * 3.2)));
    if (i + 1 < ${NOTES} && uStarsNotes[i + 1].z > 0.) {
      vec4 b = uStarsNotes[i + 1];
      vec2 to = vec2(b.x * wide, b.y), way = normalize(at - to + 1e-5);
      float line = stars_segment(p, to + way * .022, at - way * .022);
      glow += .50 * min(n.z, b.z) * (1. - smoothstep(px * .4, px * 1.5, line));
    }
  }
  glow *= 1. - disc;   // The stars are behind the moon. A shooting star burns up in our own air, in front of it.
  if (p.y > .05 && uStarsFall.w > 0.) {
    vec2 from = vec2(uStarsFall.x * wide, uStarsFall.y), dir = vec2(cos(uStarsFall.z), sin(uStarsFall.z)), d = p - from;
    float age = uStarsFall.w, head = 1.15 * (1. - exp(-age * 1.9)), along = dot(d, dir), side = abs(dot(d, vec2(-dir.y, dir.x)));
    float tail = smoothstep(head - .50, head, along) * step(along, head), thin = mix(.0007, .0021, tail), spark = length(d - dir * head) / .0042;
    glow += (1.2 * tail * tail * exp(-side * side / (thin * thin)) + 1.6 * exp(-spark * spark) + .25 * exp(-spark * .5)) * (1. - smoothstep(.7, 1.5, age));
  }
  float deep = mix(sky.a, .80, max(disc, exp(-max(away, 0.) * 3.)));
  if (up < .24) {
    // Two lines of hills, and on the nearer one somebody with a telescope, to say how large all this is.
    float line = px * .6, behind = .030 + .10 * fbm(vec2(p.x * 1.3 + 21., 7.)) * smoothstep(-1.3, .5, p.x / wide), top = stars_ridge(p.x);
    float far = 1. - smoothstep(-line, line, up - behind), hill = 1. - smoothstep(-line, line, up - top), at = -.925 * wide;
    vec2 u = (p - vec2(at, HORIZON + stars_ridge(at) - .001)) / .052;
    if (abs(u.x) < .8 && u.y > -.2 && u.y < 1.7) {
      float body = min(stars_segment(u, vec2(-.52, 0.), vec2(-.45, .46)), stars_segment(u, vec2(-.34, 0.), vec2(-.42, .46))) - .040;
      body = min(body, min(stars_segment(u, vec2(-.43, .48), vec2(-.37, .78)) - .085, length(u - vec2(-.31, .97)) - .080));
      body = min(body, min(stars_segment(u, vec2(-.38, .76), vec2(-.10, .84)) - .030, stars_segment(u, vec2(-.14, .92), vec2(.36, 1.44)) - .058));
      body = min(body, min(stars_segment(u, vec2(.07, 1.08), vec2(-.12, 0.)), min(stars_segment(u, vec2(.07, 1.08), vec2(.10, 0.)), stars_segment(u, vec2(.07, 1.08), vec2(.31, 0.)))) - .020);
      hill = max(hill, 1. - smoothstep(-line, line, body * .052));
    }
    float open = (1. - far) * (1. - hill);
    light *= open;
    glow *= open;
    deep = mix(mix(deep, .20, far), 0., hill);
  }
  // Night falls faster than the stars come out, so sun and moon share the sky only for a moment.
  o = vec4(light, smoothstep(0., .6, uStars) / max(uStars, .001), glow, deep);
}`;

  // Every time a part is heard again after a long rest. Few enough that a shooting star stays an event.
  const REST = 14, APART = 9, known = new WeakMap();
  function returns(sound) {
    if (!known.has(sound)) {
      const all = sound.notes.flatMap((notes, part) => { let quiet = 0; return notes.filter(([start, length]) => { const back = start - quiet > REST; quiet = Math.max(quiet, start + length); return back; }).map(([start]) => ({at: start, seed: start + part})); }).sort((a, b) => a.at - b.at);
      known.set(sound, all.reduce((kept, r) => r.at - (kept.at(-1)?.at ?? -APART) < APART ? kept : [...kept, r], []));
    }
    return known.get(sound);
  }

  const paint = {
    cut: PLACE + `
vec3 stars_cut(vec3 back, Scene s, vec2 p) {
  float day = smoothstep(.03, .16, dot(uPal[0], vec3(.33))), up = p.y - HORIZON, disc = stars_disc(p), warm = clamp((s.deep - .80) * 5., -1., 1.), near = 1. - smoothstep(.0, .5, s.deep);
  vec3 high = mix(uPal[0] * .7 + uPal[1] * .20, uSky[2] * .30 + uPal[0] * .35, uRich), low = mix(uPal[1] * 1.1, uSky[1] * .16 + uSky[2] * .55, uRich);
  vec3 night = mix(low, high, smoothstep(0., .9, up));
  disc *= smoothstep(.45, .60, s.deep);   // The hills stand in front of the moon.
  // Cool in the arms and warm in the heart, by way of white, so two hues never meet as a muddy third.
  vec3 cool = mix(uPal[4], uPal[3], .15), gold = mix(uPal[5], uPal[3], .45), milk = mix(mix(uPal[3], uPal[5], .12) * .85, warm < 0. ? cool : gold, smoothstep(0., .8, abs(warm)));
  milk = mix(milk, mix(uPal[2], uPal[3], .15), smoothstep(.70, 1., warm));
  night += milk * s.light * .56;
  vec3 moon = uPal[3] * s.light * .85 + night * mix(.55, .96, day);   // By day the unlit side is only sky.
  vec3 col = mix(night, moon, disc) + mix(vec3(1.), milk, .35) * s.glow * 1.3;
  col = mix(col, uPal[0] * .25, near);
  return mix(back, col, s.cover);
}`,
    // A black sky, and the lights in it are points with nothing between them. The moon's edge is glass, bent in `far`, and glows here.
    lit: PLACE + `
vec3 stars_lit(vec3 col, Scene s, vec2 p, vec3 glow) {
  float disc = stars_disc(p) * smoothstep(.45, .60, s.deep), warm = clamp((s.deep - .80) * 5., -1., 1.), near = 1. - smoothstep(.0, .5, s.deep);
  vec3 arms = mix(uPal[4], hue(.62 + .1 * p.x), uRich), heart = mix(uPal[2], hue(.08 + .1 * p.x), uRich), milk = mix(arms, heart, smoothstep(-.7, .7, warm));
  vec3 night = uPal[0] * .20 + milk * s.light * s.light * .30 + glow * .05;
  night = mix(night, uPal[0] * .12 + glow * .03 + mix(arms, uPal[3], .55) * s.light * .30, disc) + mix(vec3(1.), milk, .30) * s.glow * 1.1;
  vec2 m = stars_moon(p);
  float rim = length(m) - 1., lit = smoothstep(-.15, .35, dot(m, vec2(.969, -.248)));
  night += mix(uPal[5], hue(.5 + .28 * p.x + .10 * p.y), uRich) * lit * smoothstep(.45, .60, s.deep) * (.32 * exp(-abs(rim) * 30.) + .10 * exp(-abs(rim) * 6.)) * (.8 + .4 * uAir);
  return mix(col, mix(night, uPal[0] * .10 + glow * .03, near), s.cover);
}`,
    // Noise cut into flat tones looks like camouflage, so a poster gets its own river and its own seas: few shapes, large and
    // smooth, in the same places. The night lies in rings around the moon.
    poster: PLACE + `
float stars_edge(float d) { float w = fwidth(d) * .75; return smoothstep(w, -w, d); }
float stars_join(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
vec3 stars_poster(vec3 back, Scene s, vec2 p) {
  float px = 1.5 / uRes.y, away = (length(stars_moon(p)) - 1.) * stars_size(), hills = smoothstep(.45, .60, s.deep), disc = stars_disc(p) * hills;
  vec3 dark = uPlanes[7], cream = uPal[3], hot = mix(uPal[2], hue(.72), uRich), sky = mix(dark, mix(uPal[4], uSky[2], uRich), mix(.20, .55, uRich));   // Figures wear the hue opposite this one.
  for (float k = 3.; k > 0.; k--) sky = mix(sky, mix(sky, hot, .065), 1. - smoothstep(-px, px, away - .15 * k * (1. + .15 * uLow)));
  vec2 d = p - vec2(-.58 * uRes.x / uRes.y, .06);
  float a = dot(d, vec2(.69, .72)), b = dot(d, vec2(-.72, .69)) + .08 * a * a;
  float wide = .12 + .15 * exp(-a * a / .35), wave = .020 * sin(a * 5.2 + 1.) + .010 * sin(a * 10.5 + step(0., b) * 2.);
  // Two dark lanes part the river: a long one down its middle, and one that leaves it toward the horizon.
  float lane = abs(b - .015 - .035 * sin(a * 4.2)) - (.010 + .034 * exp(-pow(a - .22, 2.) / .16) + .008 * sin(a * 7.));
  lane = stars_join(lane, max(abs(b - .30 * (a + .04) - .015) + .16 * (a + .10), -a - .62), .05);
  vec3 river = mix(sky, mix(sky, hot, .16), stars_edge(abs(b) - wide - wave));
  river = mix(river, mix(sky, hot, .36), stars_edge(abs(b) - wide * .68 - wave * .8));
  river = mix(river, mix(mix(sky, hot, .60), cream, .30), stars_edge((length(vec2((a - .04) / .52, (b + .01 + .5 * wave) / .135)) - 1.) * .13));
  vec3 col = mix(river, sky, stars_edge(lane) * stars_edge(abs(b) - wide - wave));
  vec2 m = stars_moon(p), u = vec2(dot(m, vec2(.969, -.248)), dot(m, vec2(.248, .969))), g = mat2(.853, .523, -.523, .853) * m;
  float seas = stars_join(length((g - vec2(-.30, .48)) / vec2(.40, .34)) * .36 - .36, length((g - vec2(-.60, .06)) / vec2(.28, .36)) * .3 - .3, .10);
  seas = min(seas, stars_join(stars_join(length(g - vec2(.27, .44)) - .21, length((g - vec2(.50, .12)) / vec2(.27, .20)) * .23 - .23, .08), length((g - vec2(.70, -.16)) / vec2(.15, .20)) * .17 - .17, .06));
  seas = min(min(seas, length((g - vec2(.82, .31)) / vec2(.08, .12)) * .1 - .1), length((g - vec2(-.24, -.34)) / vec2(.28, .20)) * .24 - .24);
  float sea = stars_edge(seas), night = sqrt(max(0., 1. - u.y * u.y));
  vec3 moon = mix(sky, hot, .30 - .09 * sea);
  moon = mix(moon, mix(mix(sky, hot, .55), cream, .25), stars_edge(.29 * night - u.x));
  moon = mix(moon, mix(cream, hot, .20 * sea), stars_edge(.41 * night - u.x));
  col = mix(mix(col, moon, disc), cream, smoothstep(.30, .60, s.glow));
  col = mix(col, mix(sky, dark, .8) * .6, 1. - hills);
  return mix(back, mix(col, dark * .22, smoothstep(.20, .10, s.deep)), s.cover);
}`,
    // The night is wash laid around everything that shines. Stars, moon and the river of stars are paper left dry.
    ink: PLACE + `
vec3 stars_ink(Scene s, vec2 p, float cloud, vec3 pigment) {
  float disc = stars_disc(p) * smoothstep(.45, .60, s.deep), near = 1. - smoothstep(.0, .5, s.deep), up = p.y - HORIZON;
  float wash = mix(mix(.85, 1.35, uRich), 2.3, smoothstep(.0, 1.3, up)) * (.62 + .76 * cloud) * exp(-2.4 * s.light);
  wash = mix(wash, .95 * (.7 + .6 * cloud) * exp(-9. * s.light), disc);
  // Half of it is one deep colour, so that it is night however many hues run through the wash.
  vec3 deep = mix(pigment, -log(clamp(uSky[2] * 1.6 + .02, .02, .9)) * .85, uRich);
  return mix(pigment, deep, .55) * mix(wash, 2.5 * (.8 + .4 * cloud), near) * (1. - min(1., s.glow * 1.3)) * s.cover;
}`,
    print: PLACE + `
vec3 stars_print(vec3 col, Scene s, vec2 p, vec3 paper, vec3 plate) {
  float disc = stars_disc(p) * smoothstep(.45, .60, s.deep), near = 1. - smoothstep(.0, .5, s.deep), up = p.y - HORIZON;
  // The plate alone would make a coloured sky. The drawing ink goes over it, and where the stars stand thick it lets the colour through.
  float day = smoothstep(.03, .16, dot(uPal[0], vec3(.33))), tone = mix(mix(.74, 1.02, smoothstep(0., .9, up)) - 1.05 * s.light, .90 - 5. * s.light, disc);
  vec3 ink = mix(uInk[0], plate, mix(.06, .55, day)), night = paper * mix(vec3(1.), plate, grains(clamp(.95 - 1.5 * s.light, 0., 1.)) * .85);
  night *= mix(vec3(1.), ink, grains(clamp(mix(tone, 1.1, near), 0., 1.1)) * .94);
  return mix(col, mix(night, paper, min(1., s.glow * 1.2)), s.cover);
}`,
  };

  Loom.scenes.stars = {
    about: 'A clear night with the Milky Way over dark hills and a huge crescent moon. The lead voice writes constellations note by note, and a shooting star falls when a part comes back after a long silence.',
    night: 1, still: STILL, glsl: LIVE, paint,
    // The crescent as two bent tubes: the moon's edge, and the line where its night begins. Both stop above the hills.
    far({aspect, sun}) {
      const x = 500 * sun[0], r = Math.min(300, 475 * aspect) * sun[2] / 0.72, y = -500 * (sun[1] + 0.12), {through} = Loom.pen;
      const curve = across => through(Array.from({length: 25}, (_, i) => { const a = 1.5 - 2.35 * i / 24, u = Math.cos(a) * across * r, v = Math.sin(a) * r; return [x + 0.969 * u + 0.248 * v, y + 0.248 * u - 0.969 * v]; }));
      return [{d: curve(1), role: 'farline', tier: 1}, {d: curve(0.41), role: 'farline', tier: 1, o: 0.45}];
    },
    numbers({sound, t, voice, aspect}) {
      const played = voice.flatMap(part => { const notes = sound.notes[part], end = sound.after(notes, t); return notes.slice(Math.max(0, end - NOTES * 2), end).map(n => [n, sound.place(part, n) ?? 0.5]); }).sort(([a], [b]) => b[0] - a[0]);
      // A tall screen has no room beside the moon, so the melody is written across the whole width above it.
      const stars = [], narrow = Loom.pen.ease(1.3, 0.6, aspect), spread = 0.40 + 0.36 * narrow, middle = -0.47 * (1 - narrow), high = 0.67 + 0.09 * narrow;
      for (const [[start, , , velocity], height] of played) {
        const age = t - start, last = stars.at(-1);
        if (age > 14 || stars.length === NOTES) break;
        if (last && last.start - start < 0.12) continue;   // Two voices on one beat are one star.
        const k = start * 0.1 + 0.1, sweep = Math.abs(k % 2 - 1) * 2 - 1, away = Loom.pen.ease(14, 6, age) * (1 - stars.length / NOTES);
        stars.push({start, at: [sweep * spread + middle + 0.05 * (Loom.pen.rand(start) - 0.5), high + (0.11 - 0.05 * narrow) * Math.sign((k + 2) % 2 - 1) + 0.28 * (height - 0.5) * (1 - 0.2 * narrow), Loom.pen.ease(0, 0.12, age) * away, Math.exp(-age * 1.6) * velocity / 127]});
      }
      const {at, seed} = returns(sound).findLast(r => r.at <= t) || {}, {rand} = Loom.pen;
      const fall = t - at < 1.6 ? [rand(seed) * 1.2 - 0.9, 0.96 - 0.15 * rand(seed + 3), -0.35 - 0.3 * rand(seed), t - at + 0.01] : [0, 0, 0, 0];
      return {uStarsNotes: Array.from({length: NOTES}, (_, i) => stars[i]?.at || [0, 0, 0, 0]).flat(), uStarsFall: fall};
    },
  };
})();

// ---- scenes/street.js
// A street after dark in the rain, seen from low down. Nearly everything is black, and what is lit is seen twice: once on the
// walls and once, much longer, in the wet ground. The street runs away to one point, so near and far are a matter of `d`, the
// distance across the frame from that point.
(function () {
  const PLACE = `
const float STREET_END = .20;   // Where the street vanishes, across the frame.
const int STREET_SIGNS = 11;
float street_reach(float i) { return .105 * pow(1.33, i); }
// Which of the signs hangs over this column. The wet ground has the same column, so a light and its reflection share a hue.
float street_column(vec2 p) { return clamp(floor(log(max(abs(p.x - STREET_END), .02) / .105) / log(1.33) + .55), 0., float(STREET_SIGNS - 1)); }
// How bright the mist stands over the end of the street, 0-1.
float street_mist(vec2 p) { return .10 + .72 * exp((HORIZON - p.y) * 2.1) * (.55 + .45 * exp(-abs(p.x - STREET_END) * 1.1)); }
float street_hue(vec2 p) { float i = street_column(p); return fract(i * .382 + step(STREET_END, p.x) * .5 + .08); }
`;
  // Everything that shines above the ground, at any point, so the ground can ask again for its mirror image.
  // x: light of its own. y: how far away it is, from 0 near the eye to 1 in the mist at the end. z: the lit air around the lamps.
  const LIGHTS = `
vec3 street_at(vec2 p) {
  float side = step(STREET_END, p.x), d = max(abs(p.x - STREET_END), .012), up = p.y - HORIZON, high = up / d, far = exp(-d * 2.3);
  float block = floor(log2(d) * 2.6 + side * 7.), roof = 1.02 + .85 * hash(vec2(block, 3. + side));
  float wall = 1. - smoothstep(-.012, .012, (high - roof) * d), glow = 0., air = 0.;
  // Windows: a grid that shrinks with the distance. A few are lit, and each belongs to a part of the song.
  vec2 g = vec2(log2(d) * 13., high * 11.), cell = floor(g), in_ = fract(g);
  float who = hash(cell + side * 31.), lit = step(.80, who) * step(1.9, cell.y);
  float pane = smoothstep(.16, .22, in_.x) * smoothstep(.84, .78, in_.x) * smoothstep(.20, .28, in_.y) * smoothstep(.86, .78, in_.y);
  glow += wall * pane * lit * (.10 + .42 * energy(mod(cell.x * 3. + cell.y * 5., uThreads), 0.)) * smoothstep(.03, .09, d);
  // Shop fronts at the foot of the walls.
  glow += wall * step(high, .30) * step(.05, high) * step(.42, hash(vec2(floor(log2(d) * 5.), 9. + side))) * (.10 + .18 * hash(vec2(floor(log2(d) * 26.), side)));
  // Signs hang out over the street, one for each of the first parts. They carry marks and no words.
  for (int k = 0; k < STREET_SIGNS; k++) {
    float i = float(k), from = street_reach(i), on = mod(i, 2.), sway = i > 6. ? 0. : on;
    if (abs(side - sway) > .5 && i < 7.) continue;
    float wide = from * .115, low = from * (.44 + .12 * hash(vec2(i, 5.))), tall = from * (.52 + .20 * hash(vec2(i, 8. + side)));
    vec2 q = vec2(d - from, up - low - tall * .5), h = vec2(wide, tall * .5), e = abs(q) - h;
    float box_ = max(e.x, e.y), play = energy(mod(i + side * float(STREET_SIGNS), uThreads), 0.), on_ = .22 + .95 * play;
    air += on_ * wide * 2.2 / (wide + 9. * max(0., length(max(e, 0.)))) * .16;
    if (box_ > 0.) continue;
    float n = 4. + floor(3. * hash(vec2(i, 2.))), y = (q.y / h.y * .5 + .5) * n, x = q.x / h.x * .5 + .5;
    vec2 mark = vec2(floor(x * 5.), floor(fract(y) * 6.));
    float frame = smoothstep(-.010 * from - .0015, -.004 * from, box_), glyph = step(.42, hash(mark + floor(y) * 17. + i * 5.)) * step(.5, mark.x) * step(mark.x, 3.5) * step(.5, mark.y) * step(mark.y, 4.5);
    glow = max(glow * .2, on_ * max(frame, glyph * .95)) + .10 * on_;
  }
  // Two rows of lamps run to the end of the street.
  for (float k = 0.; k < 6.; k++) {
    float at = .085 * pow(1.72, k), r = length(vec2(d - at, up - at * .62)) / at;
    glow += 1.2 * (1. - smoothstep(.030, .048, r)); air += .055 / (.10 + r * r * 9.);
    glow += .18 * step(abs(d - at), at * .010 + .0008) * step(up, at * .60) * .4;
  }
  air += .55 * exp(-length(vec2(d * .8, up - .05)) * 4.2) * (.7 + .5 * uAir);
  return vec3(glow, mix(street_mist(p), far * .82, wall), air);
}
`;
  const GLSL = PLACE + LIGHTS + `
uniform float uStreetRain;
void main() {
  vec2 p = place();
  float up = p.y - HORIZON;
  vec3 here;
  if (up > 0.) here = street_at(p);
  else {
    // A drop for every note: rings that open on the water and bend what lies in it.
    float depth = -up / .53, bend = 0., ring = 0.;
    for (int i = 0; i < min(uNoteCount, 26); i++) {
      vec4 n = texelFetch(uNotes, ivec2(i, 0), 0);
      if (n.x > 1.7) continue;
      vec2 id = texelFetch(uNotes, ivec2(i, 1), 0).rg;
      float y = .10 + .84 * hash(vec2(id.y * 71., id.x)), x = (hash(vec2(id.y * 37., id.x + 2.)) * 2. - 1.) * uRes.x / uRes.y, size = .25 + y;
      vec2 v = (p - vec2(x, HORIZON - .53 * y)) / size * vec2(1., 3.4);
      float r = length(v), wave = r - .30 * sqrt(n.x) - .01, live = n.w * exp(-n.x * 2.2);
      ring += exp(-wave * wave * 9000.) * live; bend += exp(-wave * wave * 1800.) * live * sign(v.x) * .030;
    }
    // Wet ground stretches a light toward the eye and tears it into strips. Dry patches between the puddles show less.
    float rough = noise(vec2(p.x * 9., p.y * 46.)) - .5, puddle = smoothstep(.36, .60, fbm(vec2(p.x * 1.3, p.y * 5.) + 4.));
    here = vec3(0.);
    for (float k = 0.; k < 9.; k++) {
      vec3 seen = street_at(vec2(p.x + bend + (.004 + .030 * depth) * rough * (.4 + .12 * k), HORIZON - up * (.30 + .26 * k) + .004));
      here += vec3(min(seen.x, 1.2), seen.y, seen.z) * (1.25 - .10 * k) / 9.;
    }
    here.x = here.x * mix(.75, 1.7, puddle) * exp(-depth * .55) + ring * (.10 + 2.2 * here.z + here.x);
    here.y *= .55; here.z *= .55 * mix(.6, 1., puddle);
  }
  // Rain is only seen where there is light behind it.
  float rain = 0.;
  for (float k = 0.; k < 3.; k++) {
    float scale_ = 34. + 26. * k, x = p.x * scale_ + p.y * (2.4 + k), column = floor(x), fall = p.y * (.9 + .25 * k) + uTime * (2.9 + .5 * k) + hash(vec2(column, k)) * 9.;
    rain += (1. - smoothstep(.02, .10 + .03 * k, abs(fract(x) - .5))) * smoothstep(.62, 1., fract(fall)) * step(1. - .55 * uStreetRain, hash(vec2(column, floor(fall) + k * 7.)));
  }
  here.x += rain * (.10 + 1.1 * min(here.z, .7)) * uStreetRain;
  o = vec4(clamp(here.z, 0., 1.), 1., here.x, clamp(here.y, 0., 1.));
}`;
  // What stands on the street lies in it once more, dark and broken.
  const MIRROR = `
vec3 street_mirror(vec2 p) {
  float up = p.y - HORIZON, depth = -up / .53;
  return figureLod(vec2((p.x + (.004 + .014 * depth) * (noise(vec2(p.x * 6., p.y * 60.)) - .5)) * uRes.y / uRes.x * .5 + .5, (HORIZON - up + .012) * .5 + .5), 2.6 + 1.6 * depth).rgb * step(up, 0.);
}
`;
  const paint = {
    cut: PLACE + MIRROR + `
vec3 street_cut(vec3 back, Scene s, vec2 p) {
  vec3 night = mix(uPal[0] * .55, uPal[0] * .35 + uSky[2] * .16, uRich), mist = mix(uPal[1] * 1.1 + uPal[4] * .1, uSky[1] * .55 + uSky[0] * .16, uRich);
  vec3 gas = mix(mix(uPal[2], uPal[3], .5), hue(street_hue(p)), uRich), warm = mix(uPal[3], uSun[0], uRich * .6), seen = street_mirror(p);
  vec3 col = mix(night, mist, s.deep * s.deep * .85) + mix(mist, warm, .35) * s.light * .55;
  col += (gas * min(s.glow, 1.) * 1.7 + vec3(1.) * smoothstep(.75, 1.2, s.glow) * .9);
  col = mix(col, col * .16 + gas * .02, min(1., seen.r * 1.15)) + warm * seen.b * .26;
  return mix(back, col, s.cover);
}`,
    lit: PLACE + MIRROR + `
vec3 street_lit(vec3 col, Scene s, vec2 p, vec3 glow) {
  vec3 gas = mix(uPal[2], hue(street_hue(p)), uRich), mist = mix(uPal[1], uSky[1], uRich), seen = street_mirror(p);
  vec3 street = uPal[0] * .06 + mist * (.10 * s.deep * s.deep + .16 * s.light) + glow * (p.y < HORIZON ? .34 : .05) + gas * s.glow * .85 + vec3(1.) * smoothstep(.8, 1.2, s.glow) * .5;
  street += mix(gas, vec3(1.), .4) * (seen.r + seen.g + seen.b) * .55;
  return mix(col, street, s.cover);
}`,
    // Paper has no glow. A sign is a strip of colour, its reflection a stack of dashes, and the mist three steps of blue.
    poster: PLACE + MIRROR + `
vec3 street_poster(vec3 back, Scene s, vec2 p) {
  vec3 dark = uPlanes[7], gas = mix(uPlanes[2], hue(street_hue(p)), uRich), mist = mix(uPlanes[3], mix(dark, hue(.72), .55), uRich);
  float up = p.y - HORIZON, depth = clamp(-up / .53, 0., 1.), w = fwidth(s.deep) + .004, l = fwidth(s.glow) + .02;
  vec3 col = dark * .62;
  // The sky steps up in rings toward the end of the street, and the walls stand in front of it in two tones.
  float px = 1.5 / uRes.y, away = length((p - vec2(STREET_END, HORIZON)) * vec2(.8, 1.)), wall = step(.025, abs(s.deep - street_mist(p)));
  for (float k = 3.; k > 0.; k--) col = mix(col, mix(dark, mist, 1.02 - k * .27), 1. - smoothstep(-px, px, away - .26 * k - .04 * uLow));
  col = mix(col, mix(dark * .62, mix(dark, mist, .30), smoothstep(.40 - w, .40 + w, s.deep)), wall);
  if (up < 0.) {
    col = mix(dark * .80, dark, step(depth, .30));
    float rows = pow(depth, .68) * 17., y = abs(fract(rows) - .5) * 2.;
    col = mix(col, gas, smoothstep(.16 - l, .16 + l, s.glow - y * .20) * .92);
    return mix(col, dark * .42, smoothstep(.35, .5, street_mirror(p).r - y * .25));
  }
  col = mix(col, mix(gas, dark, .45), smoothstep(.12 - l, .12 + l, s.glow));
  col = mix(col, gas, smoothstep(.30 - l, .30 + l, s.glow));
  return mix(col, uPal[3], smoothstep(1.0, 1.1, s.glow));
}`,
    // The night is washed in around the lights, which are paper with a little colour left on it.
    ink: PLACE + MIRROR + `
vec3 street_ink(Scene s, vec2 p, float cloud, vec3 pigment) {
  vec3 gas = -log(clamp(mix(uPal[2], hue(street_hue(p)), uRich) + .04, .05, .98)), night = mix(-log(clamp(uPal[0] + .02, .02, .9)) * .6, pigment * .50 + -log(clamp(uSky[2] * .9 + .03, .03, .9)) * .95, uRich);
  float lit = smoothstep(.06, .55, s.glow), up = p.y - HORIZON, wet = up < 0. ? .50 + .35 * cloud : 1.;
  return night * mix(1.15, .20, s.deep) * (.62 + .75 * cloud) * (1. - lit) * (1. - .55 * min(s.light * 1.2, 1.)) * wet + gas * lit * 1.05 + night * street_mirror(p).r * .9;
}`,
    // The walls are leaded toward the end of the street. Only the lamps and the signs are bright glass.
    leaded: PLACE + `
vec3 street_leaded(vec3 back, Scene s, vec2 p, vec2 q) {
  float side = step(STREET_END, p.x), d = max(abs(p.x - STREET_END), .012), high = max(0., p.y - HORIZON) / d, wall = step(.025, abs(s.deep - street_mist(p)));
  vec3 gas = mix(uPal[2], hue(street_hue(p)), uRich), dark = mix(uPal[1] * .55, uSky[2] * .60 + uSky[1] * .08, uRich);
  vec2 across = vec2(log2(d) * 4.4 + side * 7., high * 3.1 + .5 * mod(floor(log2(d) * 4.4 + side * 7.), 2.)), stone = floor(across), in_ = fract(across);
  // Toward the end of the street the pieces grow too small to be cut.
  if (wall > .5) { ownCut = 1.; ownLead = mix(1., meet(min(in_.x, 1. - in_.x) * d * .1575, min(in_.y, 1. - in_.y) * d / 3.1), step(.16, d)); }
  vec3 far = mix(mix(uPal[2], uPal[1], .5), mix(uSky[1], uSky[0], .55), uRich);
  vec3 col = mix(back * .42 + far * .55 * exp(-length(vec2(d * .8, p.y - HORIZON)) * 1.8), mix(mix(dark, gas * .42, .30 * step(.6, hash(stone + 4.))) * (.35 + .75 * hash(stone + side * 9.)), far, .55 * exp(-d * 5.)), wall);
  col += far * s.light * .16;
  return mix(col, mix(gas * (.75 + .9 * s.glow), vec3(1.), .42 * smoothstep(.75, 1.2, s.glow)), smoothstep(.07, .16, s.glow));
}`,
    print: PLACE + MIRROR + `
vec3 street_print(vec3 col, Scene s, vec2 p, vec3 paper, vec3 plate) {
  vec3 gas = mix(uPal[2], hue(street_hue(p)), uRich), dark = mix(plate, uInk[0], .72);
  float up = p.y - HORIZON, depth = clamp(-up / .53, 0., 1.), tone = clamp(mix(1.0, .30, s.deep) - .55 * s.light - 1.1 * s.glow, 0., 1.);
  if (up < 0.) tone = clamp((.86 - 1.3 * s.light - 1.6 * s.glow) * mix(1., .62, depth) + .5 * street_mirror(p).r, 0., 1.);
  col = paper * mix(vec3(1.), dark, grains(tone) * .92);
  return mix(col, gas, smoothstep(.10, .34, s.glow) * (.45 + .55 * grains(.85)));
}`,
  };
  Loom.scenes.street = {
    about: 'A street after dark in the rain, seen from low across the wet ground. Each part of the song owns a sign, every note is a drop in a puddle, and the rain falls harder as the song fills up.',
    night: 1, floor: true, glsl: GLSL, paint,
    // The rain stops before the end, and the ground is a mirror again.
    numbers: ({full = 0.6, ebb = 0}) => ({uStreetRain: Math.max(0, 0.25 + 0.75 * full) * (1 - Math.min(1, ebb * 1.6))}),
  };
})();

// ---- ingredients/silk.js
// Silk: a lit satin sheet. Each part of the song owns a band of warp threads, and
// its recent energy travels along that band as a raised wave.
(function () {
  const FACE = `
uniform float uYaw, uPitchDown, uRoll;
float ell(vec3 p, vec3 c, vec3 r) { p = (p - c) / r; float k = length(p); return (k - 1.) * min(r.x, min(r.y, r.z)) * mix(1., k, .0); }
float ball(vec3 p, vec3 c, float r) { return length(p - c) - r; }
float rod(vec3 p, vec3 a, vec3 b, float ra, float rb) { vec3 d = b - a; float h = clamp(dot(p - a, d) / dot(d, d), 0., 1.); return length(p - a - d * h) - mix(ra, rb, h); }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * h * k / 6.; }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
// A sleeping face. Only the forms that survive under cloth are modelled.
float head(vec3 p) {
  vec3 q = vec3(abs(p.x), p.yz);
  float d = ell(p, vec3(0, .32, -.22), vec3(.74, .88, .86));
  d = smin(d, ell(p, vec3(0, -.32, .02), vec3(.55, .74, .62)), .34);
  d = smin(d, ell(q, vec3(.34, -.10, .30), vec3(.22, .19, .26)), .26);
  d = smin(d, ell(q, vec3(.20, .235, .56), vec3(.22, .07, .12)), .16);
  d = smin(d, ell(p, vec3(0, -.90, .40), vec3(.17, .13, .17)), .22);
  d = smax(d, -ell(q, vec3(.245, .085, .80), vec3(.17, .115, .17)), .17);
  d = smin(d, ell(q, vec3(.245, .055, .535), vec3(.145, .092, .125)), .055);
  d = smin(d, rod(p, vec3(0, .22, .575), vec3(0, -.175, .765), .058, .076), .17);
  d = smin(d, ball(p, vec3(0, -.195, .775), .084), .10);
  d = smin(d, ball(q, vec3(.074, -.225, .715), .054), .09);
  d = smin(d, ell(q, vec3(.055, -.455, .660), vec3(.120, .050, .080)), .07);
  d = smin(d, ell(p, vec3(0, -.548, .650), vec3(.132, .064, .086)), .07);
  d = smin(d, rod(p, vec3(0, -.7, -.3), vec3(0, -1.9, -.38), .34, .40), .22);
  return d;
}
void main() {
  vec2 uv = (gl_FragCoord.xy / uRes - .5) * 3.2;
  uv = mat2(cos(uRoll), sin(uRoll), -sin(uRoll), cos(uRoll)) * uv;
  float cy = cos(uYaw), sy = sin(uYaw), cp = cos(uPitchDown), sp = sin(uPitchDown);
  float z = 1.4, hit = 0.;
  for (int i = 0; i < 72; i++) {
    vec3 p = vec3(uv, z);
    p.yz = vec2(cp * p.y - sp * p.z, sp * p.y + cp * p.z);
    p.xz = vec2(cy * p.x - sy * p.z, sy * p.x + cy * p.z);
    float d = head(p);
    if (d < .0008) { hit = 1.; break; }
    z -= d * .8;
    if (z < -1.) break;
  }
  o = vec4(max(z, 0.) * hit, hit, 0., 1.);
}`;

  // Silk rests on high points and bridges the hollows between them. As the figure
  // withdraws, its features soften before the last of its shape goes.
  const DRAPE = `
uniform sampler2D face;
uniform float uEmerge, uVoice, uVeil;
float smax(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return max(a, b) + h * h * h * k / 6.; }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float near = exactLod(face, uv, 2).r, soft = exactLod(face, uv, 3).r, mid = exactLod(face, uv, 4).r, wide = exactLod(face, uv, 6).r;
  float detail = mix(soft, near, 1. - uVeil);
  detail = mix(mid, detail, smoothstep(.55, 1., uEmerge));
  float form = smax(smax(detail, mid * 1.04 - .03, .12), wide * 1.12 - .04, .26);
  float margin = smoothstep(0., .12, min(min(uv.x, 1. - uv.x), min(uv.y, 1. - uv.y)));
  o = vec4(margin * smax(form * 1.15 - .24 - (1. - uEmerge) * 1.05 + .02 * uVoice * uEmerge, 0., .2), 0., 0., 1.);
}`;

  // Height of the cloth and the sound in it. Slopes are read off the finished heights, so the folds are worked out once.
  const HEIGHT = `
uniform sampler2D drape;
uniform float uFoldAngle, uFoldFreq, uFoldDepth, uFlow, uRipple, uTaut, uEmerge, uFaceSize, uSlack, uRelief, uLow, uVoice;
uniform vec2 uFaceAt;
float smax(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return max(a, b) + h * h * h * k / 6.; }
float ridge(float x) { float s = sin(x); return sqrt(s * s + .06); }   // Rounded crest, narrow valley.
vec2 along(vec2 p) { float a = uFoldAngle; return mat2(cos(a), sin(a), -sin(a), cos(a)) * p; }
float bands(vec2 q) {
  // Bands wander slightly, so parts read as threads in cloth rather than columns in a meter.
  float u = (q.x * .235 + .5 + .02 * sin(q.y * 1.7 + 2.)) * uThreads, sum = 0.;
  for (float k = -1.; k <= 1.; k++) {
    float i = floor(u) + k, d = (u - i - .5) / 1.5, w = max(0., 1. - d * d);
    if (i >= 0. && i < uThreads) sum += swell(i, .42 * sqrt((q.y + .9) * (q.y + .9) + .06)) * w * w * w;
  }
  return sum;
}
float folds(vec2 p, vec2 q) {
  float t = uTime * uFlow * .1;
  // Gathers converge and part. Broad calm areas keep the eye off the pattern.
  vec2 drift = vec2(noise(q * vec2(.55, .38) + t), noise(q * vec2(.5, .42) - t + 9.)) - .5;
  float x = q.x * uFoldFreq + drift.x * 5.2 + .35 * sin(q.y * 1.1 + t * 3.);
  float y = q.y + drift.y * 1.2;
  float loud = smoothstep(.22, .74, noise(vec2(x * .33 + 4., y * .55 - t)));
  float h = ridge(x) * mix(.30, 1., loud);
  h += .34 * ridge(x * 2.13 + 1.9 * sin(y * .9 + 1.) + 2.) * loud;
  h += .10 * ridge(x * 4.7 + 2.6 * noise(vec2(x * .7, y * 1.1)) + y) * loud * loud;
  return h * uFoldDepth;
}
float relief(vec2 p) {
  vec2 q = along(p);
  float h = folds(p, q);
  h += uSlack * .20 * ridge(q.x * 1.1 + 2.2 * noise(q * .6 + uTime * .05) + p.y * .9);
  h += uRipple * bands(q) * (1. + .5 * uLow);
  vec2 f = (p - uFaceAt) / uFaceSize, uv = f / 3.2 + .5;
  if (uEmerge > .001 && all(greaterThan(uv, vec2(0.))) && all(lessThan(uv, vec2(1.)))) {
    float lift = exactLod(drape, uv, 0).r;
    h = h * (1. - uTaut * smoothstep(0., .5, lift)) + lift * uFaceSize * uRelief;
  }
  return h;
}
void main() {
  vec2 p = (gl_FragCoord.xy * 2. - uRes) / uRes.y;
  o = vec4(relief(p), bands(along(p)), 0., 1.);
}`;

  const FORM = `
uniform sampler2D height;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), last = ivec2(uRes) - 1;
  vec2 here = texelFetch(height, at, 0).rg;
  ivec2 r = min(at + 1, last), l = max(at - 1, ivec2(0));
  vec2 rise = vec2(texelFetch(height, ivec2(r.x, at.y), 0).r - texelFetch(height, ivec2(l.x, at.y), 0).r, texelFetch(height, ivec2(at.x, r.y), 0).r - texelFetch(height, ivec2(at.x, l.y), 0).r);
  o = vec4(rise / (vec2(r - l) * 2. / uRes.y), here);
}`;

  const LIGHT = `
uniform sampler2D form;
uniform float uFoldAngle, uBack, uSheen, uWeave, uKey, uFill, uAir, uLow, uVoice, uGleam, uFocus, uFocusAt;
uniform vec3 uKeyDir, uFillDir;
uniform vec2 uBackAt;
float shade(vec2 uv, float h, vec3 l, float soft) {
  vec2 dir = normalize(l.xy) * vec2(uRes.y / uRes.x, 1.) * .5;
  float rise = l.z / length(l.xy), hidden = 0., jitter = hash(gl_FragCoord.xy);
  for (int i = 0; i < 28; i++) {
    float d = .85 * pow((float(i) + jitter) / 28., 1.6) + .006;
    float over = textureLod(form, uv + dir * d, clamp(d * 5. - .6, 0., 2.4)).b - h - rise * d;
    hidden = max(hidden, over / (d * soft + .015));
  }
  return 1. - smoothstep(0., 1., hidden);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = (gl_FragCoord.xy * 2. - uRes) / uRes.y;
#ifdef CUTOUT
  // Cloth that neither the figure nor its reflection shows is not lit at all.
  if (textureLod(uFigure, uv, 0.).r < .3 && textureLod(uFigure, uv, 3.4).r < .262) { o = vec4(0., 0., 0., 1.); return; }
#endif
  vec4 f = smoothLod(form, uv, 0.);
  vec3 n = normalize(vec3(-f.xy, 1.));
  vec2 warp = vec2(sin(uFoldAngle), cos(uFoldAngle)), weft = vec2(warp.y, -warp.x);
  // Fine unevenness between neighbouring threads. It should be felt before it is seen.
  float thread = noise(vec2(dot(p, weft) * 420., dot(p, warp) * 26.)) - .5;
  n = normalize(n + vec3(weft * thread * uWeave, 0.));
  vec3 t = normalize(vec3(warp, dot(f.xy, warp)));
  vec3 view = normalize(vec3(-p * .10, 1.));
  float hollow = smoothstep(-.02, .20, textureLod(form, uv, 4.4).b - f.b) * .55 + smoothstep(-.01, .10, textureLod(form, uv, 2.9).b - f.b) * .30;
  float open = 1. - hollow, facing = max(dot(n, view), 0.), rim = pow(1. - facing, 2.2);
  // With a ring of hues the cloth is shot silk: colour turns with the angle of the fold and from part to part.
  float seat = dot(p, weft) * .235 + .5, turn = seat * .55 + .24 * p.x + .24 * dot(n.xy, weft) + .05 * sin(dot(p, warp) * 1.4 + uTime * .06);
  vec3 body = mix(uPal[1], hue(turn + .10) * .20 + uPal[1] * .25, uRich), sheen = mix(uPal[2], hue(turn), uRich), flash = mix(uPal[2], hue(turn + .24), uRich);
  vec3 col = uPal[0] * (.25 + .75 * open);
  vec3 dirs[2] = vec3[2](normalize(uKeyDir), normalize(uFillDir));
  float power[2] = float[2](uKey, uFill);
  for (int i = 0; i < 2; i++) {
    vec3 l = dirs[i], hv = normalize(l + view);
    float lit = smoothstep(-.15, 1.05, dot(n, l)) * (i == 0 ? mix(.06, 1., shade(uv, f.b, l, .55)) : open);
    float th = dot(t, hv), across = sqrt(max(1. - th * th, 0.)), nh = max(dot(n, hv), 0.);
    float broad = pow(across, 8.) * pow(nh, 7.), tight = pow(across, 30.) * pow(nh, 42.);
    vec3 light = uPal[3 + i] * power[i];
    // Coloured light on coloured silk turns to mud, so the fill light pales when the silk brings its own hues.
    light = mix(light, vec3(dot(light, vec3(.33))) * 1.2 + light * .3, uRich * float(i));
    col += light * lit * (body * (.55 + .45 * lit) + sheen * uSheen * broad * .34 + flash * uSheen * rim * mix(.10, .22, uRich) + mix(sheen, uPal[3], .5) * uSheen * tight * .75);
  }
  // Light through the cloth: thin where flat, dense where folds overlap.
  // Sound as light: each part sends its attacks along its own band of cloth.
  vec2 q = vec2(dot(p, weft), dot(p, warp));
  float u = (q.x * .235 + .5) * uThreads, run = .02 + .16 * sqrt((q.y + .9) * (q.y + .9) + .06), gleam = 0.;
  for (float k = -1.; k <= 1.; k++) {
    float i = floor(u) + k, d = (u - i - .5) / 1.5, w = max(0., 1. - d * d);
    if (i < 0. || i >= uThreads) continue;
    float rise = max(0., energy(i, run) - swell(i, run + .10));
    gleam += w * w * rise;
  }
  // Multiplied, so sound brightens the silk's own colour and never fogs its shadows.
  col *= 1. + uGleam * (1.5 * gleam * open + .30 * (uLow - .4) + .16 * uVoice);
  // Listening to one part: its band stays in the light and the rest of the cloth goes dark.
  float off = (u - uFocusAt) / 2.6;
  col *= mix(1., .13 + 1.15 * exp(-off * off), uFocus);
  float dense = .3 + 1.5 * length(f.xy) + 6. * hollow;
  float sun = exp(-dot(p - uBackAt, p - uBackAt) * .55);
  col += uPal[5] * uBack * (1. - .85 * uFocus) * (.14 + 1.5 * sun) * exp(-dense * vec3(.80, .95, 1.06)) * (.9 + .2 * thread);
  col += sheen * mix(uPal[1], vec3(.10), uRich) * f.a * (.10 + .25 * uAir) * open;
  o = vec4(max(col, 0.), 1.);
}`;

  Loom.ingredients.silk = {
    name: 'silk',
    passes: [
      {name: 'face', size: [512, 512], precise: true, mips: true, glsl: FACE, when: p => p.uEmerge > 0.001},
      {name: 'drape', size: [512, 512], precise: true, glsl: DRAPE, when: p => p.uEmerge > 0.001},
      {name: 'height', scale: 0.5, precise: true, glsl: HEIGHT},
      {name: 'form', scale: 0.5, precise: true, mips: true, glsl: FORM},
      {name: 'image', scale: 1, mips: true, glsl: LIGHT},
    ],
    about: {
      hang: 'At rest: long folds under one raking light.',
      taut: 'Drawn tight: shallow folds and quick ripples.',
      reveal: 'Someone stands behind the cloth, and a sleeping face presses through it.',
      release: 'The tension goes and the sheet gathers in deep swags.',
      daylight: 'Light arrives from behind the whole sheet.',
    },
    states: {
      hang: {
        uFoldAngle: 0.5, uFoldFreq: 2.3, uFoldDepth: 0.2, uFlow: 0.55, uRipple: 0.022, uRelief: 0.5, uTaut: 0, uSlack: 0, uVeil: 1,
        uEmerge: 0, uFaceSize: 1.24, uFaceAt: [0.5, 0.02], uYaw: 0.42, uPitchDown: 0.12, uRoll: -0.2, uGleam: 1,
        uKeyDir: [-0.8, 0.62, 0.5], uFillDir: [0.8, -0.35, 0.6], uKey: 3, uFill: 0.5, uSheen: 1, uWeave: 0.035,
        uBack: 0, uBackAt: [0.4, 0.5],
      },
      taut: {uFoldDepth: 0.1, uFoldFreq: 3, uFlow: 0.35, uRipple: 0.03},
      reveal: {uFoldDepth: 0.16, uFlow: 0.3, uRipple: 0.01, uTaut: 0.6, uEmerge: 1, uKey: 2.7, uKeyDir: [-0.86, 0.5, 0.36], uFill: 0.3},
      release: {uFoldDepth: 0.2, uFlow: 1.1, uSlack: 1, uRipple: 0.02, uKey: 2, uFill: 0.7},
      daylight: {uFoldDepth: 0.21, uFlow: 0.7, uRipple: 0.03, uKey: 3.2, uKeyDir: [0.42, 0.86, 0.5], uFill: 1, uBack: 0.55},
    },
  };
})();

// ---- ingredients/strings.js
// Strings: one SVG warp thread per part, stretched over the cloth on the band it moves.
// A sounding string is drawn the way the eye sees one: the whole swept shape at once.
// That stays truthful at 30 fps, where drawing single positions would only flicker.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const BANDS = 0.235;   // Same spacing as the cloth bands in silk.js.

  let mounted = 0;
  Loom.ingredients.strings = {
    name: 'strings',
    about: {sound: 'Every string can be seen, and a sounding one lights up.', hush: 'The strings step back behind the cloth.', still: 'No strings.'},
    states: {
      sound: {angle: 0.5, rest: 0.035, bright: 1, swing: 0.024, span: 0.85},
      hush: {rest: 0.01, bright: 0.45, swing: 0.012},
      still: {rest: 0, bright: 0, swing: 0},
    },
    mount(svg, sound, recipe) {
      const make = (tag, parent, attrs = {}) => {
        const node = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        parent.append(node);
        return node;
      };
      const ids = recipe.threads || sound.score.parts.map(p => p.id), defs = make('defs', svg);
      const own = `string-${mounted++}-`;   // Two stages on one page must not share a gradient.
      const strings = ids.map((id, i) => {
        // Light gathers where the note sits and fades along the string to either side.
        const light = make('linearGradient', defs, {id: own + i, gradientUnits: 'userSpaceOnUse'});
        const stops = [0, 0.32, 0.5, 0.68, 1].map(offset => make('stop', light, {offset}));
        const g = make('g', svg, {'data-part': id});
        const sweep = make('path', g, {fill: `url(#${own}${i})`});
        const core = make('path', g, {fill: 'none', stroke: `url(#${own}${i})`, 'stroke-linecap': 'round'});
        return {g, light, stops, sweep, core, part: sound.row(id)};
      });
      return {
        // Which string passes nearest a point on screen.
        pick(x, y, width, height, params) {
          const half = height / 2, across = ((x - width / 2) * Math.cos(params.angle) + (y - half) * Math.sin(params.angle)) / half;
          return ids[Math.max(0, Math.min(ids.length - 1, Math.floor((across * BANDS + 0.5) * ids.length)))];
        },
        // `held` lights strings the listener points at or has chosen: Map of part id to 0-1.
        draw(t, width, height, params, {colors, rich, ring}, held = new Map()) {
          svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
          const half = height / 2, sin = Math.sin(params.angle), cos = Math.cos(params.angle), reach = width / height + 1.2;
          const point = (across, along) => [width / 2 + (across * cos + along * sin) * half, half - (along * cos - across * sin) * half].map(v => v.toFixed(1));
          const at = (across, along) => point(across, along).join(' '), unit = Math.max(0.6, height / 1080);
          // Notes stay inside the picture whichever way the strings run.
          const room = 0.72 * Math.min(1 / Math.abs(cos), width / height / Math.abs(sin));
          strings.forEach(({g, light, stops, sweep, core, part}, i) => {
            const hold = held.get(ids[i]) || 0;
            const across = ((i + 0.5) / strings.length - 0.5) / BANDS;
            const level = sound.level(part, t), {strike, pitch} = sound.touch(part, t);
            const alive = Math.min(1, level * (0.34 + 0.95 * strike));
            const shown = Math.max(0.62 * hold, params.rest * (0.3 + 0.7 * sound.weight[part]) + (params.bright - params.rest) * alive ** 1.1);
            const ends = Math.max(params.rest * sound.weight[part], 0.3 * hold);
            g.setAttribute('visibility', shown < 0.012 ? 'hidden' : 'visible');
            if (shown < 0.012) return;
            const seat = (pitch * 2 - 1) * room, span = params.span * (0.45 + 0.55 * level), bow = params.swing * alive;
            const [x1, y1] = point(across, seat - span), [x2, y2] = point(across, seat + span);
            for (const [k, v] of Object.entries({x1, y1, x2, y2})) light.setAttribute(k, v);
            [ends, Math.max(ends, 0.28 * shown), shown, Math.max(ends, 0.28 * shown), ends].forEach((v, k) => {
              stops[k].setAttribute('stop-opacity', v.toFixed(3));
              stops[k].setAttribute('stop-color', k === 2 ? colors[3] : rich ? Loom.color.mix(colors[2], ring[i * 8 / strings.length | 0], rich) : colors[2]);
            });
            const a = at(across, -reach), b = at(across, reach), lo = at(across, seat - span), hi = at(across, seat + span);
            // A quadratic peaks at half its control offset.
            sweep.setAttribute('d', `M${lo}Q${at(across + 2 * bow, seat)} ${hi}Q${at(across - 2 * bow, seat)} ${lo}Z`);
            sweep.setAttribute('fill-opacity', 0.16);
            core.setAttribute('d', `M${a}L${b}`);
            core.setAttribute('stroke-width', ((0.9 + 2.3 * alive) * unit).toFixed(2));
          });
        },
      };
    },
  };
})();

// ---- ingredients/figure-gl.js
// WebGL halves of the materials: `cut` (silk showing through the silhouette), `lit`, `poster`, `ink` and `print`.
// Each holds every scene there is, so `Loom.scenery.settle` makes them again when a page has added one.
Loom.scenery.dress = function () {
  const {scenery} = Loom, silk = Loom.ingredients.silk, scenes = scenery.passes();
  // The same cloth, with its lighting pass changed for a picture that shows only some of it.
  const cloth = (change, before = '') => silk.passes.map(p => p.name === 'image' ? {...p, mips: false, ...change, glsl: before + p.glsl} : p);
  const EDGE = `
uniform sampler2D uFigure;
// Blur is measured against a 1280-pixel outline, whatever size it was drawn at.
vec4 figureLod(vec2 uv, float lod) { return smoothLod(uFigure, uv, lod < .5 ? lod : lod + log2(float(textureSize(uFigure, 0).x) / 1280.)); }
float crisp(float v) { float w = max(fwidth(v), .02); return smoothstep(.5 - w, .5 + w, v); }
`;

  // Red holds the figure: 1 in light, down to .6 in dusk, .25 for a distant shape. Blue holds lights.
  // The cloth is lit once, then seen through the figure against quiet planes of colour.
  const CUT = EDGE + scenery.glsl('cut') + scenery.painters('cut') + `
uniform sampler2D image;
// The sky with the sun in it, and whatever stands in front of them. By day a light palette keeps a light sky.
vec3 air(vec2 p, float day, out vec3 sky) {
  float up = p.y - HORIZON, noon = day * uRich;
  sky = mix(uPal[1] * 1.15, uPal[1] * .35 + uPal[2] * .10, smoothstep(0., 1.5, up));
  // A brilliant sky burns at the horizon and cools toward the top.
  vec3 blaze = mix(mix(uSky[0], uSky[1], smoothstep(.0, .62, up)), uSky[2], smoothstep(.38, 1.32, up));
  sky = mix(sky, blaze * mix(.62, 1.35, day), uRich);
  vec2 s = p - sunAt();
  float px = 2. / uRes.y, disc = 1. - smoothstep(-px, px, length(s) - RADIUS - .02 * uVoice);
  vec3 sun = mix(mix(uPal[2], uPal[5], .5) * .62, mix(uSun[1], uSun[0], smoothstep(-.60, .66, s.y)) * mix(.92, 1.9, day), uRich);
  vec3 back = mix(sky, sun * (1. + .16 * uVoice), disc);
  // The air around the sun takes its colour.
  back += (uRich - noon) * uSun[1] * .16 * exp(-max(0., length(s) - RADIUS) * 3.2) * (1. - disc);
  ${scenery.each('cut', 'p', fn => `back = ${fn}(back, s, p);`)}
  return back;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = place();
  vec3 f = figureLod(uv, 0.).rgb, cloth = texture(image, uv).rgb, sky, low;
  float horizon = HORIZON, up = p.y - horizon, px = 2. / uRes.y, day = smoothstep(.03, .16, dot(uPal[0], vec3(.33))), noon = day * uRich;
  vec3 back = air(p, day, sky), ground = mix(uPal[0], uPal[1] * .55, smoothstep(-.55, 0., up));
  // The water keeps some of the sky.
  ground = mix(ground, mix(uPal[0], uSky[0] * .20 * (1. - uNight) + uSky[1] * .10, exp(up * 3.4)), uRich);
  ground = mix(ground, mix(uSky[2], uSky[1], smoothstep(-.5, 0., up)) * .80, noon);
  // A scene lies in it once more, upside down and broken by the ripples.
  if (uScene > 0. && up < px) ground = mix(ground, air(vec2(p.x + (.002 - .012 * up) * sin(p.y * 70. + uTime * 1.7), 2. * horizon - p.y + .004), day, low) * mix(.62, .40, day), uScene * mix(.85, .30, smoothstep(0., .5, -up)));
  back = mix(ground, back, smoothstep(-px, px, up));
  ${scenery.floors('cut', 'p', fn => `back = ${fn}(back, s, p);`)}
  float open = max(smoothstep(-px, px, up), uFloor), below = smoothstep(-px, -px * 3., up) * (1. - uFloor);
  // A distant skyline is the sky's own colour, one step nearer, with its lamps still on.
  vec3 lamp = mix(mix(uPal[5], uPal[3], .4), hue(p.x * .3 + .5) * .7 + uPal[3] * .4, uRich);
  vec3 haze = mix(mix(sky, uPal[1] * .8 + uPal[4] * .12, .62), mix(uSky[1], uSky[2], .55) * mix(.5, .72, day), uRich);
  back = mix(back, haze, smoothstep(.10, .18, f.r) * .86 * (1. - .35 * smoothstep(.4, 0., up)) * open);
  back += lamp * f.b * .9 * open;
  // Reflection and contact shadow seat the figure on the ground.
  vec2 mirror = vec2(uv.x + .0024 * sin(p.y * 54. + uTime * 1.6), (horizon * 2. - p.y + .02) * .5 + .5);
  vec3 r = figureLod(mirror, 3.4).rgb;
  back += below * max(0., r.r - .27) * 1.37 * texture(image, mirror).rgb * .26 * exp(up * 3.2);
  // Lights stretch into long streaks on the water.
  float streak = 0.;
  vec2 still = vec2(uv.x + .0018 * sin(p.y * 46. + uTime * 1.3), mirror.y);
  for (float k = 0.; k < 9.; k++) streak += figureLod(still + vec2(0., .10 * (k / 8. - .35)), 3.4).b;
  back += below * lamp * streak * .085 * exp(up * 3.6);
  float shadow = max(0., figureLod(uv + vec2(-.008, .018), 5.).r - .27) * .82 + max(0., figureLod(uv + vec2(-.003, .007), 3.).r - .27) * .41 + figureLod(uv + vec2(0., .02), 4.).g * .8;
  back *= 1. - min(1., shadow) * .75;
  // A narrow light along the upper edge gives the cut shape thickness.
  float body = crisp(f.r), rim = body * (1. - crisp(figureLod(uv + vec2(-.0012, .0030), 0.).r));
  cloth = (cloth * 1.15 + uPal[1] * .06) * mix(.16, 1., smoothstep(.55, .98, f.r));
  // By day the sky is as bright as the cloth, so the figure stands out by depth of colour instead of light.
  float grey = dot(cloth, vec3(.2126, .7152, .0722));
  cloth = mix(cloth, max(mix(vec3(grey), hue(.45 + .20 * p.x) * (.35 + .75 * grey), .80), 0.) * .80, noon);
  vec3 col = mix(back, cloth, body) + uPal[3] * rim * .5;
  // Lit windows warm the wall and the air around them.
  float halo = figureLod(uv, 2.6).b * .30 + figureLod(uv, 4.2).b * .42 + figureLod(uv, 5.8).b * .38;
  col += lamp * halo * (1. - below) * (1. - .5 * f.b);
  o = vec4(col, 1.);
}`;
  Loom.ingredients.cut = {...silk, name: 'cut', passes: [...cloth({}, '#define CUTOUT\nuniform sampler2D uFigure;\n'), ...scenes, {name: 'cut', scale: 1, mips: true, glsl: CUT}], lens: {uBloom: 0.1, uVignette: 0.35}};

  // Tubes are drawn by SVG. Here their light falls on the cloth, wide and smooth, and colours it.
  const LIT = EDGE + scenery.glsl('lit') + scenery.painters('lit') + `
uniform sampler2D image;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 cloth = texture(image, uv).rgb, glow = vec3(0.);
  for (float k = 1.; k <= 7.; k++) glow += figureLod(uv, k).rgb * (k < 3. ? .20 : k < 5. ? .42 : .75);
  glow *= .85 + .45 * uLow;
  // Red is the main tube, which runs through the ring across the sign. Green and blue are the rest.
  vec2 p = place();
  float at = .5 + .28 * p.x + .10 * p.y;
  vec3 light = mix(uPal[2], hue(at), uRich) * glow.r + mix(uPal[4], hue(at + .42), uRich) * glow.g + mix(uPal[5], hue(at + .2), uRich) * glow.b;
  float weave = dot(cloth, vec3(.3, .5, .2));
  vec3 col = cloth * .045 + light * (.10 + 1.25 * weave) + light * light * .12, dry = col;
  // A scene stands in the dark behind the sign, and lies dimly in the floor in front of it.
  float up = p.y - HORIZON;
  vec2 q = up > 0. ? p : vec2(p.x + (.002 - .012 * up) * sin(p.y * 70. + uTime * 1.7), 2. * HORIZON - p.y);
  ${scenery.each('lit', 'q', fn => `col = ${fn}(col, s, q, light);`)}
  if (up < 0.) col = mix(dry, col, .85 * exp(up * 4.));
  ${scenery.floors('lit', 'p', fn => `col = ${fn}(col, s, p, light);`)}
  o = vec4(col, 1.);
}`;
  Loom.ingredients.lit = {...silk, name: 'lit', passes: [...cloth({scale: 0.5}), ...scenes, {name: 'lit', scale: 1, mips: true, glsl: LIT}], lens: {uBloom: 0.12, uVignette: 0.75}};

  // Flat planes, as on a travel poster: sky, bands of colour around the sun, the sun itself, ground, and the sun's path on the water.
  // `uManner` says how the bands lie: 0 rings, 1 rays that turn, 2 stripes that come in level and bend down around the sun.
  // `uPlanes` holds their colours: the sky, five bands from the sun outward, the sun, the ground and the path.
  const POSTER = EDGE + scenery.glsl('poster') + `
uniform vec3 uPlanes[9];
uniform float uManner;
` + scenery.painters('poster') + `
// Two flat colours mixed as a printer's screen or an SVG would, by eye instead of by light.
vec3 tint(vec3 under, vec3 over, float k) { return pow(mix(pow(under, vec3(1. / 2.2)), pow(over, vec3(1. / 2.2)), k), vec3(2.2)); }
void main() {
  vec2 p = place(), s = p - sunAt();
  float px = 1. / uRes.y, up = p.y - HORIZON, flow = uBars * .25, edge = RADIUS + .028 * uVoice, far = length(s);
  vec3 back = uPlanes[0], glint = mix(uPlanes[8], uPal[3], uNight);
  if (uManner < .5) for (int k = 5; k > 0; k--) back = mix(back, uPlanes[k], 1. - smoothstep(-px, px, far - edge - float(k) * (.30 + .02 * uLow * (k % 2 == 1 ? 1. : -.6))));
  else if (uManner < 1.5) {
    // Ten rays, the brightest pair opposite the darkest. Low notes make them wider.
    float turn = atan(s.y, s.x) / 6.28319 * 10. + uBars * .125, k = mod(floor(turn), 10.), ray = (abs(fract(turn) - .5) - .25 - .035 * uLow) * far * .628;
    back = mix(back, uPlanes[int(abs(k - 4.5) + .6)], 1. - smoothstep(-px, px, ray));
    back = mix(back, uPlanes[0], 1. - smoothstep(-px, px, far - edge - .07));
  } else {
    // They turn around a point below the sun, so all five are in the picture and the sun stands in front of them.
    vec2 q = s + vec2(0., .60 * edge);
    float r = q.x < 0. ? q.y : q.y < 0. ? q.x : length(q), wide = .150 + .012 * uLow, from = edge - .13;
    for (int k = 5; k > 0; k--) back = mix(back, uPlanes[k], (1. - smoothstep(-px, px, r - from - float(k) * wide)) * smoothstep(-px, px, r - from));
  }
  back = mix(back, uPlanes[6], 1. - smoothstep(-px, px, far - edge));
  if (up > -px) { ${scenery.each('poster', 'p', fn => `back = ${fn}(back, s, p);`)} }
  vec3 ground = uPlanes[7];
  // Each stroke is wide near the horizon, breaks up toward the viewer, and rocks with the water.
  for (float i = 0.; i < 6.; i++) {
    float k = (i + .7) / 6., wide = edge * (.80 - .62 * k) * (1. + .14 * sin(flow * 12.566 + i * 2.1) + .10 * uVoice), r = .006 + .0104 * k;
    vec2 d = vec2(max(0., abs(s.x - edge * .10 * k * sin(flow * 6.283 + i * 1.7)) - wide), up + .53 * (.07 + .80 * k * k) - r);
    ground = tint(ground, glint, (1. - smoothstep(-px, px, length(d) - r)) * .75 * (1. - .5 * k));
  }
  back = mix(ground, back, smoothstep(-px, px, up));
  ${scenery.floors('poster', 'p', fn => `back = ${fn}(back, s, p);`)}
  o = vec4(back, 1.);
}`;
  Loom.ingredients.poster = {name: 'poster', passes: [...scenes, {name: 'image', scale: 1, glsl: POSTER}], lens: {uFlat: 1, uExposure: 1, uBloom: 0, uVignette: 0, uGrain: 0, uVivid: 0}, states: {fresh: {}}};

  // Ink on paper. Pigments absorb light, so washes darken where they overlap, as they do on a page.
  // The sheet itself: fibre, tooth, the slow crawl of water through it, its frayed edges and the hairs of the brush.
  const PAPER = `
void main() {
  vec2 p = (gl_FragCoord.xy * 2. - uRes) / uRes.y;
  o = vec4(noise(p * vec2(260., 90.)) * .5 + noise(p * vec2(70., 210.)) * .5, fbm(p * 34.), vec2(fbm(p * 2.6 + 3.), fbm(p * 2.6 + 11.)) - .5);
}`;
  const BRISTLE = `
uniform sampler2D paper;
void main() {
  vec2 p = (gl_FragCoord.xy * 2. - uRes) / uRes.y, crawl = texelFetch(paper, ivec2(gl_FragCoord.xy), 0).ba;
  // Flying white: the brush runs out in patches, along its direction, and never evenly.
  vec2 stroke = vec2(p.x + crawl.y * .5, p.y + .05 * sin(p.x * 2.1) + crawl.x * .10);
  float hair = fbm(vec2(stroke.x * 1.3, stroke.y * 44.)) * .7 + noise(vec2(stroke.x * 5., stroke.y * 150.)) * .3;
  o = vec4(vec2(fbm(p * 13.), fbm(p * 13. + 5.)) - .5, hair, smoothstep(.46, .70, fbm(stroke * vec2(1.2, 2.6) + 31.)));
}`;
  // Every struck note throws a drop. Loud notes travel further and land larger. One column a note:
  // where it is and which way it flew, then its size, stretch, age and dye, then its seed and thread.
  const DROPS = `
uniform float uSplash;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  o = vec4(0.);
  if (at.x >= uNoteCount) return;
  vec4 n = texelFetch(uNotes, ivec2(at.x, 0), 0);
  vec2 id = texelFetch(uNotes, ivec2(at.x, 1), 0).rg;
  float a = 6.2832 * hash(vec2(id.y * 91., id.x)), far = .55 + 1.15 * hash(vec2(id.y * 37., id.x + 3.)), force = n.w * n.w;
  vec2 dir = vec2(cos(a) * 1.35, sin(a) * .8);
  if (at.y == 0) o = vec4(dir * far * (.75 + .25 * (1. - exp(-n.x * 22.))) + vec2(0., -.05), normalize(dir));
  if (at.y == 1) o = vec4((.006 + .034 * force * hash(vec2(id.y * 13., 7.))) * (1. - exp(-n.x * 16.)) * uSplash, 1. + 2.6 * force * hash(vec2(id.y * 57., 1.)), 1. - smoothstep(2.2, 5.5, n.x), step(.72, hash(vec2(id.y * 23., 5.))));
  if (at.y == 2) o = vec4(id.y, id.x, 0., 0.);
}`;
  const INK = EDGE + scenery.glsl('ink') + scenery.painters('ink') + `
uniform sampler2D paper, bristle, drops;
uniform float uBleed, uDry;
vec3 absorb(vec3 pigment) { return -log(clamp(pigment, .012, .97)); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = (gl_FragCoord.xy * 2. - uRes) / uRes.y;
  vec4 sheet = texelFetch(paper, ivec2(gl_FragCoord.xy), 0), hairs = texelFetch(bristle, ivec2(gl_FragCoord.xy), 0);
  float fibre = sheet.r, tooth = sheet.g;
  vec2 crawl = sheet.ba, fray = hairs.rg;
  vec2 drift = (crawl * .030 + fray * .010) * uBleed;
  vec3 near = figureLod(uv + drift * .5, 1.).rgb, mid = figureLod(uv + drift, 3.).rgb, far = figureLod(uv + drift * 2.6, 6.).rgb;
  // A quarter of red is a distant shape: one pale wash that thins into mist toward the ground.
  float edge = textureLod(uFigure, uv + drift * .6, 0.).r, distant = smoothstep(.10, .17, edge + (tooth - .5) * .05) * (1. - smoothstep(.29, .40, edge)) * (.10 + .34 * smoothstep(-.47, .05, p.y));
  mid.r = max(0., mid.r - .27) / .73;
  far.r = max(0., far.r - .20) / .80;
  float cloud = fbm(p * 1.5 + vec2(uTime * .012, 0.)), grain = tooth - .5;
  // Three waters: a pale bloom beyond the edge, the wash itself, and a dark tide line where it dried.
  float bloom = smoothstep(.10, .62, far.r + (cloud - .5) * .55) * .15 * uBleed;
  float wash = smoothstep(.24, .46, mid.r + grain * .34);
  float tide = wash * (1. - smoothstep(.45, .92, mid.r + grain * .2));
  float load = mix(.42, 2.9, smoothstep(.30, .66, cloud + .16 * (tooth - .5) - .10 * p.y + .10 * uLow));
  float dry = smoothstep(.40, .60, hairs.b) * hairs.a * uDry;
  float haze = distant * (.7 + .6 * cloud), ink = haze + bloom + wash * load * (1. - .94 * dry) + tide * .55;
  float brush = smoothstep(.16, .60, near.b + grain * .55);
  float drawn = brush * 1.7 * (1. - .55 * dry);
  float seal = smoothstep(.34, .56, mid.g + grain * .25);
  ink *= 1. - .93 * seal;
  drawn *= 1. - .93 * seal;
  vec3 thrown = vec3(0.);
  float colour = seal * (1.1 + .7 * cloud) + bloom * .35;
  for (int i = 0; i < min(uNoteCount, 44); i++) {
    vec4 place = texelFetch(drops, ivec2(i, 0), 0), size = texelFetch(drops, ivec2(i, 1), 0);
    vec2 d = p - place.xy, axis = place.zw;
    float r = size.x;
    if (size.z <= 0. || dot(d, d) > r * r * 81.) continue;   // Nothing of a drop lands further out than nine times its radius.
    vec2 id = texelFetch(drops, ivec2(i, 2), 0).rg;
    float len = dot(d, axis), side = dot(d, vec2(-axis.y, axis.x));
    float drop = length(vec2(len / size.y, side * (1. + .5 * step(0., len)))) + fray.x * r * 2.4;
    float hit = 1. - smoothstep(r * .80, r, drop), satellites = 0.;
    for (float k = 1.; k < 4.; k++) {
      vec2 q = d - axis * r * (1.8 + 1.7 * k) - vec2(-axis.y, axis.x) * r * (hash(vec2(id.x, k)) - .5) * 3.;
      satellites += 1. - smoothstep(r * .16, r * .24, length(q) * (1. + .5 * k));
    }
    float splash = (hit * 1.7 + satellites) * size.z;
    drawn += splash * (1. - size.w) * (1. - uRich);
    colour += splash * .9 * size.w * (1. - uRich);
    if (uRich > 0. && splash > 0.) thrown += absorb(hue(id.y / uThreads)) * splash * uRich;
  }
  vec3 page = mix(uPal[3], vec3(.93, .91, .87), .45) * (.90 + .07 * fibre + .05 * tooth) * (1. - .10 * dot(p, p) * .3);
  // With a ring of hues the black wash becomes many inks, running into each other where the paper is wet.
  vec3 black = absorb(mix(uPal[0], vec3(.02), .4)), wet = hue(.5 + .22 * p.x + .14 * p.y + .80 * (cloud - .5) + .22 * crawl.x);
  // Watercolour is a film over white paper: it gathers in the pools and never blocks the light completely.
  ink = mix(ink, 1.15 * pow(max(ink, 0.), .62), uRich);
  vec3 wash_ = mix(black * .62, -log(clamp(mix(wet, vec3(dot(wet, vec3(.33))), .10) + .035, .05, .98)) * .60, uRich), dots = mix(absorb(uPal[2]) * 1.1, absorb(hue(.5 + .3 * p.x + .42)) * 1.1, uRich);
  // A scene is washed in first and bleeds a little. The paper stays bare along the edge of the figure, as a painter leaves it.
  vec3 land = vec3(0.);
  vec2 q = p + drift * 1.4 + fray * .006;
  ${scenery.each('ink', 'q', fn => `land += ${fn}(s, q, cloud, wash_);`)}
  land *= smoothstep(-.012, .012, p.y - HORIZON + crawl.x * .05);
  ${scenery.floors('ink', 'q', fn => `land += ${fn}(s, q, cloud, wash_);`)}
  land *= (1. - smoothstep(.03, .30, mid.r)) * (1. - .8 * smoothstep(.05, .5, near.b));
  vec3 col = page * exp(-land - wash_ * max(ink, 0.) - black * .62 * max(drawn, 0.) - dots * max(colour, 0.) - thrown);
  o = vec4(col, 1.);
}`;
  Loom.ingredients.ink = {
    name: 'ink',
    passes: [
      {name: 'paper', scale: 1, still: true, glsl: PAPER},
      {name: 'bristle', scale: 1, still: true, glsl: BRISTLE},
      {name: 'drops', size: [44, 3], precise: true, glsl: DROPS},
      ...scenes,
      {name: 'image', scale: 1, glsl: INK},
    ],
    lens: {uFlat: 1, uExposure: 1, uBloom: 0, uVignette: 0.08, uGrain: 0.012},
    states: {wet: {uBleed: 1, uSplash: 1, uDry: 0.75}, dry: {uBleed: 0.45, uDry: 1}, flood: {uBleed: 1.7, uDry: 0.3, uSplash: 1.4}},
  };

  // A two-plate print. Paper, a sun, and one second colour laid down as fine grain, a hair out of register.
  // `uManner` says what the tone is made of: 0 grain, 1 engraved lines, 2 the dots of a printer's screen.
  // Red is the figure's volumes, green what is hollow or in shade, blue a distant shape. The lines themselves are SVG.
  const PRINT = EDGE + scenery.glsl('print') + `
uniform float uManner;
float sand, soft = .10;
// Grain gets denser instead of darker, so a shadow is always clean colour on clean paper.
float grains(float density) { return smoothstep(sand - soft, sand + soft, density * 1.12 - .06); }
` + scenery.painters('print') + `
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = (gl_FragCoord.xy * 2. - uRes) / uRes.y, dot_ = gl_FragCoord.xy / max(1., uRes.y / 1000.);
  // Specks are round and lie at no angle, so no pixel grid shows however large the picture is.
  sand = clamp((noise(mat2(.87, .49, -.49, .87) * dot_ * .78) - .5) * 1.35 + .5, 0., 1.) * .68 + .32 * hash(gl_FragCoord.xy);
  float px = 2. / uRes.y;
  if (uManner > 1.5) { vec2 cell = fract(mat2(.87, .49, -.49, .87) * p * 46.) - .5; sand = 2. * dot(cell, cell); soft = 74. * px; }
  else if (uManner > .5) { sand = abs(fract(dot(p, vec2(.34, .94)) * 74. + .8 * noise(p * 5.)) - .5) * 2.; soft = 100. * px; }
  float horizon = HORIZON, up = p.y - horizon, flow = uTime * .5, day = smoothstep(.03, .16, dot(uPal[0], vec3(.33)));
  float fibre = noise(p * vec2(240., 80.)) * .5 + noise(p * vec2(60., 190.)) * .5;
  vec3 paper = mix(uPal[3], vec3(1.), .45) * (.955 + .05 * fibre);
  vec3 low = mix(uPal[2], uSun[1], uRich), high = mix(mix(uPal[2], uPal[3], .55), uSun[0], uRich);
  // Second plate: a slow run of neighbouring hues, taken from across the ring so it always answers the sun.
  vec3 plate = mix(mix(uPal[4], uPal[2], .15), hue(.47 + .11 * p.x + .05 * p.y), uRich);
  vec3 col = paper;
  // The sun warms the air above the horizon.
  col = mix(col, low, .06 + .10 * exp(-max(up, 0.) * 2.6));
  col = mix(col, mix(low, paper, .25), step(0., up) * grains(.42 * exp(-max(up, 0.) * 3.4)) * .55);
  vec2 s = p - sunAt();
  float edge = RADIUS + .02 * uVoice + .0022 * (noise(s * 34.) - .5), disc = 1. - smoothstep(-px, px, length(s) - edge);
  vec3 sun = mix(high, low, grains(smoothstep(.70, -.62, s.y + .10 * s.x)));
  col = mix(col, sun, disc);
  if (up > 0.) { ${scenery.each('print', 'p', fn => `col = ${fn}(col, s, p, paper, plate);`)} }
  // Water: the sun's path in tapering strokes, and the figure lying in it as broken lines.
  if (up < 0.) {
    float depth = -up / .53;
    col = mix(paper, low, .045 * (1. - depth));
    vec2 mirror = vec2(uv.x + (.0012 + .006 * depth) * sin(depth * 38. - flow * 2.), (horizon * 2. - p.y + .015) * .5 + .5);
    float rows = pow(depth, .62) * 21., thin = abs(fract(rows) - .5) * 2., seen = smoothstep(.10, .75, figureLod(mirror, 3.2).r);
    vec2 q = vec2(p.x + (.0024 + .012 * depth) * sin(depth * 38. - flow * 2.), 2. * horizon - p.y);
    ${scenery.each('print', 'q', () => 'seen = max(seen, s.cover * (1. - .8 * s.deep) * (1. - .8 * s.light) * .8);')}
    seen *= 1. - smoothstep(.10, .80, depth);
    col *= mix(vec3(1.), mix(plate, uInk[0], uNight * .55 * (1. - day)), smoothstep(0., .22, seen * .62 - thin) * .70 * smoothstep(sand - .5, sand + .1, .85));
    for (float i = 0.; i < 7.; i++) {
      float k = (i + .6) / 7., y = .06 + .84 * k * k, wide = edge * (.86 - .66 * k) * (1. + .13 * sin(flow * 3. + i * 2.1) + .10 * uVoice);
      float x = (s.x + edge * .08 * k * sin(flow * 1.7 + i * 1.7)) / wide, taper = 1. - x * x;
      float gap = abs(depth - y + .004 * sin(x * 5. + i)) - (.008 + .013 * k) * max(taper, 0.) * (.8 + .4 * noise(vec2(x * 9., i * 7.)));
      col = mix(col, mix(mix(low, high, .25), plate, uNight * .5), (1. - smoothstep(-px * 1.9, px * 1.9, gap)) * step(0., taper) * (.92 - .35 * k) * (.55 + .45 * grains(.9 - .3 * k)));
    }
  }
  ${scenery.floors('print', 'p', fn => `col = ${fn}(col, s, p, paper, plate);`)}
  // Below the horizon only the lines of a figure go on, unless a scene has a floor for it to stand on.
  float stands = up < 0. ? uFloor : 1.;
  // A distant shape is a pale overprint that dissolves into mist before it reaches the ground.
  float far = figureLod(uv, 0.).b, mist = smoothstep(-.02, .62, up);
  col *= mix(vec3(1.), mix(plate, vec3(1.), .30), crisp(far) * grains(.10 + .62 * mist) * .80 * stands);
  // The figure is cut out of everything behind it.
  vec3 f = figureLod(uv, 0.).rgb;
  float body = crisp(f.r) * stands;
  col = mix(col, mix(paper, low, .035), body);
  // Its shadow side lies away from the sun: wherever a step away from the light would leave the figure.
  vec2 off = vec2(-3.2, -2.4) / 720. * vec2(uRes.y / uRes.x, 1.), away = vec2(-.58, -.81) * vec2(uRes.y / uRes.x, 1.);
  float inside = crisp(figureLod(uv - off, 0.).r);
  float shade = 1. - (.50 * figureLod(uv - off + away * .030, 4.).r + .50 * figureLod(uv - off + away * .075, 5.4).r);
  float tone = clamp(.07 + 1.05 * shade * shade + .42 * figureLod(uv - off, 0.).g * (.7 + .5 * smoothstep(-.4, .5, p.y)), 0., .94);
  col *= mix(vec3(1.), plate, inside * grains(tone) * stands);
  o = vec4(col, 1.);
}`;
  Loom.ingredients.print = {
    name: 'print',
    passes: [...scenes, {name: 'image', scale: 1, glsl: PRINT}],
    lens: {uFlat: 1, uExposure: 1, uBloom: 0, uVignette: 0.05, uGrain: 0.006},
    states: {fresh: {}},
  };

  // A leaded window with the sun behind it. Every piece of glass has one colour, streaks of its own and a part of the song that
  // lights it, and black lead holds the pieces. `uManner` says how the sky is cut: 0 rays and rings around the sun, 1 scales, 2 a lattice.
  // The figure comes from its raster in the colours of its glass, with its lead in it. Pure black there is no figure.
  const LEADED = EDGE + scenery.glsl('leaded') + `
uniform float uManner, uShore;
const float LEAD = .0052;
// A scene that lays lead of its own puts the distance to it here, and how far it does without the lead of the sky.
float ownLead = 1., ownCut = 0.;
// Less light in a piece of glass. Yellow and orange turn to mud when they darken, so they keep most of theirs.
vec3 dim(vec3 c, float k) {
  float top = max(c.r, c.g), gold = smoothstep(.22, .50, min(c.r, c.g) / max(top, 1e-3)) * (1. - smoothstep(.36, .80, c.b / max(top, 1e-3))) * uRich;
  c.b *= 1. - .45 * gold;
  return c * mix(k, max(mix(1.08, k, .22), .55 / max(top, .3)), gold);
}
// Two lines of lead run into each other where they meet, as solder does.
float meet(float a, float b) { float h = max(.012 - abs(a - b), 0.) / .012; return min(a, b) - h * h * .003; }
// The piece at \`p\`: its middle, a number of its own and how far the nearest lead is.
void cut(vec2 p, out vec2 q, out vec2 id, out float d) {
  p += .010 * (vec2(noise(p * 3.1), noise(p * 3.1 + 40.)) - .5);
  if (uManner < .5) {
    vec2 s = p - sunAt();
    float r = length(s), ring = max(uFloor > .5 ? -5. : 0., log(max(r, 1e-3) / RADIUS) / .30), k = floor(ring), a = atan(s.y, s.x) / 6.2832;
    float inner = RADIUS * exp(k * .30), outer = inner * exp(.30), many = 26.;
    // A moon is one piece. In a street there is none, and the rings go on inward.
    if (r < RADIUS * (uFloor > .5 ? .24 : 1.)) { q = sunAt(); id = vec2(0.); d = RADIUS - r; return; }
    float turn = a * many + .5 * mod(k, 2.) + .13 * sin(k * 5.), j = floor(turn), f = fract(turn);
    float mid = sqrt(inner * outer), at = (j + .5 - .5 * mod(k, 2.) - .13 * sin(k * 5.)) / many * 6.2832;
    q = sunAt() + mid * vec2(cos(at), sin(at)); id = vec2(k + 6., mod(j, many));
    d = meet(min(r - inner, outer - r), min(f, 1. - f) / many * 6.2832 * r);
  } else if (uManner < 1.5) {
    // Scales hang from above, and each one lies over the two behind it.
    const float R = .185;
    float front = 1.; d = 1.; q = p; id = vec2(0.);
    float row = floor((p.y - HORIZON) / (R * .5));
    for (float j = -2.; j < 2.; j++) {
      float y = row + j, x = floor(p.x / (2. * R) - .5 * mod(y, 2.) + .5);
      vec2 c = vec2((x + .5 * mod(y, 2.)) * 2. * R, HORIZON + y * R * .5);
      float away = R - length(p - c);
      if (away > 0.) {
        float eye = abs(away - R * .44);
        d = min(d, min(away, eye)); q = c + vec2(0., .5 * R); id = vec2(x + 40., y * 2. + step(R * .44, away) + 3.);
        return;
      }
      d = min(d, -away);
    }
  } else {
    // Tall panes of unequal width, each cut across at heights of its own, and now and then corner to corner.
    float x = p.x / .21 + 20., i = floor(x), jog = .30 * (hash(vec2(i, 1.)) - .5), next = 1. + .30 * (hash(vec2(i + 1., 1.)) - .5);
    float f = x - i; if (f < jog) { i -= 1.; f += 1.; next = 1. + jog; jog = .30 * (hash(vec2(i, 1.)) - .5); } else if (f > next) { i += 1.; f -= 1.; jog = next - 1.; next = 1. + .30 * (hash(vec2(i + 1., 1.)) - .5); }
    float tall = .20 + .26 * hash(vec2(i, 5.)), y = (p.y - HORIZON) / tall + 9. + hash(vec2(i, 8.)), j = floor(y), g = y - j, u = (f - jog) / (next - jog);
    q = vec2((i - 20. + .5 * (jog + next)) * .21, HORIZON + (j + .5 - 9. - hash(vec2(i, 8.))) * tall); id = vec2(i, j + 60. * i);
    float side = min(f - jog, next - f) * .21;
    d = meet(side, min(g, 1. - g) * tall);
    if (hash(id + 2.) > .62) { float slope = hash(id) > .5 ? u : 1. - u, c = (g - slope) * tall * .70; id += step(0., c) * .37; d = meet(d, abs(c)); }
    else if (hash(id + 4.) > .55) { float strip = abs(u - .5) * .21 - .022; id += step(strip, 0.) * .53; d = min(d, abs(strip)); }
  }
}
// Streaks, waves and seeds in a sheet of glass. Where it is thick its colour is deeper.
vec3 sheet(vec3 tint, vec2 p, vec2 id) {
  float a = 6.2832 * hash(id + 13.), c = cos(a), s = sin(a);
  vec2 v = mat2(c, -s, s, c) * p;
  float streak = fbm(v * vec2(1.6, 9.) + id * 3.7), wave = noise(v * vec2(14., 38.) + 9.), seed = smoothstep(.80, .90, noise(p * 90. + id)) * noise(p * 23.);
  tint = clamp(tint, .004, 1.6);
  return dim(pow(tint, vec3(1.50 - .95 * streak)), .62 + .62 * streak + .20 * wave) + tint * seed * .35;
}
// How far the edge of something in a scene is, as lead: where it covers the sky, and where one thing stands before another.
float edges(sampler2D from, vec2 p) {
  vec2 e = vec2(LEAD * .62, 0.), k = uRes.y / uRes * .5;
  vec4 a = texture(from, (p + e.xy) * k + .5) - texture(from, (p - e.xy) * k + .5), b = texture(from, (p + e.yx) * k + .5) - texture(from, (p - e.yx) * k + .5);
  return smoothstep(.16, .34, length(vec4(a.ga * vec2(1., 2.), b.ga * vec2(1., 2.))));
}
` + scenery.painters('leaded') + `
vec3 above(vec2 p, out float d, out vec2 id, out float drawn) {
  vec2 q; cut(p, q, id, d); drawn = 0.;
  vec2 s = p - sunAt();
  float up = q.y - HORIZON, rim = length(s) - RADIUS - .012 * uVoice, inside = step(rim, 0.), part = floor(hash(id + 3.) * uThreads), level = swell(part, .04);
  vec3 sky = mix(mix(uPal[2] * .9, uPal[1] * 1.6, smoothstep(0., 1.2, up)), mix(mix(uSky[0], uSky[1], smoothstep(0., .62, up)), uSky[2], smoothstep(.38, 1.32, up)) * 1.35, uRich);
  vec3 own = mix(mix(uPal[2], uPal[4], hash(id + 1.)), hue(part / uThreads), uRich);
  // Most of the sky keeps to its own colours. One piece in four has that of the part which lights it.
  vec3 back = dim(mix(sky, own, .10 + .90 * step(.70, hash(id + 9.))), .50 + .55 * hash(id + 5.) + .95 * level);
  vec3 sun = mix(mix(uPal[3], uPal[5], .4), mix(uSun[1], uSun[0], smoothstep(-.6, .66, s.y + .16 * (hash(id + 21.) - .5))), uRich);
  // The sun is a rosette when the sky is cut around it. Otherwise the cut of the sky goes through it.
  if (uManner < .5 && uNight < .5 && rim < 0.) {
    float r = length(s) / RADIUS, turn = atan(s.y, s.x) / 6.2832 * 16. + 16. + (r > .66 ? .5 : 0.), f = fract(turn), k = r < .30 ? 0. : r < .66 ? 1. : 2.;
    id = vec2(300. + k, k > 0. ? mod(floor(turn), 16.) : 0.);
    d = min(abs(r - .30), abs(r - .66)) * RADIUS;
    if (k > 0.) d = meet(d, min(f, 1. - f) / 16. * 6.2832 * r * RADIUS);
  }
  sun *= .86 + .30 * hash(id + 7.);
  back = mix(back, sun, inside * (1. - uNight));
  d = mix(meet(d, abs(rim)), d, uNight);
  ${scenery.each('leaded', 'p', (fn, from) => `back = ${fn}(back, s, p, q); drawn = max(drawn, edges(${from}, p));`)}
  ${scenery.floors('leaded', 'p', fn => `back = ${fn}(back, s, p, q);`)}
  d = min(mix(d, 1., ownCut), ownLead);
  return back;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes, p = place(), id;
  float shore = HORIZON + uShore, up = p.y - shore, px = 1.2 / uRes.y, d, drawn;
  vec3 col;
  if (up > 0.) { col = above(p, d, id, drawn); d = min(d, up); }
  else {
    // Water lies in long lenses, wider toward the viewer. Each piece has the colour of what stands above it.
    float many = 8. + 7. * uShore, depth = -up / (.53 + uShore), bend = depth + .020 * sin(p.x * 4.1 + depth * 5.) * depth + .010 * sin(p.x * 9.7 + 2.), rows = pow(max(bend, 1e-4), .66) * many, row = floor(rows), g = fract(rows);
    float wide = .16 + .085 * row, shift = hash(vec2(row, 3.)), x = (p.x + .05 * sin(depth * 21. + row)) / wide + shift + 30., i = floor(x), f = fract(x);
    float lens = pow(sin(3.1416 * f), .30), deep = min(g, 1. - g) * 1.12 / many * pow(max(bend, 1e-3), .34) / .66 * (.53 + uShore);
    id = vec2(i, row + 200.); d = meet(deep, min(f, 1. - f) * wide * 1.1);
    float middle = pow((row + .5) / many, 1. / .66), sway = .020 * sin(uTime * .9 + 6.28 * hash(id));
    vec2 q = vec2((i + .5 - shift - 30.) * wide, shore + middle * (.53 + uShore)), other; float far, no;
    col = above(vec2(q.x + sway, q.y + .02), far, other, no);
    ownLead = 1.;
    if (uSea > 0. && 2. * shore - q.y > HORIZON) { Scene s = sceneAt(seaScene, vec2(q.x, 2. * shore - q.y), uSea); col = mix(col, mix(uPal[3], uSun[0], uRich), clamp(s.light * .55, 0., .8)); }
    vec3 seen = figureLod(vec2((q.x + sway) * uRes.y / uRes.x, 2. * HORIZON - 2. * shore + q.y + .03) * .5 + .5, 3.2).rgb * step(2. * shore - q.y, HORIZON);
    float stands = smoothstep(.02, .16, max(seen.r, max(seen.g, seen.b)));
    col = mix(col, pow(seen, vec3(2.2)) * 1.9, stands * .85);
    col = dim(mix(col, mix(uPal[1], uSky[2], uRich) * .7, .20), mix(.86, .50, depth) * (.72 + .5 * hash(id + 5.)));
    d = min(d, -up); drawn = 0.;
  }
  col = sheet(col, p, id);
  // The figure, in glass of its own.
  vec3 f = figureLod(uv, 0.).rgb;
  float here = smoothstep(.006, .034, max(f.r, max(f.g, f.b))), metal = max(1. - smoothstep(LEAD * .5 - px, LEAD * .5 + px, d), drawn);
  // Dust and old paint gather along the lead.
  col *= mix(.45, 1., smoothstep(0., .040, d));
  vec3 own = pow(f, vec3(2.2)), glass = sheet(own * 1.30, p * 1.25, vec2(4., 2.));
  float black = 1. - smoothstep(.0035, .012, max(own.r, max(own.g, own.b)));
  col = mix(col, glass, here);
  metal = mix(metal, black, here);
  // The sun stands behind the window, and the kick lets more of it in.
  float away = length(p - sunAt());
  col *= (.80 + .62 * exp(-away * 1.15) * (1. - .55 * uNight)) * (1. + .34 * uLow);
  // Lead is round, so it catches a little of the room.
  vec3 came = vec3(.010, .009, .012) * (1. + .8 * noise(p * 60.));
  o = vec4(mix(col, came, metal), 1.);
}`;
  Loom.ingredients.leaded = {name: 'leaded', passes: [...scenes, {name: 'image', scale: 1, mips: true, glsl: LEADED}], lens: {uExposure: 1.18, uBloom: 0.24, uVignette: 0.34, uGrain: 0.010, uVivid: 0.10}, states: {fresh: {}}};
};
Loom.scenery.settle();

// ---- forms/_people.js
// Who lives behind the windows, cut in black paper: people seen close, from the waist up, and the things they keep.
// Each fills a window 104 wide and 78 high and is cut off by the sill at y = 0, the way a neighbour is.
// `w` sways in time, `s` is how hard the part was just struck.
Loom.people = (function () {
  const {n, circle, box, bar, blob, bust, cut, ribbon, leaf} = Loom.pen;
  const disc = (x, y, r, q = r) => Array.from({length: 10}, (_, i) => [x + r * Math.cos(i * Math.PI / 5), y + q * Math.sin(i * Math.PI / 5)]);

  // A head in profile, standing on the base of its neck. `face` is 1 when it looks right.
  const PROFILE = [[4.4, 3], [3.6, -2], [4.6, -4.4], [8.6, -4.6], [9.4, -6.2], [8.7, -7.6], [9.7, -8.8], [9.1, -10.2], [11.8, -11.8], [9.4, -15], [9.2, -18.4], [7.4, -21.6], [1.6, -24], [-5, -21.8], [-7.4, -16], [-5.8, -10], [-4.8, -4], [-6, 3]];
  const CAP = [[9, -19.4], [6.6, -24], [0, -26.4], [-6.4, -24], [-9, -17.4], [-7.4, -9.4], [-4, -11], [-1.6, -16.4], [4, -19.4]];
  const HAIR = {
    short: [CAP],
    bun: [CAP, disc(-10.4, -22.6, 4.4)],
    bob: [[[9.4, -19.6], [6, -25.4], [-1, -27], [-8, -24], [-11, -16], [-11, -6], [-7, -3], [-3, -5], [-1.4, -12], [1, -18]]],
    curls: [disc(-2.4, -19, 11, 10.4), disc(-9.4, -13, 5.4), disc(4.4, -24.6, 5)],
    hat: [CAP, [[-13, -18.6], [-3, -20.4], [8, -20.6], [16, -18.4], [15.6, -20.6], [8.6, -22.8], [7.4, -29.6], [1, -31], [-6.4, -30], [-8.4, -22.2], [-13.4, -20.4]]],
    long: [[[9, -19.6], [5.6, -25.4], [-2, -26.8], [-8.6, -23], [-10.6, -14], [-13.4, -4], [-14.4, 7], [-9, 9], [-5, 2], [-3, -8], [0, -17]]],
  };
  function head(x, y, {hair = 'short', face = 1, tilt = 0, size = 0.8} = {}) {
    const c = Math.cos(tilt), s = Math.sin(tilt), put = ([u, v]) => [x + face * size * (c * u - s * v), y + size * (s * u + c * v)];
    return [PROFILE, ...HAIR[hair]].map(shape => blob(shape.map(put))).join('');
  }
  // An arm from the shoulder over the elbow to the hand, with the hand itself as the last thickening.
  const arm = (a, b, c, thick = 7) => ribbon([a, b, c, [c[0] + (c[0] - b[0]) * 0.20, c[1] + (c[1] - b[1]) * 0.20]], [thick, thick * 0.80, thick * 0.50, thick * 0.54]);
  const glass = (x, y) => `M${n(x - 3)} ${n(y - 12)}H${n(x + 3)}L${n(x + 2)} ${n(y - 6)}Q${n(x)} ${n(y - 4)} ${n(x - 2)} ${n(y - 6)}Z` + bar(x, y - 5, x, y, 0.5) + box(x - 2.4, y - 0.8, 4.8, 0.8);

  return {
    // Arms over her head, weight going from hip to hip.
    dancer(w, s) {
      const k = Math.sin(w), hip = 5 * k, chest = -3.4 * k, up = 3 * s;
      return bust([[hip + 16, 0], [hip + 13.4, -9], [hip * 0.4 + 6.4, -21], [chest + 8.8, -32], [chest + 9.4, -39], [chest + 3, -42.4], [chest - 3, -42.4], [chest - 9.4, -39], [chest - 8.6, -32], [hip * 0.4 - 6.4, -21], [hip - 13.4, -9], [hip - 16, 0]])
        + arm([chest + 7.6, -38.6], [chest + 18 + 2 * k, -52 - up], [chest + 7 + 5 * k, -69 - up], 5.4) + arm([chest - 7.6, -38.6], [chest - 19 + 2 * k, -47 - up], [chest - 12 + 6 * k, -65 - up], 5.4)
        + head(chest + 0.6, -42, {hair: 'long', face: k > 0 ? 1 : -1, tilt: -0.10 * Math.abs(k), size: 0.72});
    },
    // Two people who have been dancing for so long that they have almost stopped.
    couple(w) {
      const k = 2.6 * Math.sin(w / 2), x = k * 0.5;
      return bust([[x - 2, 0], [x - 3, -16], [k - 4, -30], [k - 5, -38], [k - 11, -45], [k - 19, -40], [k - 24, -26], [x - 24, -10], [x - 23, 0]])
        + bust([[x + 25, 0], [x + 21, -10], [x + 15, -21], [k + 19, -32], [k + 16, -38.6], [k + 9, -40], [k + 4, -34], [x + 5, -20], [x + 1, -8], [x - 1, 0]])
        + arm([k - 13, -40], [k + 1, -27], [k + 18, -25], 7) + arm([k + 11, -36.6], [k - 1, -39.6], [k - 15, -45], 5)
        + head(k - 9, -44, {tilt: 0.16, size: 0.80}) + head(k + 9.4, -39, {hair: 'bun', face: -1, tilt: -0.06, size: 0.74});
    },
    // She sits with her back to the room. Only the ears and the tail are listening.
    cat(w, s) {
      const k = Math.sin(w * 0.5), ear = 1.6 * s;
      return bust([[17, 0], [20, -10], [15, -26], [8, -37], [0, -40], [-8, -37], [-15, -26], [-20, -10], [-17, 0]])
        + blob([[13 + k, -45], [10.4 + k, -52], [k, -54.4], [k - 10.4, -52], [k - 13, -45], [k - 9, -37.6], [k, -36], [k + 9, -37.6]])
        + [1, -1].map(side => bust([[k + side * 12.6, -46], [k + side * 12.4, -54], [k + side * 10.6, -60.4 - ear], [k + side * 6.4, -57], [k + side * 2, -53]])).join('')
        + ribbon([[14, -4], [27, -3.4], [36, -9], [37 + 2 * k, -20 - 4 * s], [31 + 4 * k, -28 - 6 * s]], [7, 6, 5.4, 4.6, 3.4]);
    },
    // The horn opens a little with every note.
    gramophone(w, s) {
      const k = 2.4 * s, flare = [[-12, -53.4], [3, -56], [12 + k, -64], [18 + k, -75 - k * 0.6], [28 + k, -71 - k], [30.6 + k, -61], [36.4 + k, -53], [32 + k, -43 + k * 0.4], [29 + k, -33 + k * 0.4], [19 + k, -31 + k * 0.6], [10, -41], [0, -45], [-12, -46.4]];
      return box(-34, -15, 62, 15) + box(-37, -17.4, 68, 3) + box(-24, -29, 42, 10) + box(-27, -20.4, 48, 3.4) + ribbon([[-20, -30.4], [-3, -31.4], [14, -30.4]], [1.6, 2.6, 1.6])
        + ribbon([[-14, -30], [-20.6, -36], [-19, -45], [-8, -49.8]], [2.6, 3.4, 5, 7]) + bust(flare)
        + circle(-24.6, -25, 1.6) + bar(-24, -25, -31, -25, 0.8) + bar(-31, -25, -31, -21, 0.8);
    },
    // The horn goes up when the note is loud.
    trumpeter(w, s) {
      const a = -0.12 - 0.20 * s + 0.05 * Math.sin(w), at = (u, v) => [-7 + u * Math.cos(a) - v * Math.sin(a), -50 + u * Math.sin(a) + v * Math.cos(a)];
      return bust([[-4, 0], [-6, -14], [-7, -28], [-10, -39], [-18, -43], [-27, -38], [-33, -24], [-33, -8], [-32, 0]])
        + head(-17, -42, {hair: 'hat', tilt: a - 0.06, size: 0.78})
        + bar(...at(0, 0), ...at(34, 0), 1.1) + bar(...at(11, 4.6), ...at(29, 4.6), 1) + [15, 19, 23].map(u => bar(...at(u, -4), ...at(u, 6), 1.3)).join('') + bust([at(28, -1.2), at(36, -2), at(42, -4.4), at(46, -9), at(47.4, 0), at(46, 9), at(42, 4.4), at(36, 2), at(28, 1.2)])
        + arm([-20, -37], [-8, -23], at(18, 5), 7.4) + arm([-15, -38], [4, -30], at(23, 5), 6);
    },
    pianist(w, s) {
      const k = Math.sin(w), lean = 2.4 * k;
      return `M-52 0V-50Q-52 -52 -50 -52H-31Q-29 -52 -29 -50V-27H-11V-19.6H-15V0Z` + cut([[-31, -49], [-21.6, -30], [-19.6, -30.6], [-29, -51]]) + ribbon([[-44, -52], [-44, -62]], [1, 1]) + blob([[-52, -60], [-48, -69], [-40, -69], [-36, -60]])
        + bust([[36, 0], [33, -14], [lean + 27, -30], [lean + 21, -39.6], [lean + 13, -42], [lean + 7, -36], [lean + 10, -22], [15, -8], [14, 0]])
        + arm([lean + 13, -36.6], [1, -25], [-15, -29.4 - 7 * s], 6.6) + head(lean + 13, -41, {face: -1, hair: 'bob', tilt: 0.12 + 0.10 * k, size: 0.78});
    },
    bassist(w, s) {
      const k = Math.sin(w), bow = 7 * Math.sin(w * 2);
      return bust([[-5, 0], [-8, -16], [-6, -30], [-10, -41], [-19, -44], [-28, -38], [-32, -20], [-31, 0]])
        + bust([[34, 0], [33.4, -7], [27.4, -14], [30, -22], [26.6, -31], [18, -36], [10.4, -34.6], [6.6, -27], [9, -19], [4, -11], [2, 0]])
        + ribbon([[18, -33], [13.4, -52], [9, -70]], [4.6, 3.8, 3]) + circle(8.4, -72, 3.2) + bar(3.6, -68, 13.6, -70.6, 0.8) + bar(4.6, -64, 14.6, -66.6, 0.8)
        + arm([-15, -39], [-3, -45], [13, -54 + 4 * k], 6.4) + arm([-20, -37], [-10, -19], [8 + bow, -18], 7) + bar(-8 + bow, -14, 44 + bow, -21, 0.8)
        + head(-18, -43, {tilt: 0.14 + 0.06 * k, size: 0.78});
    },
    violinist(w, s) {
      const k = Math.sin(w), bow = 9 * Math.sin(w * 2), a = -0.42, on = (u, v = 0) => [u * Math.cos(a) - v * Math.sin(a), -47 + u * Math.sin(a) + v * Math.cos(a)];
      return bust([[14, 0], [9, -13], [4, -23], [6, -33], [2, -40.6], [-7, -42], [-15, -37], [-15, -24], [-12, -12], [-20, 0]])
        + blob([on(1, -4), on(8, -5), on(12, -3), on(17, -4.4), on(21, 0), on(17, 4.4), on(12, 3), on(8, 5), on(1, 4)]) + bar(...on(18), ...on(38), 1.2) + circle(...on(39), 1.8)
        + arm([-2, -37], [16, -36], on(34, 3), 5.6) + arm([-10, -37], [-3, -22 + 0.3 * bow], [18 + bow * 0.5, -34 - bow * 0.7], 6)
        + bar(20 + bow * 0.5, -35 - bow * 0.7, 6 + bow * 0.4, -72 - bow * 0.3, 0.7) + head(-5, -41, {hair: 'bun', tilt: 0.20 + 0.05 * k, size: 0.76});
    },
    // A wing chair, a book, and a lamp that swings a little when a door is slammed somewhere.
    reader(w, s) {
      const a = 0.08 * Math.sin(w * 0.5) * (1 + 2 * s), x = 26 + 26 * Math.sin(a), y = -78 + 24 * Math.cos(a);
      return bust([[-46, 0], [-48, -28], [-46, -56], [-38, -62], [-30, -58], [-31, -38], [-24, -20], [-4, -17], [0, -12], [0, 0]])
        + bust([[2, 0], [4, -10], [-6, -16], [-13, -24], [-15, -34], [-22, -38], [-31, -34], [-32, -18], [-26, 0]]) + head(-22, -37, {hair: 'curls', tilt: 0.30 + 0.03 * Math.sin(w * 0.5), size: 0.78})
        + arm([-22, -31], [-9, -20], [4, -27], 6) + cut([[0, -22], [5, -37], [15, -34.6], [11, -20.4]]) + cut([[11, -20.4], [15, -34.6], [25, -36], [22, -21]])
        + bar(26, -78, x, y, 0.6) + `M${n(x - 3)} ${n(y - 2)}Q${n(x - 5)} ${n(y + 6)} ${n(x - 14)} ${n(y + 13)}H${n(x + 14)}Q${n(x + 5)} ${n(y + 6)} ${n(x + 3)} ${n(y - 2)}Z`;
    },
    // A fan palm that nobody waters. It nods when the part is struck.
    plant(w, s) {
      return 'M-15 -17L-11.400 0H11.400L15 -17Z' + box(-17, -20, 34, 4) + [-1.42, -1.02, -0.66, -0.32, 0.02, 0.36, 0.72, 1.08, 1.46].map((a, i) => {
        const q = a + 0.05 * Math.sin(w * 0.5 + i) * (1 + 2 * s), L = 54 - 8 * Math.abs(a) - (i % 2) * 7;
        return leaf(0, -18, q * 0.72, L, 5.6, 0.40 * q);
      }).join('');
    },
    // Elbows on the sill, looking at the street.
    dreamer(w, s) {
      const k = Math.sin(w * 0.5), smoke = Array.from({length: 7}, (_, i) => [33 + (0.4 + i * 1.1) * Math.sin(i * 1.1 - w * 0.5), -15 - i * 9]);
      return bust([[-3, 0], [-6, -13], [-8, -26], [-14, -35], [-23, -36], [-33, -28], [-39, -12], [-41, 0]]) + arm([-17, -31], [2, -5], [7, -25], 7) + arm([-26, -28], [-6, -2], [21, -5], 7)
        + head(-9, -33, {hair: 'bob', tilt: 0.10 + 0.04 * k, size: 0.86}) + bar(25.6, -6.4, 32.4, -13.6, 0.7) + ribbon(smoke, [0.8, 1.6, 2.2, 2.4, 2, 1.2, 0.4]) + glass(44, 0);
    },
  };
})();

// ---- forms/city.js
// In each tower the floors are pitch and the columns are the bar, so a melody can be read in its windows.
// Units: ground at y = 0, up is negative.
(function () {
  const {n, box, rand, ease, present} = Loom.pen;
  const SPAN = 1840, HOLD = 3.4, CELL = 21, STOREY = 28;
  // Steps from a lamp going out to a lamp just lit, close enough together to read as a fade.
  const STEPS = 8;
  // Roof outlines: [across 0-1, down from the top].
  const ROOFS = [
    [[0, 0], [1, 0]],
    [[0, 66], [0.14, 66], [0.14, 34], [0.3, 34], [0.3, 0], [0.7, 0], [0.7, 34], [0.86, 34], [0.86, 66], [1, 66]],
    [[0, 48], [1, 0]],
    [[0, 26], [0.12, 26], [0.12, 0], [0.62, 0], [0.62, 26], [1, 26]],
    [[0, 118], [0.18, 118], [0.18, 84], [0.36, 84], [0.44, 40], [0.48, 40], [0.49, 0], [0.51, 0], [0.52, 40], [0.56, 40], [0.64, 84], [0.82, 84], [0.82, 118], [1, 118]],
    [[0, 0], [0.08, 0], [0.08, 14], [0.92, 14], [0.92, 0], [1, 0]],
    Array.from({length: 21}, (_, i) => [0.5 - 0.5 * Math.cos(Math.PI * i / 20), 52 - 52 * Math.sin(Math.PI * i / 20)]),
  ];
  const skyline = x => 0.40 + 0.60 * Math.exp(-(((x + 250) / 270) ** 2)) + 0.24 * Math.exp(-(((x - 520) / 190) ** 2));

  const plans = new WeakMap();
  function plan(sound) {
    if (plans.has(sound)) return plans.get(sound);
    const heard = sound.notes.map((notes, part) => [part, notes.length]).filter(([, count]) => count).sort((a, b) => b[1] - a[1]).map(([part]) => part);
    const cut = Math.ceil(heard.length * 0.55);
    const rows = [heard.slice(0, cut), heard.slice(cut)].map((parts, near) => {
      parts.sort((a, b) => rand(a + 40 * near) - rand(b + 40 * near));
      const share = parts.map(p => 0.72 + 0.6 * rand(p + 9)), whole = share.reduce((a, b) => a + b, 0);
      let x = -SPAN / 2;
      return parts.map((part, i) => {
        const slot = SPAN * share[i] / whole, w = slot * (near ? 0.74 : 1.004), left = x + (slot - w) / 2, mid = x + slot / 2;
        x += slot;
        const tall = near ? 90 + 190 * rand(part + 3) * (0.6 + 0.4 * skyline(mid)) : 560 * skyline(mid) * (0.72 + 0.34 * rand(part + 5));
        const roof = ROOFS[near ? [0, 3, 5, 2, 0][Math.floor(rand(part + 7) * 5)] : tall > 380 ? [1, 4, 6, 4][Math.floor(rand(part + 7) * 4)] : Math.floor(rand(part + 7) * 7)];
        const depth = Math.max(roof[0][1], roof.at(-1)[1]), cols = Math.max(2, Math.floor((w - 12) / CELL));
        return {part, left, w, tall, roof, depth, cols, pad: (w - cols * CELL + 9) / 2, floors: Math.max(2, Math.floor((tall - depth - 18) / STOREY))};
      });
    });
    plans.set(sound, rows);
    return rows;
  }
  const profile = (b, h) => b.roof.map(([u, v]) => [b.left + u * b.w, Math.min(0, v - h)]);
  const wall = (b, h) => `M${n(b.left)} 0${profile(b, h).map(([x, y]) => `L${n(x)} ${n(y)}`).join('')}L${n(b.left + b.w)} 0Z`;
  const roofAt = (b, h, u) => { const i = b.roof.findIndex(([v]) => v > u), [a, c] = b.roof[i - 1], [e, f] = b.roof[i]; return Math.min(0, c + (f - c) * (u - a) / (e - a) - h); };
  // The face turned away from the light.
  const side = (b, h) => {
    const u = 0.63 + 0.14 * rand(b.part + 31), x = b.left + u * b.w;
    return `M${n(x)} 0V${n(roofAt(b, h, u))}${profile(b, h).filter(p => p[0] > x).map(p => `L${n(p[0])} ${n(p[1])}`).join('')}L${n(b.left + b.w)} 0Z`;
  };
  const pane = (b, h, col, floor) => { const y = b.depth + 16 + floor * STOREY - h; return y > -26 ? '' : box(b.left + b.pad + col * CELL, y, 12, 17); };

  // Towers share a hue by neighbourhood on the ring: parts of one family sit close together.
  const HUES = 8, hueOf = (sound, part) => Math.floor(part / sound.score.parts.length * HUES), tint = k => (k + 0.5) / HUES;
  const dark = () => Array.from({length: HUES}, () => Array(STEPS).fill(''));
  const lamps = (glow, role, extra) => glow.flatMap((steps, k) => steps.map((d, i) => ({d, role, tier: 1, tint: tint(k), o: ((i + 1) / STEPS) ** 0.7, ...extra}))).filter(p => p.d);
  function lit(sound, b, h, t, glow) {
    const notes = sound.notes[b.part], beat = sound.score.bpm / 60, seen = new Set();
    for (let i = sound.after(notes, t) - 1; i >= 0 && t - notes[i][0] < HOLD + notes[i][1]; i--) {
      const [start, long, , velocity] = notes[i], age = Math.max(0, t - start - long), step = Math.round(start * beat * 4) % 16;
      const top = Math.min(b.floors, 12), pitch = sound.place(b.part, notes[i]);
      const col = Math.floor(step / 16 * b.cols), floor = pitch === null ? Math.floor(rand(step * 3 + b.part) * top) : Math.round((1 - pitch) * (top - 1)), key = col * 99 + floor;
      if (seen.has(key)) continue;
      seen.add(key);
      const level = Math.round(STEPS * Math.exp(-age * 1.25) * (0.62 + velocity / 300) * sound.weight[b.part]);
      if (level > 0) glow[hueOf(sound, b.part)][Math.min(STEPS, level) - 1] += pane(b, h, col, floor);
    }
  }
  // The upper edge of everything that stands, as one line.
  function edge(towers) {
    const roofs = towers.map(({b, h}) => profile(b, h)), xs = [...new Set(roofs.flat().map(p => p[0]))].sort((a, b) => a - b), line = [];
    const top = x => {
      let y = 0;
      for (const r of roofs) for (let i = 1; i < r.length && x > r[0][0]; i++) if (x < r[i][0]) { const [a, c] = r[i - 1], [e, f] = r[i]; y = Math.min(y, c + (f - c) * (x - a) / (e - a)); break; }
      return y;
    };
    for (const x of xs) for (const y of [top(x - 0.02), top(x + 0.02)]) if (!line.length || Math.abs(line.at(-1)[1] - y) > 0.05 || x - line.at(-1)[0] > 1) line.push([x, y]);
    return `M${line.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}`;
  }
  const HAZE = (() => {
    let x = -SPAN / 2, d = '';
    for (let i = 0; x < SPAN / 2; i++) { const w = 44 + 70 * rand(i + 70), h = (150 + 330 * rand(i + 90)) * (0.35 + 0.65 * skyline(x + 90)); d += box(x, -h, w + 0.6, h); x += w; }
    return d;
  })();

  function stand(sound, t, scale) {
    return plan(sound).map(row => row.map(b => {
      const small = scale === 1 ? b : {...b, tall: b.tall * scale, floors: Math.max(2, Math.floor((b.tall * scale - b.depth - 18) / STOREY))};
      return {b: small, h: Math.max(b.depth + 40, small.tall * (0.30 + 0.70 * ease(0.01, 0.15, present(sound, b.part, t))))};
    }));
  }
  Loom.forms.city = {
    about: 'A skyline with one tower for each part of the song. A tower rises when its part comes in and sinks when it leaves, and every note lights a window.',
    box: [1640, 640], fill: [1.06, 0.98], at: 0.5, ground: 0,
    shots: [{}, {size: [1.6, 1.45], x: 0.36, sun: {at: 0.74, size: 0.8}}, {size: 1.15, x: [0.46, 0.54], sun: {at: 0.34, size: 1.3}}],
    draw({sound, t}) {
      const rows = stand(sound, t, 1), out = [{d: 'M-1000 0H1000', role: 'ground', tier: 1}, {d: HAZE, role: 'far', tier: 2}];
      rows.forEach((row, near) => {
        const glow = dark();
        for (const {b, h} of row) lit(sound, b, h, t, glow);
        for (let k = 0; k < HUES; k++) { const d = row.filter(({b}) => hueOf(sound, b.part) === k).map(({b, h}) => wall(b, h)).join(''); if (d) out.push({d, role: near ? 'mass' : 'body', tier: 1, tint: tint(k)}); }
        // Night falls on the walls, more on the far side, so that the windows carry the light.
        const veil = near ? 'shade' : 'dusk';
        out.push({d: row.map(({b, h}) => wall(b, h)).join(''), role: veil, tier: 2, o: 1}, {d: row.map(({b, h}) => side(b, h)).join(''), role: veil, tier: 2, o: near ? 0.5 : 0.7});
        out.push({d: row.map(({b, h}) => Array.from({length: b.cols * b.floors}, (_, i) => pane(b, h, i % b.cols, Math.floor(i / b.cols))).join('')).join(''), role: 'pane', tier: 3});
        out.push(...lamps(glow, 'light', {small: true}));
      });
      out.push({d: edge(rows.flat()), role: 'contour', tier: 1});
      return out;
    },
    // The same city seen from far away, behind another figure.
    far({sound, t}) {
      const towers = stand(sound, t, 0.66).flat(), glow = dark();
      for (const {b, h} of towers) lit(sound, b, h, t, glow);
      return [{d: towers.map(({b, h}) => wall(b, h)).join(''), role: 'far', tier: 1}, {d: edge(towers), role: 'farline', tier: 1}, ...lamps(glow, 'lamp')];
    },
  };
})();

// ---- forms/coupe.js
// An original drawing, made once at full detail.
// Every line has a tier: 1 says "car" by itself, 2 explains how it is built, 3 rewards looking closer.
// Units: ground at y = 150, up is negative, 250 to the metre. The car faces left.
// Proportion does most of the work: the wheels stand two thirds as high as the roof, four of them would fit
// between the hubs, and the waist climbs from behind the front wheel until it sits on top of the rear one.
(function () {
  const {n, circle, about} = Loom.pen;
  const TAU = Math.PI * 2, at = (a, r) => `${n(r * Math.cos(a))} ${n(r * Math.sin(a))}`;
  const each = (count, make) => Array.from({length: count}, (_, i) => make(i)).join('');
  // Hub, tyre and arch of each wheel. The rear tyre is the taller one.
  const WHEELS = [{x: -352, y: 64, r: 86, arch: 94}, {x: 326, y: 60, r: 90, arch: 98}], SILL = 112;
  const foot = ({y, arch}) => Math.sqrt(arch * arch - (SILL - y) ** 2);
  const over = w => `L${n(w.x + foot(w))} ${SILL}A${w.arch} ${w.arch} 0 1 0 ${n(w.x - foot(w))} ${SILL}`;

  const NOSE = 'M-540 112L-562 104C-576 94 -588 78 -590 66C-590 60 -584 54 -572 48';
  const BACK = 'C-512 14 -444 -26 -368 -45C-322 -55 -274 -60 -232 -62C-168 -94 -104 -115 -38 -122C14 -127 72 -125 122 -117C204 -102 284 -82 366 -74C426 -70 482 -71 532 -79';
  const TAIL = 'L552 -76C551 -64 546 -54 538 -46L548 -8C551 16 549 36 540 52L506 92L428 112';
  const BODY = NOSE + BACK + TAIL + over(WHEELS[1]) + over(WHEELS[0]) + 'Z';
  const WAIST = 'M-250 -22C-140 -24 -4 -30 112 -42C196 -51 262 -66 336 -68C404 -69 474 -64 536 -58';
  const GLASS = [
    'M-210 -61C-160 -86 -116 -102 -74 -110L-124 -63Z',
    'M-108 -64L-56 -112C-12 -117 40 -116 82 -110L92 -74C30 -69 -42 -65 -108 -64Z',
    'M98 -107C146 -99 192 -88 232 -78C194 -75 148 -74 108 -73Z',
  ];

  const chassis = [
    {d: BODY, role: 'body', tier: 1},
    // One breath of the pen: nose, roof, tail.
    {d: NOSE + BACK + TAIL, role: 'contour', tier: 1},
    {d: 'M-258 -14C-140 -16 0 -22 116 -34C176 -40 220 -50 256 -58C232 -36 224 -4 228 40L238 112H-268L-256 62C-254 34 -254 8 -258 -14Z', role: 'coat', tint: 0.92, tier: 2},
    // The flank turns under below the waist, and again above the sill.
    {d: 'M-258 -14C-140 -16 0 -22 116 -34C176 -40 220 -50 256 -58C232 -36 224 -4 228 40L238 112H-268L-256 62C-254 34 -254 8 -258 -14Z', role: 'dusk', tier: 2, o: 0.42},
    {d: 'M-262 78C-120 60 40 54 230 66L238 112H-268Z', role: 'dusk', tier: 2, o: 0.5},
    {d: 'M-588 74C-556 70 -500 64 -446 62L-436 112H-540L-562 104C-574 96 -584 86 -588 74Z', role: 'dusk', tier: 2, o: 0.5},
    {d: 'M424 44C470 34 510 22 549 6C551 24 548 40 540 52L506 92L420 112C427 90 428 66 424 44Z', role: 'dusk', tier: 2, o: 0.55},
    // Sky lying along the metal: over the front wheel, the length of the waist, and on the haunch.
    {d: 'M-520 20C-464 -14 -408 -34 -350 -43C-310 -49 -272 -53 -238 -56C-280 -43 -324 -35 -366 -29C-420 -19 -470 0 -520 20Z', role: 'glint', tier: 3, o: 1.7},
    {d: 'M-246 -26C-140 -29 -4 -36 110 -48C190 -57 250 -72 334 -74C262 -63 196 -48 114 -39C-4 -26 -140 -21 -246 -26Z', role: 'glint', tier: 2, o: 2.6},
    {d: 'M250 -82C300 -73 352 -68 408 -67C452 -67 494 -69 534 -74C494 -63 452 -60 404 -60C350 -61 298 -70 250 -82Z', role: 'glint', tier: 3, o: 2},
    {d: GLASS.join(''), role: 'plane', tier: 2},
    // Glass mirrors the sky above and the street below, with a soft edge between them.
    {d: 'M-166 -81C-136 -94 -106 -104 -74 -110L-94 -91C-118 -89 -142 -85 -166 -81ZM-84 -86L-56 -112C-12 -117 40 -116 82 -110L86 -97C32 -99 -30 -96 -84 -86ZM100 -101L98 -107C134 -101 170 -93 204 -85C168 -89 134 -94 102 -96Z', role: 'glint', tier: 3, o: 2.2},
    {d: WAIST, role: 'line', tier: 2},
    // Air is taken in low at the front, and by one long blade ahead of the rear wheel.
    {d: 'M-578 74C-540 66 -500 60 -464 57C-458 68 -455 80 -456 92C-492 88 -530 88 -564 94C-571 88 -576 81 -578 74Z', role: 'dark', tier: 2},
    {d: 'M22 34C88 10 154 -10 226 -24C216 -4 212 20 216 48C150 56 78 50 22 34Z', role: 'dark', tier: 2},
    {d: 'M64 30C116 12 166 -2 218 -12M96 36C138 24 178 14 215 6M134 42C164 36 190 30 214 26', role: 'line', tier: 3},
    {d: 'M450 20C480 13 512 4 547 -9L548 4C514 17 482 26 451 32ZM451 42C482 35 512 26 545 14L542 28C512 38 482 47 450 53Z', role: 'dark', tier: 3},
    // Splitter, sill and diffuser: everything under the car is black.
    {d: 'M-570 100C-530 103 -480 104 -434 104L-438 120H-548Z', role: 'dark', tier: 2, tube: ''},
    {d: 'M-262 88C-120 80 80 80 232 88L242 122H-272Z', role: 'dark', tier: 2, tube: 'M-264 92C-120 84 80 84 234 92'},
    {d: 'M424 92L532 62L492 122H410Z', role: 'dark', tier: 2, tube: ''},
    {d: 'M446 92L436 122M472 85L460 122M498 78L482 122', role: 'line', tier: 3},
    // Lamps: a blade in front, a bar behind.
    {d: 'M-560 44C-530 24 -492 4 -446 -10C-458 4 -486 20 -526 36C-540 42 -552 46 -560 44Z', role: 'accent', tier: 2},
    {d: 'M-522 32L-508 20M-496 21L-482 9', role: 'line', tier: 3},
    {d: 'M462 -54C490 -51 516 -50 543 -51L538 -42C512 -41 488 -42 464 -45Z', role: 'accent', tier: 2, tint: 0.02},
    // Door, handle, bonnet, engine cover, fuel cap.
    {d: 'M-122 -66C-158 -40 -174 18 -164 94M94 -76C106 -50 104 -22 88 6', role: 'seam', tier: 3},
    {d: 'M44 -26L76 -29', role: 'line', tier: 3},
    {d: 'M-446 -14C-388 -38 -318 -52 -238 -60M250 -84C286 -72 340 -66 400 -66', role: 'seam', tier: 3},
    {d: 'M238 -88L262 -78M262 -83L286 -73M288 -79L312 -70M314 -76L338 -69', role: 'seam', tier: 3},
    {d: circle(276, -52, 8), role: 'seam', tier: 3},
    // The mirror stands off the door on a stalk.
    {d: 'M-120 -76C-112 -88 -92 -92 -76 -87C-73 -82 -74 -77 -78 -73C-92 -70 -108 -70 -120 -76Z', role: 'dark', tier: 2, tube: ''},
    {d: `${WAIST}M-210 -61C-160 -86 -116 -102 -74 -110C-24 -117 40 -116 82 -110C136 -101 190 -88 232 -78C120 -71 -40 -63 -210 -61M92 -74L82 -110M-116 -63L-65 -111M22 34C88 10 154 -10 226 -24M-262 88C-120 80 80 80 232 88`, role: 'contour', fine: true, tier: 1},
  ];

  // A forged wheel seen square on: ten blades in five pairs, each widening toward the rim.
  const arms = R => each(10, i => {
    const a = Math.floor(i / 2) * TAU / 5, side = i % 2 ? 1 : -1, p = (turn, r) => at(a + side * turn, r * R), blade = [p(0.10, 0.16), p(0.13, 0.97), p(0.29, 0.97), p(0.62, 0.16)];
    return `M${(side > 0 ? blade : blade.reverse()).join('L')}Z`;
  });
  const wires = R => each(10, i => { const a = Math.floor(i / 2) * TAU / 5, side = i % 2 ? 1 : -1; return `M${at(a + side * 0.42, 0.17 * R)}L${at(a + side * 0.20, 0.93 * R)}`; });
  const wheels = WHEELS.map(({r}) => {
    const R = r * 0.77;
    return {
      tyre: circle(0, 0, r), well: circle(0, 0, R), disc: circle(0, 0, R * 0.68), arms: arms(R), wires: wires(R), hub: circle(0, 0, R * 0.13),
      lip: circle(0, 0, R + 2.4) + `M${n(R - 2.4)} 0A${n(R - 2.4)} ${n(R - 2.4)} 0 1 1 ${n(2.4 - R)} 0A${n(R - 2.4)} ${n(R - 2.4)} 0 1 1 ${n(R - 2.4)} 0Z`,
      brake: `M${at(-0.62, R * 0.72)}A${n(R * 0.72)} ${n(R * 0.72)} 0 0 1 ${at(0.42, R * 0.72)}L${at(0.42, R * 0.44)}A${n(R * 0.44)} ${n(R * 0.44)} 0 0 0 ${at(-0.62, R * 0.44)}Z`,
      nuts: each(5, i => circle(0.22 * R * Math.cos(i * TAU / 5 + 0.63), 0.22 * R * Math.sin(i * TAU / 5 + 0.63), 1.6)),
    };
  });

  Loom.forms.coupe = {
    about: 'A low mid-engined sports car in profile. The wheels turn with the beat and the body settles on the kick.',
    box: [1180, 286], fill: [0.86, 0.74], at: 0.5, ground: 151,
    shots: [{}, {size: [1.9, 1.75], x: [0.88, 0.74], sun: {at: 0.24, size: 0.7}}, {size: 0.5, x: [0.20, 0.40], sun: {at: 0.64, size: 1.25}}],
    // `turn` is wheel rotation in revolutions, `kick` 0-1, `lean` -1..1.
    draw({turn: revs = 0, kick = 0, lean = 0, flow = 0}) {
      const body = about(0, 60, 0.006 * kick + 0.004 * lean);
      body[5] += 4 * kick;
      const out = [{d: 'M-700 150L700 150', role: 'ground', tier: 1}];
      // Light runs along the wet road, always away from the nose.
      for (let j = 0; j < 5; j++) {
        const q = (flow * (1.2 + (j % 3) * 0.4) + j * 0.37) % 1, x = -820 + 1640 * q, long = 150 + 90 * (j % 3), y = 172 + 15 * j;
        out.push({d: `M${n(x - long / 2)} ${y}L${n(x + long / 2)} ${y}`, role: 'air', tier: 2, o: Math.sin(q * Math.PI) ** 0.8});
      }
      for (const w of WHEELS) out.push({d: `M${n(w.x - foot(w) - 3)} ${SILL}A${w.arch + 3} ${w.arch + 3} 0 1 1 ${n(w.x + foot(w) + 3)} ${SILL}Z`, role: 'dark', tier: 2, tube: ''});
      out.push(...chassis.map(p => ({...p, m: body})));
      WHEELS.forEach(({x, y}, i) => {
        const w = wheels[i], spin = [...about(0, 0, -revs * TAU).slice(0, 4), x, y], still = [1, 0, 0, 1, x, y];
        out.push({d: w.tyre, role: 'tyre', tier: 1, m: still}, {d: w.well, role: 'dark', tier: 2, m: still, tube: ''}, {d: w.disc, role: 'rim', tier: 2, m: still, tube: ''});
        out.push({d: w.brake, role: 'accent', tier: 2, m: still, matte: true, tube: ''}, {d: w.arms, tube: w.wires, role: 'spoke', tier: 2, m: spin});
        out.push({d: w.lip, tube: w.well, role: 'ledge', tier: 1, m: still, flat: true}, {d: w.well, tube: '', role: 'contour', fine: true, tier: 1, m: still}, {d: w.hub, role: 'accent', tier: 2, m: spin, matte: true}, {d: w.nuts, role: 'line', tier: 3, m: spin});
      });
      return out;
    },
  };
})();

// ---- forms/cars.js
// Two more cars, both original drawings. Units and ground are the coupe's: ground at y = 150, up is negative, and they face left.
(function () {
  const {n, circle, about, leaf, bar, bust, blob, ease} = Loom.pen, TAU = Math.PI * 2, SILL = 112;
  const foot = (y, arch) => Math.sqrt(Math.max(0, arch * arch - (SILL - y) ** 2)), over = ({x, y, arch}) => `L${n(x + foot(y, arch))} ${SILL}A${arch} ${arch} 0 1 0 ${n(x - foot(y, arch))} ${SILL}`;
  const road = flow => Array.from({length: 5}, (_, j) => { const q = (flow * (1.0 + (j % 3) * 0.35) + j * 0.37) % 1, x = -820 + 1640 * q, long = 150 + 90 * (j % 3), y = 172 + 15 * j; return {d: `M${n(x - long / 2)} ${y}L${n(x + long / 2)} ${y}`, role: 'air', tier: 2, o: Math.sin(q * Math.PI) ** 0.8}; });
  const ring = (r, w) => circle(0, 0, r) + `M${n(r - w)} 0A${n(r - w)} ${n(r - w)} 0 1 1 ${n(w - r)} 0A${n(r - w)} ${n(r - w)} 0 1 1 ${n(r - w)} 0Z`;
  // A tyre with a white wall and a polished cap. The slots in the cap show that it turns.
  function wheel({x, y, r}, revs) {
    const spin = [...about(0, 0, -revs * TAU).slice(0, 4), x, y], still = [1, 0, 0, 1, x, y], slots = Array.from({length: 10}, (_, i) => { const a = i * TAU / 10; return circle(0.40 * r * Math.cos(a), 0.40 * r * Math.sin(a), 0.055 * r); }).join('');
    return [
      {d: circle(0, 0, r), role: 'tyre', tier: 1, m: still}, {d: ring(0.80 * r, 0.20 * r), role: 'ledge', flat: true, tier: 1, m: still}, {d: circle(0, 0, 0.58 * r), role: 'dark', tier: 2, m: still, tube: ''}, {d: circle(0, 0, 0.52 * r), role: 'rim', tier: 2, m: still, tube: ''},
      {d: slots, role: 'seam', tier: 2, m: spin}, {d: slots, role: 'dark', tier: 2, flat: true, m: spin, tube: ''}, {d: circle(0, 0, 0.21 * r), role: 'accent', matte: true, tier: 2, m: still}, {d: `M${n(-0.10 * r)} ${n(-0.06 * r)}L${n(0.05 * r)} ${n(-0.13 * r)}`, role: 'line', tier: 3, m: spin},
      {d: circle(0, 0, 0.80 * r) + circle(0, 0, 0.55 * r), role: 'contour', fine: true, tier: 1, m: still},
    ];
  }
  const settle = (kick, lean, bob = 1) => { const m = about(0, 60, (0.007 * kick + 0.005 * lean) * bob); m[5] += 5 * kick * bob; return m; };

  // ---- A convertible with fins, as long as a boat.
  const C1 = {x: -384, y: 72, r: 78, arch: 88}, C2 = {x: 352, y: 72, r: 78, arch: 84};
  const TOP = 'M-604 98C-622 92 -628 78 -626 60L-622 -2C-620 -30 -602 -44 -574 -47C-460 -60 -320 -60 -190 -46L-168 -42H204C300 -46 420 -62 516 -94C566 -110 612 -118 650 -118';
  const REAR = 'C638 -92 624 -66 618 -34L626 36C626 68 616 90 598 100L540 112';
  const HULL = TOP + REAR + over(C2) + over(C1) + 'L-560 112Z';
  // The second colour is swept on with one stroke: level along the door, then down in front of the rear wheel.
  const SWEEP = 'M-622 -4C-460 -20 -260 -20 -60 -8C60 0 150 20 196 60C214 78 224 96 226 112H-296A88 88 0 0 0 -470 86L-478 112H-560L-604 98C-622 92 -628 78 -626 60Z';
  const FIN = 'M250 -20C360 -34 470 -58 560 -92C596 -106 626 -114 650 -118C638 -92 624 -66 618 -34C560 -30 470 -26 380 -14C330 -8 280 -10 250 -20Z';
  const SCREEN = 'M-174 -43C-160 -84 -140 -116 -118 -136L-74 -132C-90 -100 -98 -70 -98 -42Z';
  const convertible = [
    // What is inside shows above the door: seats, wheel, and the folded top behind.
    {d: 'M178 -40C180 -66 214 -78 262 -72C300 -68 322 -56 326 -44L300 -40Z', role: 'dark', tier: 2}, {d: 'M190 -52C220 -66 270 -66 312 -52', role: 'line', tier: 3},
    {d: 'M-28 -38C-34 -76 -18 -96 6 -96C32 -96 42 -78 44 -38Z', role: 'mass', tint: 0.14, tier: 2}, {d: 'M96 -38C92 -70 106 -86 130 -86C154 -86 162 -70 164 -38Z', role: 'mass', tint: 0.14, tier: 2},
    {d: 'M-18 -40C-22 -66 -14 -84 4 -88M10 -40C10 -66 14 -84 22 -90M106 -40C104 -62 112 -76 126 -80M136 -40C136 -60 140 -74 146 -80', role: 'seam', tier: 2},
    {d: 'M-66 -40L-52 -72', role: 'thread', tier: 2}, {d: 'M-70 -58C-66 -84 -46 -94 -38 -88C-34 -78 -46 -56 -58 -50C-64 -48 -70 -50 -70 -58Z', role: 'seam', tier: 2},
  ];
  const shell = [
    {d: HULL, role: 'body', tier: 1}, {d: TOP + REAR, role: 'contour', tier: 1},
    {d: SWEEP, role: 'coat', tint: 0.90, tier: 2}, {d: SWEEP, role: 'dusk', tier: 2, o: 0.22},
    {d: FIN, role: 'mass', tint: 0.06, tier: 2}, {d: 'M380 -14C470 -26 560 -30 618 -34L620 -14C540 -10 450 -4 380 -14Z', role: 'shade', flat: true, tier: 2, o: 0.7},
    {d: 'M-292 84C-140 74 100 74 262 84L268 112H-296Z', role: 'dusk', tier: 2, o: 0.55}, {d: 'M-600 62C-560 58 -520 56 -478 56L-474 112H-560C-590 104 -604 88 -600 62Z', role: 'dusk', tier: 2, o: 0.5}, {d: 'M440 70C510 62 570 56 624 44C624 74 612 94 594 100L540 112H438C444 98 444 84 440 70Z', role: 'dusk', tier: 2, o: 0.5},
    {d: 'M-600 -30C-460 -48 -320 -50 -196 -38C-320 -40 -460 -36 -590 -16Z', role: 'glint', tier: 3, o: 2.2}, {d: 'M210 -34C330 -40 450 -64 540 -94C480 -66 350 -36 210 -28Z', role: 'glint', tier: 3, o: 2.2},
    // Chrome: the sweep, the sill, the edge of the fin.
    {d: 'M-620 -9C-460 -25 -260 -25 -60 -13C62 -5 154 15 201 56C219 74 230 94 232 112H224C222 96 212 80 194 64C148 25 60 5 -60 -3C-260 -15 -460 -15 -621 1Z', role: 'ledge', flat: true, tier: 1, tube: 'M-620 -4C-460 -20 -260 -20 -60 -8C62 0 154 20 198 60C216 78 226 96 228 112'},
    {d: 'M-286 100H258V109H-290Z', role: 'ledge', tier: 2, tube: ''}, {d: 'M560 -98C596 -110 626 -118 652 -121L650 -114C626 -110 598 -102 564 -90Z', role: 'ledge', tier: 2, tube: ''},
    // Doors, handles, bonnet and boot.
    {d: 'M-150 -40C-156 0 -156 60 -148 100M66 -42C76 0 78 50 74 98M400 -22C404 0 404 20 400 36M-190 -46C-196 -30 -196 -24 -194 -18', role: 'seam', tier: 2}, {d: 'M26 -26H58', role: 'line', tier: 2},
    {d: 'M-560 -52C-500 -74 -470 -78 -430 -60M-548 -50L-516 -74', role: 'seam', tier: 3},
    {d: SCREEN, role: 'plane', tier: 2}, {d: 'M-154 -50C-146 -80 -132 -108 -116 -128L-100 -127C-120 -100 -132 -74 -136 -48Z', role: 'glint', tier: 3, o: 2}, {d: 'M-178 -42C-164 -86 -142 -120 -120 -141L-70 -136L-73 -129L-116 -133C-138 -112 -158 -80 -170 -42ZM-103 -41C-102 -72 -94 -102 -78 -134L-71 -131C-86 -100 -94 -70 -95 -41Z', role: 'ledge', tier: 2, tube: 'M-174 -42C-160 -84 -140 -116 -118 -138L-74 -132C-90 -100 -98 -70 -98 -42'},
    // Lamps under a chrome brow, and bumpers that go round the corner.
    {d: 'M-628 -12C-634 -26 -624 -40 -606 -42C-594 -40 -588 -30 -588 -16C-590 -4 -598 4 -608 4C-618 4 -626 -2 -628 -12Z', role: 'dark', tier: 2, tube: ''}, {d: 'M-634 -24C-632 -40 -618 -50 -600 -50C-580 -50 -560 -46 -548 -40L-560 -36C-580 -42 -600 -44 -612 -38C-622 -34 -628 -30 -634 -24Z', role: 'ledge', tier: 2, tube: ''},
    {d: 'M-640 52C-644 40 -634 34 -620 36L-520 44C-512 46 -512 60 -520 62L-618 66C-630 66 -638 62 -640 52ZM-646 76C-648 68 -640 64 -630 66C-622 68 -618 74 -620 82C-624 90 -642 88 -646 76Z', role: 'ledge', tier: 1}, {d: 'M646 40C652 50 648 64 634 66L520 70C510 70 510 54 520 52L626 38C636 36 642 34 646 40Z', role: 'ledge', tier: 1},
    {d: `M-150 -40C-156 0 -156 60 -148 100M66 -42C76 0 78 50 74 98M-622 -4C-460 -20 -260 -20 -60 -8C62 0 154 20 198 60C216 78 226 96 228 112M250 -20C360 -34 470 -58 560 -92M-174 -43C-160 -84 -140 -116 -118 -136L-74 -132C-90 -100 -98 -70 -98 -42M-28 -38C-34 -76 -18 -96 6 -96C32 -96 42 -78 44 -38M96 -38C92 -70 106 -86 130 -86C154 -86 162 -70 164 -38M178 -40C180 -66 214 -78 262 -72C300 -68 322 -56 326 -44M-640 52C-644 40 -634 34 -620 36L-520 44C-512 46 -512 60 -520 62L-618 66C-630 66 -638 62 -640 52Z`, role: 'contour', fine: true, tier: 1},
  ];
  // A dog on the back seat, nose in the wind. Its ears are what shows how fast they go.
  const dog = flap => bust([[104, -40], [102, -70], [92, -100], [78, -117], [60, -120], [47, -111], [30, -106], [28, -97], [44, -91], [58, -89], [58, -70], [52, -40]].map(([x, y]) => [x + 56, y])) + leaf(136, -116, 1.36 + 0.24 * flap, 40, 12, 0.24 * flap) + leaf(134, -112, 1.66 + 0.20 * flap, 34, 11, 0.20 * flap);

  Loom.forms.convertible = {
    kin: 'coupe', about: 'A long convertible with tail fins and its top down. It rocks on its springs with the beat, and the dog on the back seat has its ears in the wind.',
    box: [1330, 306], fill: [0.90, 0.74], at: 0.5, ground: 151,
    shots: [{}, {size: [1.9, 1.75], x: [0.20, 0.32], sun: {at: 0.72, size: 0.7}}, {size: 0.5, x: [0.24, 0.42], sun: {at: 0.64, size: 1.25}}],
    draw({turn: revs = 0, kick = 0, lean = 0, flow = 0, t = 0}) {
      const m = settle(kick, lean, 1.5), out = [{d: 'M-740 150H740', role: 'ground', tier: 1}, ...road(flow)];
      for (const w of [C1, C2]) out.push({d: `M${n(w.x - foot(w.y, w.arch) - 3)} ${SILL}A${w.arch + 3} ${w.arch + 3} 0 1 1 ${n(w.x + foot(w.y, w.arch) + 3)} ${SILL}Z`, role: 'dark', tier: 2, tube: ''});
      out.push(...convertible.map(p => ({...p, m})), {d: dog(Math.sin(t * 13) * 0.6 + Math.sin(t * 7.3) * 0.4), role: 'figure', tier: 1, m}, ...shell.map(p => ({...p, m})));
      out.push({d: 'M-622 -13C-626 -26 -616 -36 -604 -36C-594 -34 -592 -26 -593 -16C-596 -6 -602 -1 -609 -1C-616 -2 -620 -6 -622 -13Z', role: 'light', tint: 0.14, small: true, tier: 1, m, o: 0.75 + 0.25 * kick}, {d: 'M612 -58C618 -72 632 -78 640 -72C640 -60 632 -46 622 -42C612 -42 610 -50 612 -58Z', role: 'accent', tint: 0.02, tier: 1, m}, {d: 'M604 -30C614 -38 626 -36 628 -26C626 -16 612 -12 604 -18Z', role: 'accent', tint: 0.02, tier: 2, m});
      // A radio aerial that whips a little behind the beat.
      const whip = 16 * Math.sin(flow * 16 * Math.PI) * (0.4 + 0.6 * kick);
      out.push({d: `M-214 -48Q-212 -120 ${n(-200 + whip)} -186`, role: 'thread', tier: 1, m}, {d: circle(-200 + whip, -188, 4), role: 'accent', small: true, tier: 1, m});
      return [...out, ...wheel(C1, revs * 0.9), ...wheel(C2, revs * 0.9)];
    },
  };

  // ---- A little round car with a board on its roof.
  const B1 = {x: -226, y: 82, r: 68, arch: 78}, B2 = {x: 232, y: 82, r: 68, arch: 78};
  const ROOF = 'M-372 100C-392 94 -398 74 -392 50C-380 6 -342 -26 -284 -40C-248 -48 -212 -54 -184 -62C-152 -134 -100 -188 -14 -196C76 -202 160 -182 218 -124C262 -80 322 -58 362 -4C388 32 396 70 386 92C382 102 370 106 356 108';
  const SHELL = ROOF + 'L330 112' + over(B2) + over(B1) + 'L-352 112Z';
  const FENDERS = ['M-384 96C-386 34 -330 -22 -236 -24C-160 -24 -116 24 -104 104L-150 112A78 78 0 0 0 -302 108L-352 112C-372 110 -384 106 -384 96Z', 'M110 104C122 18 172 -26 246 -26C326 -24 386 34 388 92C384 104 366 110 330 112L308 108A78 78 0 0 0 156 112Z'];
  const PANES = ['M-158 -66C-134 -120 -100 -160 -52 -174L-34 -70C-76 -68 -118 -66 -158 -66Z', 'M-34 -177C-2 -182 34 -182 66 -176L76 -72C44 -72 8 -71 -20 -70Z', 'M84 -172C128 -162 168 -138 196 -104C204 -92 208 -80 206 -74C166 -73 128 -72 94 -72Z'];
  const bubble = [
    {d: SHELL, role: 'body', tier: 1}, {d: ROOF, role: 'contour', tier: 1},
    {d: 'M-174 -62C-100 -58 100 -60 232 -70C262 -80 300 -70 330 -44C200 -36 -60 -28 -300 -24C-260 -44 -210 -56 -174 -62Z', role: 'glint', tier: 3, o: 1.2},
    {d: 'M-108 60C-40 52 60 52 116 60L112 112H-104Z', role: 'dusk', tier: 2, o: 0.5},
    {d: PANES.join(''), role: 'plane', tier: 2}, {d: 'M-132 -82C-112 -120 -88 -148 -62 -160L-50 -120C-76 -112 -104 -98 -132 -82ZM-24 -168L58 -168L62 -132C34 -134 4 -132 -18 -128Z', role: 'glint', tier: 3, o: 2},
    {d: FENDERS.join(''), role: 'coat', tint: 0.88, tier: 2}, {d: FENDERS.join(''), role: 'mass', tint: 0.70, tier: 2, tube: ''}, {d: 'M-378 70C-372 26 -320 -10 -240 -12C-186 -12 -150 16 -132 52C-156 24 -190 6 -236 6C-300 8 -352 34 -378 70ZM132 54C148 14 188 -14 244 -14C312 -12 362 28 378 70C350 34 306 8 246 6C196 6 160 24 132 54Z', role: 'glint', tier: 3, o: 2.2},
    // Louvres over the engine at the back, a handle, a hinge, a badge.
    {d: 'M-86 -68C-96 -20 -96 50 -88 104M80 -70C98 -30 104 20 100 60M-84 -28C-20 -34 40 -36 90 -36', role: 'seam', tier: 2}, {d: 'M50 -14H76M-80 -12V0M-80 34V46', role: 'line', tier: 2}, {d: 'M262 -66L282 -52M278 -66L298 -50M294 -62L314 -44', role: 'seam', tier: 2},
    {d: 'M-112 98H118V108H-108Z', role: 'ledge', tier: 2, tube: ''}, {d: 'M-408 72C-410 62 -402 58 -392 60L-338 66V78L-394 84C-404 84 -408 80 -408 72ZM404 74C408 64 400 58 390 60L340 66V78L392 86C400 86 404 82 404 74Z', role: 'ledge', tier: 1},
    {d: circle(-336, 6, 30, 32), role: 'ledge', tier: 1},
    {d: FENDERS.map(d => d.split('L')[0]).join('') + 'M-86 -68C-96 -20 -96 50 -88 104M80 -70C98 -30 104 20 100 60' + PANES.join(''), role: 'contour', fine: true, tier: 1},
  ];
  // Rack, board and case, on straps.
  const BOARD = 'M-292 -232C-240 -254 -120 -262 20 -258C150 -254 250 -244 306 -226C250 -222 130 -222 0 -224C-130 -224 -240 -226 -292 -232Z';
  const load = [
    {d: 'M-116 -120V-212H-104V-120ZM172 -120V-212H184V-120ZM-20 -170V-212H-9V-170ZM86 -170V-212H97V-170Z', role: 'dark', tier: 2, tube: ''}, {d: 'M-128 -218H202V-209H-128Z', role: 'dark', tier: 2, tube: 'M-128 -214H202'},
    {d: BOARD, role: 'accent', tint: 0.08, tier: 1}, {d: 'M-268 -236C-140 -248 130 -246 282 -230C130 -238 -140 -238 -268 -231Z', role: 'ledge', flat: true, tier: 1, tube: ''}, {d: BOARD, role: 'contour', fine: true, tier: 1}, {d: 'M206 -226C214 -212 232 -204 250 -204C244 -214 240 -222 240 -228Z', role: 'dark', tier: 2},
    {d: 'M-70 -256C-72 -240 -72 -224 -70 -208M112 -256C114 -240 114 -224 112 -208', role: 'seam', tier: 2},
  ];
  Loom.forms.bubble = {
    kin: 'coupe', about: 'A little round car with a surfboard on its roof. It bounces on every kick, and the load follows a moment later.',
    box: [960, 420], fill: [0.80, 0.80], at: 0.5, ground: 151,
    shots: [{}, {size: [1.6, 1.5], x: [0.80, 0.70], sun: {at: 0.26, size: 0.8}}, {size: 0.48, x: [0.22, 0.40], sun: {at: 0.64, size: 1.3}}],
    draw({turn: revs = 0, kick = 0, lean = 0, flow = 0, sound, t = 0}) {
      const m = settle(kick, lean, 2), late = sound ? 0.6 * kick : kick, top = [...m]; top[5] += 3.5 * Math.sin(flow * 16 * Math.PI - 1) * late;
      const out = [{d: 'M-640 150H640', role: 'ground', tier: 1}, ...road(flow * 0.9)];
      for (const w of [B1, B2]) out.push({d: `M${n(w.x - foot(w.y, w.arch) - 3)} ${SILL}A${w.arch + 3} ${w.arch + 3} 0 1 1 ${n(w.x + foot(w.y, w.arch) + 3)} ${SILL}Z`, role: 'dark', tier: 2, tube: ''});
      out.push(...load.map(p => ({...p, m: top})), ...bubble.map(p => ({...p, m})));
      out.push({d: circle(-339, 6, 22, 24), role: 'light', tint: 0.14, small: true, tier: 1, m, o: 0.75 + 0.25 * kick}, {d: circle(352, 12, 12, 17), role: 'accent', tint: 0.02, tier: 1, m}, {d: 'M-400 40L-372 26', role: 'line', tier: 3, m});
      // Puffs from the exhaust, one on each beat.
      out.push({d: Array.from({length: 4}, (_, i) => { const q = (flow * 4 + i / 4) % 1; return circle(404 + 130 * q, 104 - 34 * q, (5 + 17 * q) * (1 - ease(0.7, 1, q)) + 0.2); }).join(''), role: 'ledge', flat: true, small: true, tier: 2, o: 0.55});
      return [...out, ...wheel(B1, revs * 1.1), ...wheel(B2, revs * 1.1)];
    },
  };
})();

// ---- forms/flamingo.js
// An original drawing. The bird faces left. Units: waterline at y = 0, up is negative.
(function () {
  const {n, circle, bar, leaf, ribbon, ease} = Loom.pen;
  // Neck, body and tail are one outline. The beak meets it at the cheek.
  const HULL = 'M-166 -540C-164 -584 -134 -612 -96 -610C-56 -608 -30 -576 -34 -530C-39 -468 -101 -444 -105 -390C-107 -350 -76 -328 -40 -340C10 -388 70 -386 112 -374C178 -354 228 -312 270 -254C214 -264 190 -250 160 -232C110 -204 26 -200 -20 -232C-100 -246 -158 -304 -147 -392C-139 -452 -77 -474 -73 -526C-72 -548 -85 -561 -103 -559C-118 -557 -127 -547 -132 -530Z';
  const WING = 'M22 -350C86 -368 162 -340 226 -284C178 -284 152 -260 104 -250C54 -242 14 -270 8 -306C6 -326 10 -342 22 -350Z';
  // The wing is three rows of feathers, each lying over the longer row beneath it.
  const row = (count, make) => Array.from({length: count}, (_, i) => leaf(...make(i / (count - 1), i))).join('');
  // Feathers grow from the front edge of the wing, which is round like a shoulder.
  const root = (k, x) => [x + (1 - k) ** 2 * 46 + 2 * k * (1 - k) * -14 + k * k * 24, (1 - k) ** 2 * -260 + 2 * k * (1 - k) * -306 + k * k * -346];
  const LONG = row(7, k => [...root(k, 58), 1.80 - 0.02 * k, 168 - 22 * k, 15, 0.10]), MIDDLE = row(7, k => [...root(k, 28), 1.78 + 0.02 * k, 118 - 12 * k, 14, 0.10]), SHORT = row(7, k => [...root(k, 0), 1.74 + 0.10 * k, 72 - 6 * k, 13, 0.10]);
  const parts = [
    // Flight feathers, three deep, coming out from under the wing.
    {d: 'M218 -280C252 -264 280 -240 302 -212C284 -221 270 -225 257 -225C264 -217 269 -210 272 -203C252 -214 238 -219 223 -221C227 -214 229 -208 230 -202C204 -213 182 -224 160 -240C172 -257 192 -271 218 -280Z', role: 'dark', tier: 2},
    {d: HULL, role: 'body', tier: 1}, {d: HULL, role: 'contour', tier: 1},
    // Shade under the breast, and light down the side of the neck that faces the sun.
    {d: 'M-146 -404C-134 -314 -84 -250 -20 -232C26 -200 110 -204 160 -232C190 -250 214 -264 270 -254C206 -240 150 -224 92 -228C30 -232 -18 -254 -58 -290C-98 -326 -126 -362 -146 -404Z', role: 'dusk', tier: 2, o: 0.5},
    {d: 'M-40 -540C-42 -480 -106 -452 -113 -392C-117 -348 -82 -318 -40 -332C-76 -330 -104 -352 -104 -390C-100 -442 -38 -472 -35 -530Z', role: 'glint', tier: 3, o: 2.4},
    {d: LONG, role: 'mass', tint: 0.90, tier: 2, tube: ''}, {d: LONG, role: 'seam', tier: 3, tube: ''},
    {d: MIDDLE, role: 'ledge', tier: 2, tube: ''}, {d: MIDDLE, role: 'seam', tier: 3, tube: ''},
    {d: SHORT, role: 'mass', tint: 0.98, tier: 2, tube: ''}, {d: SHORT, role: 'seam', tier: 3, tube: ''},
    {d: '', tube: WING, role: 'plane', tier: 2}, {d: WING, role: 'contour', fine: true, tier: 1},
    {d: '', tube: 'M50 -326C100 -326 142 -308 180 -284M42 -302C86 -300 120 -288 148 -268M44 -278C74 -274 96 -266 114 -254', role: 'seam', tier: 2},
    {d: 'M-8 -248C24 -230 72 -226 118 -242M-60 -548C-66 -500 -122 -462 -126 -394C-128 -350 -104 -306 -58 -288', role: 'line', tier: 3},
    {d: 'M-132 -530L-166 -540C-188 -528 -205 -504 -203 -474C-190 -484 -176 -490 -164 -494C-146 -500 -134 -512 -132 -530Z', role: 'accent', matte: true, tint: 0.8, tier: 2},
    {d: 'M-203 -474C-205 -494 -198 -510 -188 -522L-170 -492C-184 -488 -194 -482 -203 -474Z', role: 'dark', flat: true, tier: 2},
    {d: 'M-166 -540C-188 -528 -205 -504 -203 -474C-190 -484 -176 -490 -164 -494C-146 -500 -134 -512 -132 -530', role: 'contour', fine: true, tier: 1},
  ];

  // The rest of the flock, a long way off, and the reeds she is standing behind.
  const flock = [[-392, 0.17, 1], [-330, 0.13, -1], [-352, 0.10, 1], [356, 0.12, 1], [398, 0.15, -1]].map(([x, k, side]) => ({d: HULL + 'M214 -274L302 -212L160 -236Z' + bar(94, -240, 90, 0, 6) + bar(112, -238, 160, -130, 6) + bar(160, -130, 100, -112, 5), role: 'far', tier: 1, m: [side * k, 0, 0, k, x - 60 * side * k, -6]}));
  const reeds = t => [[318, 150, 0.10], [330, 196, -0.03], [342, 118, 0.26], [352, 172, 0.12], [366, 134, 0.34], [-262, 104, -0.22], [-250, 142, -0.06], [-240, 92, 0.12]].map(([x, long, a], i) => leaf(x, 26, a + 0.03 * Math.sin(t * 1.1 + i), long, 6, 0.22 * a + 0.05 * Math.sin(t * 1.1 + i + 1))).join('') + [[330, 182, -0.03], [352, 158, 0.12], [-250, 128, -0.06]].map(([x, long, a], i) => { const q = a + 0.05 * Math.sin(t * 1.1 + i * 3), u = x + long * Math.sin(q), v = 26 - long * Math.cos(q); return bar(u, v, u + 26 * Math.sin(q), v - 26 * Math.cos(q), 5); }).join('');

  Loom.forms.flamingo = {
    about: 'A flamingo standing in shallow water. Its neck sways with the bars and nods on the kick, and the flock is far behind it.',
    box: [760, 612], fill: [0.9, 0.93], at: 0.49, ground: -8, floats: true,
    shots: [{}, {size: [1.12, 1.2], x: 0.76, sun: {at: 0.34, size: 0.9}}, {size: 0.5, x: 0.26, sun: {at: 0.60, size: 1.25}}],
    draw({flow = 0, kick = 0, lean = 0, t = 0}) {
      const sway = 0.012 * Math.sin(flow * Math.PI * 4), nod = 0.035 * Math.sin(flow * Math.PI * 4 + 0.8) - 0.03 * kick - 0.02 * lean;
      // The whole bird leans from the foot; the neck adds its own bend, more toward the head.
      const bend = (x, y) => {
        const a = nod * ease(-250, -440, y), u = -20 + (x + 20) * Math.cos(a) - (y + 290) * Math.sin(a), v = -290 + (x + 20) * Math.sin(a) + (y + 290) * Math.cos(a);
        return [92 + (u - 92) * Math.cos(sway) - v * Math.sin(sway), (u - 92) * Math.sin(sway) + v * Math.cos(sway)];
      };
      const bent = d => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => bend(+x, +y).map(n).join(' '));
      const out = [...flock];
      for (let j = 0; j < 4; j++) {
        const q = (flow * 4 + j / 4) % 1, w = 40 + 330 * q;
        out.push({d: `M${(84 - w).toFixed(0)} ${(6 + 58 * q).toFixed(1)}Q84 ${(14 + 78 * q).toFixed(1)} ${(84 + w).toFixed(0)} ${(6 + 58 * q).toFixed(1)}`, role: 'air', tier: 2, o: Math.sin(Math.PI * q) * 0.9});
      }
      // The legs begin inside the body; a pencil and a glass tube start them at its edge.
      const hide = bent(HULL);
      out.push({d: bent('M108 -238L170 -128L104 -112L84 -96'), tube: bent('M124 -205L170 -128L104 -112L84 -96'), role: 'limb', hide, tier: 1}, {d: bent('M94 -240L85 -112L92 -2L56 4'), tube: bent('M92 -202L85 -112L92 -2L56 4'), role: 'limb', hide, tier: 1});
      out.push(...parts.map(p => ({...p, d: bent(p.d)})));
      const eye = circle(...bend(-112, -580), 5.6);
      out.push({d: eye, role: 'dark', flat: true, tier: 2}, {d: eye, role: 'figure', tier: 1}, {d: reeds(t), role: 'dark', tier: 2, tube: ''});
      return out;
    },
  };
})();

// ---- forms/crane.js
// Cranes on the wing, seen from below with both wings spread. They fly to the left. Units: horizon at y = 0, up is negative.
(function () {
  const {n, circle, leaf, bar, ease} = Loom.pen, TAU = Math.PI * 2;
  // One bird, 760 long from beak to toes, with its shoulder at 0, 0.
  const slim = d => d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${x} ${n(y * 0.72)}`);
  const BODY = slim('M-316 -8C-310 -24 -288 -30 -266 -24C-214 -10 -160 -14 -112 -30C-62 -50 12 -54 74 -36C116 -24 156 -8 186 8C150 20 116 28 74 32C10 44 -52 38 -100 18C-146 0 -196 2 -254 6C-280 10 -304 6 -316 -8Z');
  const THROAT = slim('M-300 2C-262 10 -240 4 -206 2C-170 0 -140 2 -108 14C-120 2 -140 -8 -168 -10C-210 -12 -244 -8 -272 -10C-290 -10 -302 -6 -300 2Z');
  // One wing. The arm runs from the shoulder to the wrist, and the hand from there to the tip. Each feather hangs from this line.
  const line = k => { const q = k / 0.46, h = (k - 0.46) / 0.54; return k < 0.46 ? [-62 + 26 * q - 66 * q * q, -8 - 168 * q] : [-102 - 28 * h + 128 * h * h, -176 - 208 * h]; };
  const fan = (from, to, count, make) => Array.from({length: count}, (_, i) => { const k = from + (to - from) * i / (count - 1), [x, y] = line(k); return leaf(x, y, ...make((k - from) / (to - from), k)); }).join('');
  const HAND = fan(0.50, 1, 10, q => [1.34 - 1.02 * q, 176 + 40 * Math.sin(q * 2.6), 25, 0.10 - 0.02 * q]), ARM = fan(0.03, 0.54, 12, q => [1.60 - 0.22 * q, 168 + 10 * q, 29, 0.06]);
  const COVERTS = fan(0.04, 0.92, 16, q => [1.58 - 0.72 * q, 112 - 10 * q, 26, 0.05]), LESSER = fan(0.02, 0.97, 18, q => [1.56 - 0.72 * q, 58 - 12 * q, 21, 0.05]);
  const EDGE = `M${Array.from({length: 13}, (_, i) => line(i / 12).map(n).join(' ')).join('L')}`, WHOLE = `${EDGE}L${n(line(1)[0] + 62)} ${n(line(1)[1] - 172)}Q${n(line(0.85)[0] + 150)} ${n(line(0.85)[1] - 90)} ${n(line(0.6)[0] + 172)} ${n(line(0.6)[1] - 40)}Q${n(line(0.3)[0] + 190)} ${n(line(0.3)[1])} ${n(line(0.03)[0] + 168)} ${n(line(0.03)[1] + 6)}Z`;
  const PLUME = [0, 1, 2, 3].map(i => leaf(120 + i * 7, -9 + i * 6, 1.44 + 0.14 * i, 112 - 8 * Math.abs(i - 1.5), 11, 0.04 * (i - 1.5))).join('');

  // The flock in the order of a skein: place, size, and how far behind the leader it beats.
  const SKEIN = [[-30, -366, 0.80, 0], [380, -500, 0.42, 0.12], [360, -190, 0.36, 0.22], [-440, -570, 0.30, 0.30], [-430, -150, 0.26, 0.40], [150, -640, 0.20, 0.5], [-250, -640, 0.17, 0.6]];
  Loom.forms.crane = {
    kin: 'flamingo', about: 'Cranes crossing the sky, one near and the rest of the skein far off. A wingbeat takes a bar, the others join in as the song fills up, and the parts of the song colour their wings.',
    box: [1160, 700], fill: [0.96, 0.96], at: 0.5, ground: 0, floats: true, middle: 360,
    shots: [{}, {size: [1.6, 1.75], x: [0.66, 0.56], sun: {at: 0.24, size: 0.8, high: 0.12}}, {size: 0.62, x: [0.44, 0.34], sun: {at: 0.62, size: 1.3}}],
    draw({sound, t, bars = 0, kick = 0, full = 0.6}) {
      const parts = sound.notes.map((notes, part) => part).filter(part => sound.notes[part].length), out = [];
      SKEIN.slice().reverse().forEach(([x, y, k, late], back) => {
        const i = SKEIN.length - 1 - back, seen = i < 3 ? 1 : ease(0.12 * (i - 2), 0.12 * (i - 2) + 0.2, full), main = i === 0;
        if (seen < 0.02) return;
        // The stroke down is quick and the way up slow. The body rises while the wings press down.
        const beat = (bars - late) % 1, s = (beat < 0.42 ? beat / 0.42 * 0.5 : 0.5 + (beat - 0.42) / 0.58 * 0.5) * TAU, bob = -13 * Math.sin(s) * k, tip = 0.13 * Math.sin(i * 2.4 + 0.6) + 0.03 * Math.sin(bars * TAU / 8 + i), c = k * Math.cos(tip), z = k * Math.sin(tip), base = [c, z, -z, c, x + 14 * Math.sin(bars * TAU / 8 + i), y + bob];
        // Seen from below, a stroke makes both wings shorter and sweeps them back. The far wing is always a little shorter than the near one.
        const wing = (dx, dy, side, long, late_) => { const lift = 0.5 + 0.5 * Math.cos(s + late_), v = side * long * (0.70 + 0.30 * lift), skew = side * (0.10 + 0.34 * (1 - lift)); return [c, z, -c * -skew * 1 - z * v, -z * -skew + c * v, base[4] + c * dx - z * dy, base[5] + z * dx + c * dy]; }, near = wing(6, 4, -1, 1.0, 0.25), other = wing(-4, -6, 1, 0.94, 0);
        const part = parts[i * 3 % Math.max(1, parts.length)] ?? 0, tint = part / sound.score.parts.length, level = parts.length ? sound.level(part, t) : 0, skin = main ? {role: 'body'} : {role: 'mass', tint: 0.52 + 0.07 * i};
        const paint = (m, far) => [
          {d: HAND, role: 'dark', tier: 2, m, tube: ''}, {d: ARM, role: main && !far ? 'ledge' : 'mass', tint: 0.60, tier: 2, m, tube: ''}, ...(main ? [{d: HAND + ARM, role: 'seam', tier: 3, m, tube: ''}] : []),
          {d: COVERTS, role: far ? 'dark' : 'mass', tint: 0.86, tier: 2, m, tube: ''}, {d: COVERTS, role: 'accent', matte: true, flat: true, tint, tier: 2, m, tube: '', o: (far ? 0.35 : 0.85) * level}, ...(main ? [{d: COVERTS, role: 'seam', tier: 3, m, tube: ''}] : []),
          {d: LESSER, role: far ? 'mass' : 'ledge', tint: 0.80, tier: 2, m, tube: ''}, {d: '', tube: WHOLE, role: far ? 'plane' : 'mass', tint, tier: 1, m}, {d: main ? HAND + ARM : WHOLE, role: 'contour', fine: true, tier: 1, m, tube: ''}, ...(main && !far ? [{d: LESSER, role: 'contour', fine: true, tier: 1, m}] : []),
        ];
        const legs = 'M150 14C214 26 280 22 352 30M146 20C210 38 276 38 340 48';
        const bird = [
          ...paint(other, true),
          {d: legs, role: main ? 'limb' : 'thread', tier: main ? 1 : 2, m: base}, {d: 'M352 30L386 22M352 30L388 34M340 48L372 46M340 48L374 58', role: 'thread', tier: 2, m: base},
          {d: PLUME, role: 'dark', tier: 2, m: base}, {d: PLUME, role: 'contour', fine: true, tier: 1, m: base},
          {d: BODY, ...skin, tier: 1, m: base}, {d: 'M-100 18C-52 38 10 44 74 32C116 28 150 20 186 8C140 10 80 12 30 12C-20 12 -64 10 -112 -2C-108 6 -104 14 -100 18Z', role: main ? 'dusk' : 'shade', flat: true, tier: 2, m: base, o: 0.6},
          {d: THROAT, role: 'dark', flat: true, tier: 2, m: base}, {d: 'M-310 -14L-392 -2C-394 0 -392 4 -388 4L-308 4Z', role: 'dark', tier: 1, m: base}, {d: 'M-312 -16C-304 -28 -284 -31 -266 -26C-276 -18 -294 -14 -312 -16Z', role: 'accent', tint: 0.02, tier: 1, m: base},
          {d: BODY, role: 'contour', fine: !main, tier: 1, m: base}, {d: circle(-294, -10, 3.6), role: 'figure', tier: 1, m: base},
          ...paint(near, false),
        ];
        out.push(...(main ? bird : bird.map(p => ({...p, small: true, o: (p.o ?? 1) * seen}))));
      });
      return out;
    },
  };
})();

// ---- forms/peacock.js
// A peacock seen from the front with its train raised. Units: ground at y = 0, up is negative.
(function () {
  const {n, circle, cut, leaf, ease, rand} = Loom.pen;
  const FROM = [0, -168], REACH = 560, TAU = Math.PI * 2;
  // Rows of eyes from the rim inward: how many feathers, how far out, and how large an eye is.
  const ROWS = [[25, 0.905, 31], [24, 0.735, 27], [19, 0.575, 23], [14, 0.425, 19], [9, 0.295, 15]];
  // `k` runs from one side of the fan to the other, 0-1.
  const spread = open => k => -Math.PI / 2 + (k - 0.5) * open;
  const polar = (r, a) => [FROM[0] + r * Math.cos(a), FROM[1] + r * Math.sin(a)], join = p => p.map(n).join(' ');

  // Neck and breast are one shape. The head looks to the left.
  const BIRD = 'M-72 -168C-82 -240 -46 -282 -28 -330C-17 -362 -20 -392 -23 -416C-27 -452 2 -470 27 -457C47 -446 48 -420 40 -398C30 -356 36 -314 50 -270C68 -222 82 -196 72 -142C62 -84 30 -58 0 -58C-36 -58 -66 -94 -72 -168Z';
  const LEFT_WING = 'M-58 -214C-104 -204 -128 -160 -122 -118C-117 -88 -96 -66 -66 -62C-76 -96 -78 -160 -58 -214Z', RIGHT_WING = 'M58 -214C104 -204 128 -160 122 -118C117 -88 96 -66 66 -62C76 -96 78 -160 58 -214Z';
  // Scales on the breast, smaller toward the throat.
  const scales = Array.from({length: 9}, (_, r) => { const y = -98 - r * 23, w = 60 - 4.6 * r, count = 5 - (r >> 2), step = 2 * w / count; return Array.from({length: count + r % 2 - 1}, (_, i) => { const x = -w + step * (i + (r % 2 ? 0.5 : 1)) - (r % 2 ? 0 : step / 2) + (r % 2 ? 0 : step / 2), k = step * 0.46; return Math.abs(x) + k < w + 8 ? `M${n(x - k)} ${n(y - 6)}Q${n(x)} ${n(y + 12)} ${n(x + k)} ${n(y - 6)}` : ''; }).join(''); }).join('');

  Loom.forms.peacock = {
    kin: 'flamingo', about: 'A peacock with its train raised. The fan opens as the song fills up and shivers on the kick, and every eye on it belongs to a part and lights up when that part plays.',
    box: [1190, 762], fill: [0.96, 0.98], at: 0.5, ground: 0,
    shots: [{}, {size: [1.7, 1.55], x: 0.70, sun: {at: 0.22, size: 0.7, high: 0.1}}, {size: [0.46, 0.52], x: 0.32, sun: {at: 0.62, size: 1.3}}],
    draw({sound, t, bars = 0, kick = 0, lean = 0, full = 0.6}) {
      const open = Math.PI * (0.86 + 0.32 * ease(0, 0.8, full)), at = spread(open), sway = 0.018 * Math.sin(bars * TAU / 4), parts = sound.notes.map((notes, part) => part).filter(part => sound.notes[part].length);
      // The shiver runs from the middle outward.
      const turn = (k, row) => at(k) + sway + 0.007 * kick * Math.sin(k * 60 + row * 2 + bars * 50), feathers = [];
      ROWS.forEach(([count, far, size], row) => { for (let i = 0; i < count; i++) { const k = (i + 0.5) / count; feathers.push({k, row, a: turn(k, row), r: REACH * far * (1 - 0.03 * Math.cos((k - 0.5) * 5)), size, part: parts[(i * 5 + row * 3) % Math.max(1, parts.length)]}); } });
      // The rim is a row of round tips.
      const count = ROWS[0][0], valley = i => polar(REACH * (i === 0 || i === count ? 0.90 : 0.955), turn(i / count, 0)), tip = i => { const a = turn((i + 0.5) / count, 0), w = open / count * 0.52, r = REACH * 1.065; return [polar(r, a - w), polar(r, a + w)]; };
      const FAN = `M${join(FROM)}L${join(valley(0))}${Array.from({length: count}, (_, i) => `C${tip(i).map(join).join(' ')} ${join(valley(i + 1))}`).join('')}Z`;
      const eye = ({a, r, size}, k, long = 1.28, out = 0) => { const [x, y] = polar(r + out * size, a), c = Math.cos(a), s = Math.sin(a), p = (u, v) => `${n(x + (u * c - v * s) * size * k)} ${n(y + (u * s + v * c) * size * k)}`; return `M${p(-1.15 * long, 0)}C${p(-0.6 * long, -0.75)} ${p(0.05, -1)} ${p(0.5, -0.82)}C${p(1.15, -0.5)} ${p(1.15, 0.5)} ${p(0.5, 0.82)}C${p(0.05, 1)} ${p(-0.6 * long, 0.75)} ${p(-1.15 * long, 0)}Z`; };
      const all = make => feathers.map(make).join('');
      const HUES = 14, halo = Array.from({length: HUES}, () => '');
      for (const f of feathers) halo[Math.min(HUES - 1, Math.floor(f.k * HUES))] += eye(f, 1);
      const stems = feathers.map(f => `M${join(polar(70, f.a))}L${join(polar(f.r - f.size * 1.4, f.a))}`).join(''), folds = Array.from({length: count - 1}, (_, i) => `M${join(valley(i + 1))}L${join(polar(REACH * 0.80, turn((i + 1) / count, 0)))}`).join('');
      const barbs = feathers.filter(f => f.row < 3).map(f => [0.26, 0.5, 0.74].map(q => { const r = f.r - f.size * (1.5 + q * 2.4); return [-1, 1].map(s => `M${join(polar(r, f.a))}L${join(polar(r + 11, f.a + s * 8 / f.r * 1.7))}`).join(''); }).join('')).join('');
      const nod = 0.05 * Math.sin(bars * TAU / 4 + 1) + 0.03 * lean, head = [Math.cos(nod), Math.sin(nod), -Math.sin(nod), Math.cos(nod), -60 * Math.sin(nod), 60 * (1 - Math.cos(nod))];
      const crest = [-0.9, -0.52, -0.14, 0.24, 0.62].map(a => [14 + 50 * Math.sin(a), -458 - 50 * Math.cos(a)]), light = new Map();
      for (const f of feathers) light.set(f.part, (light.get(f.part) || '') + eye(f, 0.34, 0.8, 0.22));
      return [
        {d: 'M-620 0H620', role: 'ground', tier: 1},
        {d: FAN, role: 'body', tier: 1}, {d: FAN, role: 'contour', hide: BIRD + LEFT_WING + RIGHT_WING, tier: 1},
        // The train is thinner toward the rim, where the sky comes through, and dark where the feathers begin.
        {d: `M${join(polar(300, turn(0, 1)))}${Array.from({length: 12}, (_, i) => `L${join(polar(300 + 12 * (i % 2), turn((i + 1) / 12, 1)))}`).join('')}L${join(FROM)}Z`, role: 'dusk', tier: 2, o: 0.45},
        {d: folds, role: 'seam', tier: 2}, {d: stems, role: 'line', tier: 2}, {d: barbs, role: 'line', tier: 3},
        ...halo.map((d, i) => ({d, role: 'accent', matte: true, tint: (i + 0.5) / HUES * 0.8 + 0.1, tier: 2})), {d: all(f => eye(f, 1)), role: 'contour', fine: true, tier: 1, tube: ''},
        {d: all(f => eye(f, 0.72, 1.1, 0.10)), role: 'mass', tint: 0.46, flat: true, tier: 2, tube: '', o: 0.95}, {d: all(f => eye(f, 0.50, 0.9, 0.16)), role: 'dark', flat: true, tier: 2, tube: ''},
        ...[...light].map(([part, d]) => ({d, role: 'light', small: true, tint: part / sound.score.parts.length, tier: 1, o: 0.16 + 0.84 * sound.level(part, t)})),
        // Feet, then the bird itself.
        {d: 'M-24 -66L-28 -4M-28 -4L-52 4M-28 -4L-30 8M-28 -4L-8 4', role: 'limb', tier: 2}, {d: 'M24 -66L28 -4M28 -4L52 4M28 -4L30 8M28 -4L8 4', role: 'limb', tier: 2},
        {d: LEFT_WING + RIGHT_WING, role: 'dark', tier: 2}, {d: [0, 1, 2, 3].map(i => `M${-116 + i * 9} ${-150 + i * 26}L${-74 + i * 2} ${-168 + i * 28}M${116 - i * 9} ${-150 + i * 26}L${74 - i * 2} ${-168 + i * 28}`).join(''), role: 'line', tier: 2}, {d: LEFT_WING + RIGHT_WING, role: 'contour', fine: true, tier: 1},
        ...[
          {d: crest.map(([x, y]) => `M12 -456L${n(x)} ${n(y)}`).join(''), role: 'thread', tier: 1}, {d: crest.map(([x, y]) => circle(x, y, 6)).join(''), role: 'accent', small: true, tint: 0.62, tier: 1},
          {d: BIRD, role: 'mass', tint: 0.56, tier: 1}, {d: 'M72 -142C62 -84 30 -58 0 -58C-20 -58 -40 -70 -54 -92C-10 -78 34 -112 42 -176C48 -226 22 -280 18 -330C16 -372 34 -410 27 -457C47 -446 48 -420 40 -398C30 -356 36 -314 50 -270C68 -222 82 -196 72 -142Z', role: 'shade', flat: true, tier: 2, o: 0.6},
          {d: scales, role: 'seam', tier: 2}, {d: scales, role: 'contour', fine: true, tier: 1}, {d: BIRD, role: 'contour', tier: 1},
          {d: 'M-22 -436C-40 -434 -56 -424 -66 -410C-50 -412 -34 -408 -20 -408Z', role: 'accent', matte: true, tint: 0.14, tier: 1}, {d: 'M-16 -442C-6 -450 10 -450 20 -442C10 -440 -4 -438 -16 -442ZM-14 -412C-4 -406 10 -408 18 -416C8 -418 -4 -418 -14 -412Z', role: 'ledge', flat: true, tier: 2}, {d: circle(0, -428, 5.2), role: 'figure', tier: 1},
        ].map(p => ({...p, m: head})),
      ];
    },
  };
})();

// ---- forms/hotel.js
// An original drawing in the manner of the Ocean Drive hotels: everything comes in threes, corners are round,
// and each row of windows wears one long eyebrow. Units: ground at y = 0, up is negative.
(function () {
  const {n, circle, box, bar, leaf, ribbon, rand, ease} = Loom.pen;
  const SIDES = [1, -1], both = make => SIDES.map(make).join(''), each = (count, make) => Array.from({length: count}, (_, i) => make(i)).join('');
  // The same slab on either side of the middle, from `a` out to `b`.
  const slab = (s, a, b, y, h) => box(s > 0 ? a : -b, y, b - a, h);
  const ring = (x, y, r, w) => circle(x, y, r + w / 2) + `M${n(x + r - w / 2)} ${y}A${r - w / 2} ${r - w / 2} 0 1 1 ${n(x - r + w / 2)} ${y}A${r - w / 2} ${r - w / 2} 0 1 1 ${n(x + r - w / 2)} ${y}Z`;

  // Wings with round shoulders, a low step toward the middle, then a tower that narrows three times to a cap.
  const STEPS = [[104, 484, 14], [78, 542, 12], [54, 588, 10]], next = i => STEPS[i + 1]?.[0] ?? 32;
  const rise = STEPS.map(([x, y, r], i) => `V${r - y}Q${-x} ${-y} ${r - x} ${-y}H${-next(i)}`).join('');
  const fall = [...STEPS].reverse().map(([x, y, r]) => `V${-y}H${x - r}Q${x} ${-y} ${x} ${r - y}`).join('');
  const OUTLINE = `M-470 0V-348Q-470 -392 -426 -392H-236V-408H-150V-424H-104${rise}V-616C-32 -634 -18 -646 0 -648C18 -646 32 -634 32 -616${fall}V-424H150V-408H236V-392H426Q470 -392 470 -348V0`;

  const SILLS = [-112, -202, -292], HIGH = 50, BAYS = [[128, 204], [228, 304], [336, 466]];
  // The end bay turns the corner, so its panes grow narrower toward the edge.
  const corner = [0.32, 0.60, 0.82].map(k => 336 + 130 * Math.sin(k * Math.PI / 2));
  const windows = SILLS.flatMap((y, f) => BAYS.flatMap(([a, b], r) => SIDES.map((s, side) => {
    const x = s > 0 ? a : -b, w = b - a, round = r === 2, d = !round ? box(x, y - HIGH, w, HIGH) : s > 0
      ? `M${a} ${y - HIGH}V${y}H${b - 7}Q${b} ${y} ${b} ${y - 7}V${y - HIGH + 7}Q${b} ${y - HIGH} ${b - 7} ${y - HIGH}Z` : `M${-a} ${y - HIGH}H${7 - b}Q${-b} ${y - HIGH} ${-b} ${y - HIGH + 7}V${y - 7}Q${-b} ${y} ${7 - b} ${y}H${-a}Z`;
    return {d, id: f * 6 + r * 2 + side, x: s * (round ? 392 : (a + b) / 2), y, flip: s};
  })));
  const bars = both(s => SILLS.map(y => `${[146, 186, 246, 286].map(x => `M${s * x} ${y - HIGH}V${y}`).join('')}${corner.map(x => `M${n(s * x)} ${y - HIGH}V${y}`).join('')}`).join(''));
  const blinds = both(s => SILLS.map(y => BAYS.map(([a, b]) => [17, 34].map(h => `M${s * a} ${y - HIGH + h}H${s * b}`).join('')).join('')).join(''));
  // Sky in the glass, at a slant that differs from pane to pane.
  const sky = windows.map(({x, y, id, flip}) => { const at = x + flip * (id % 3 - 1) * 12, k = 7 + id % 4 * 3; return `M${n(at - k + 8)} ${y - HIGH}L${n(at - k - 12)} ${y}H${n(at + k - 12)}L${n(at + k + 8)} ${y - HIGH}Z`; }).join('');

  const brow = (s, y) => s > 0 ? `M104 ${y}V${y + 8}H484Q490 ${y + 8} 490 ${y + 4}Q490 ${y} 484 ${y}Z` : `M-104 ${y}H-484Q-490 ${y} -490 ${y + 4}Q-490 ${y + 8} -484 ${y + 8}H-104Z`;
  // Fins stand off the tower. Each has the sun on one side and a strip of shade on the other.
  const FINS = [[22, 612], [40, 580], [62, 534], [88, 476]];
  const fins = both(s => FINS.map(([x, y]) => `M${s * x - 2.6} -170V${3 - y}Q${s * x - 2.6} ${-y} ${s * x} ${-y}Q${s * x + 2.6} ${-y} ${s * x + 2.6} ${3 - y}V-170Z`).join(''));
  const hollows = both(s => FINS.map(([x, y]) => box(s * x - 10, 4 - y, 7, y - 174)).join(''));

  // The sign is bent glass in the neon look and cut letters everywhere else.
  const LETTERS = [
    [[0, 0, 0, 28], [20, 0, 20, 28], [0, 13, 20, 13]], null, [[0, 1, 20, 1], [10, 1, 10, 28]], [[1, 0, 1, 28], [1, 1, 18, 1], [1, 13, 15, 13], [1, 27, 18, 27]], [[1, 0, 1, 27], [1, 27, 18, 27]],
  ];
  const letter = i => -82 + i * 36, SIGN = LETTERS.map((strokes, i) => strokes ? strokes.map(([a, b, c, d]) => bar(letter(i) + a, b - 158, letter(i) + c, d - 158, 2.3)).join('') : ring(letter(i) + 10, -144, 12.6, 4.6)).join('');
  const TUBES = LETTERS.map((strokes, i) => strokes ? strokes.map(([a, b, c, d]) => `M${letter(i) + a} ${b - 158}L${letter(i) + c} ${d - 158}`).join('') : circle(letter(i) + 10, -144, 12.6)).join('');
  const BULBS = Array.from({length: 12}, (_, i) => circle(-104.5 + i * 19, -99.5, 2.5));
  const lounge = s => slab(s, 184, 452, -86, 62);

  const before = [
    {d: 'M-620 0H620', role: 'ground', tier: 1},
    {d: ribbon([[0, -640], [0, -690], [0, -724]], [5, 3, 0.8]), tube: 'M0 -648V-724', role: 'dark', tier: 1},
    {d: OUTLINE + 'Z', role: 'body', tier: 1},
    {d: OUTLINE, role: 'contour', tier: 1},
    {d: `M-104 0V-424${rise}V-616C-32 -634 -18 -646 0 -648C18 -646 32 -634 32 -616${fall}V0Z`, role: 'coat', tint: 0.84, tier: 2}, {d: both(s => slab(s, 104, 470, -104, 104)), role: 'coat', tint: 0.62, tier: 2},
    // The ends turn away like the side of a drum, and the tower throws its shadow along the left wing.
    {d: box(-470, -340, 34, 340), role: 'dusk', tier: 2, o: 0.62}, {d: box(-436, -390, 40, 390), role: 'dusk', tier: 2, o: 0.32}, {d: box(458, -340, 12, 340), role: 'dusk', tier: 2, o: 0.35},
    {d: `M-104 -424H-150V-408H-168L-190 -392V-104H-104Z`, role: 'dusk', tier: 2, o: 0.36},
    {d: box(428, -384, 9, 384) + box(441, -376, 4, 376), role: 'glint', tier: 3, o: 1},
    {d: both(s => SILLS.map(y => slab(s, 104, 470, y - HIGH - 8, 9)).join('') + slab(s, 170, 470, -96, 8)), role: 'dusk', tier: 2, o: 0.6},
    {d: both(s => [-386, -379, -372].map(y => slab(s, 104, 446, y, 2.6)).join('')), role: 'ledge', tier: 3},
    {d: both(s => SILLS.map(y => [212, 216, 220, 316, 320, 324].map(x => `M${s * x} ${y - HIGH}V${y}`).join('')).join('')), role: 'line', tier: 3},
    {d: windows.map(w => w.d).join(''), role: 'plane', tier: 2},
    {d: both(lounge), role: 'plane', tier: 2},
    {d: sky, role: 'glint', tier: 3, o: 0.9},
    {d: blinds, role: 'seam', tier: 3},
  ];
  const after = [
    {d: bars, role: 'seam', tier: 2},
    {d: both(s => SILLS.map(y => brow(s, y - HIGH - 16)).join('')), tube: both(s => SILLS.map(y => `M${s * 108} ${y - HIGH - 12}H${s * 488}`).join('')), role: 'ledge', tier: 1},
    {d: both(s => SILLS.map(y => slab(s, 122, 470, y, 3)).join('')), role: 'ledge', tier: 3, tube: ''},
    // Tower.
    {d: hollows, role: 'dusk', tier: 2, o: 0.55},
    {d: box(-14, -604, 28, 434), role: 'plane', tier: 2, tube: ''},
  ];
  const front = [
    {d: each(30, i => `M-14 ${-184 - i * 14}H14`), role: 'seam', tier: 3},
    {d: fins, tube: both(s => FINS.map(([x, y]) => `M${s * x} -172V${-y}`).join('')), role: 'ledge', tier: 1},
    {d: both(s => STEPS.map(([x, y], i) => slab(s, next(i), x - 3, -y, 3)).join('') + slab(s, 104, 150, -424, 3) + slab(s, 150, 236, -408, 3)) + box(-24, -652, 48, 4) + box(-15, -662, 30, 4) + box(-8, -672, 16, 4), role: 'ledge', tier: 2, tube: ''},
    // Terrace wall, steps, canopy on two thin columns.
    {d: both(s => [-19, -13, -7].map(y => slab(s, 172, 470, y, 2.4)).join('')), role: 'ledge', tier: 3},
    {d: both(s => [204, 289, 374, 432].map(x => `M${n(s * x)} -86V-24`).join('')), role: 'seam', tier: 2},
    {d: box(-56, -98, 112, 98), role: 'plane', tier: 2},
  ];
  const porch = [
    {d: 'M0 -64V0M-26 -64V0M26 -64V0M-52 -64H52' + each(9, i => { const a = Math.PI * (i + 1) / 10; return `M${n(9 * Math.cos(a))} ${n(-64 - 7 * Math.sin(a))}L${n(50 * Math.cos(a))} ${n(-64 - 31 * Math.sin(a))}`; }), role: 'seam', tier: 2},
    {d: both(s => ring(s * 82, -56, 11.4, 3.6)), role: 'ledge', tier: 2},
    {d: box(-100, -4, 200, 4) + box(-84, -8, 168, 4) + box(-68, -12, 136, 4), role: 'ledge', tier: 2, tube: ''},
    {d: both(s => box(s * 110 - 2.6, -104, 5.2, 104)), role: 'dark', tier: 2},
    {d: 'M-121 -103Q-121 -121 -103 -121H103Q121 -121 121 -103Z', role: 'ledge', tier: 1},
    {d: box(-114, -103, 228, 7), role: 'dark', tier: 2, tube: ''},
    {d: 'M-116 -112H116', role: 'seam', tier: 3},
    {d: `${both(s => SILLS.map(y => `M${s * 104} ${y - HIGH - 12}H${s * 488}`).join('') + FINS.map(([x, y]) => `M${s * x} -172V${-y}`).join('') + `M${s * 110} -103V0M${s * 52} -96V0`)}M-121 -103Q-121 -121 -103 -121H103Q121 -121 121 -103ZM-14 -172V-600M14 -172V-600`, role: 'contour', fine: true, tier: 1},
  ];
  // A pair of palms in pots at the ends of the terrace, close enough to be black.
  const potted = (x, t) => [-1.5, -1.12, -0.74, -0.36, 0.04, 0.42, 0.80, 1.18, 1.54].map((a, i) => { const q = a + 0.05 * Math.sin(t * 0.8 + i + x); return leaf(x, -60, q * 0.72, 70 - 9 * Math.abs(a) - i % 2 * 9, 6.4, 0.62 * q); }).join('') + ribbon([[x - 1, -22], [x + 1, -42], [x, -61]], [6, 4.6, 4]) + `M${x - 19} -26L${x - 14} 0H${x + 14}L${x + 19} -26Z`;

  const GUESTS = ['dreamer', 'plant', 'couple', 'violinist', 'cat', 'dancer', 'reader'], LOUNGE = [['trumpeter', 246], ['couple', 332], ['pianist', 412]];
  Loom.forms.hotel = {
    about: 'An art deco beach hotel with a finned tower and a lit sign. Other rooms light up on every beat, with their guests in them.',
    box: [1080, 724], fill: [0.9, 0.95], at: 0.46, ground: 0,
    shots: [{}, {size: [1.9, 1.7], x: 0.68, sun: {at: 0.12, size: 0.7}}, {size: 0.5, x: 0.30, sun: {at: 0.64, size: 1.25}}],
    draw({flow = 0, kick = 0, t = 0}) {
      // Each beat lights another set of rooms. A room that changes fades; it never snaps.
      const beats = flow * 16, beat = Math.floor(beats), k = ease(0, 0.3, beats - beat), on = (w, b) => rand(w.id * 3.7 + b * 1.3) < 0.44, sway = beats * Math.PI / 2;
      const sets = [['', 0], ['', 0.80 + 0.20 * kick], ['', k * 0.86], ['', (1 - k) * 0.86]], guests = [];
      for (const w of windows) {
        const set = sets[on(w, beat) ? (on(w, beat - 1) ? 1 : 2) : on(w, beat - 1) ? 3 : 0];
        set[0] += w.d;
        if (set[1] > 0.02) guests.push({d: Loom.people[GUESTS[(w.id * 3 + (w.id >> 2)) % 7]](sway * 0.5 + w.id, kick * 0.6), role: 'figure', tier: 1, o: set[1], m: [0.63 * w.flip, 0, 0, 0.63, w.x, w.y]});
      }
      const warm = 0.62 + 0.22 * kick;
      return [
        ...before,
        ...sets.slice(1).map(([d, o]) => ({d, role: 'light', tint: 0.3, tier: 1, o})), ...guests,
        {d: both(lounge), role: 'light', tint: 0.16, tier: 1, o: warm},
        ...SIDES.flatMap(s => LOUNGE.map(([who, x], i) => ({d: Loom.people[who](sway * 0.5 + i, kick), role: 'figure', tier: 1, o: 0.94, m: [0.74, 0, 0, 0.74, s * x, -24]}))),
        ...after,
        {d: box(-11, -600, 22, 428), role: 'light', tint: 0.62, tier: 1, o: 0.66 + 0.34 * kick},
        ...front,
        {d: box(-52, -94, 104, 94), role: 'light', tint: 0.16, tier: 1, o: warm},
        ...porch,
        {d: both(s => circle(s * 82, -56, 8.6)), role: 'light', tint: 0.62, tier: 2, small: true, o: warm},
        // The letters stand on a board of their own, so they can be read whatever colour the walls are.
        {d: box(-97, -165, 194, 42), role: 'plane', tier: 2, tube: ''}, {d: box(-97, -167, 194, 3), role: 'ledge', tier: 3, tube: ''},
        {d: SIGN, tube: TUBES, role: 'accent', small: true, tint: 0.92, tier: 1},
        // Two bulbs in three are lit, and the dark one runs along the canopy.
        ...[0, 1, 2].map(i => ({d: BULBS.filter((_, b) => b % 3 === i).join(''), role: 'light', tint: 0.12, small: true, tier: 2, o: (beat + i) % 3 === 0 ? 0.25 : 1})),
        {d: potted(-524, t) + potted(524, t), role: 'dark', tier: 2, tube: ''},
      ];
    },
  };
})();

// ---- forms/tower.js
// A skyscraper of about 1930 with a crown of arches, among lower neighbours. An original drawing. Units: ground at y = 0, up is negative.
(function () {
  const {n, box, circle, cut, rand, ease} = Loom.pen, TAU = Math.PI * 2;
  const both = make => [1, -1].map(make).join(''), each = (count, make) => Array.from({length: count}, (_, i) => make(i)).join('');
  // The mass steps back three times. The crown is five fans, each narrower and standing behind the one below it.
  const STEPS = [[262, 104], [208, 232], [160, 398], [118, 600]], FANS = [[128, 596, 128], [100, 640, 146], [74, 690, 152], [50, 746, 142], [28, 800, 122]], TIP = 1060, REACH = 4000;
  const fan = ([w, y, h], k = 0) => { const a = w - k, u = h - k; return `M${-a} ${-y}C${n(-a)} ${n(-y - u * 0.62)} ${n(-a * 0.50)} ${n(-y - u * 0.94)} 0 ${n(-y - u)}C${n(a * 0.50)} ${n(-y - u * 0.94)} ${n(a)} ${n(-y - u * 0.62)} ${a} ${-y}Z`; };
  const side = s => STEPS.map(([x, y], i) => [[s * x, -(STEPS[i - 1]?.[1] ?? 0)], [s * x, -y]]).flat(), SHAFT = [...side(-1), ...side(1).reverse()].map(p => p.join(' ')).join('L');
  // Rays in every fan, with a window like a flame between each pair.
  const spot = ([w, y, h], q, r) => { const a = Math.PI * (1 - q); return [w * r * Math.cos(a), -y - h * r * Math.sin(a) ** 0.86]; };
  const flames = FANS.map((f, i) => Array.from({length: 11 - 2 * i}, (_, j) => { const count = 11 - 2 * i, q = (j + 0.5) / count, w = 0.33 / count; return cut([spot(f, q, 0.93), spot(f, q - w, 0.74), spot(f, q + w, 0.74)]); }).join('')), spokes = FANS.map((f, i) => Array.from({length: 10 - 2 * i}, (_, j) => { const q = (j + 1) / (11 - 2 * i); return `M${spot(f, q, 0.55).map(n).join(' ')}L${spot(f, q, 0.96).map(n).join(' ')}`; }).join(''));
  // Windows stand in columns between piers. Each belongs to a part of the song.
  const GAP = 30, wide = x => Math.floor((x - 12) / GAP - 0.5), floors = STEPS.map(([x, y], i) => [x, STEPS[i - 1]?.[1] ?? 0, y]);
  const cells = floors.flatMap(([x, from, y], i) => { const list = []; for (let v = from + (i ? 14 : 22); v < y - 26; v += 28) for (let k = -wide(x) - 1; k <= wide(x); k++) list.push([(k + 0.5) * GAP, -v]); return list; }).filter(([x, y]) => Math.abs(x) > 62 || y < -140);
  const pane = ([x, y], w = 7, h = 17) => box(x - w, y - h, 2 * w, h), PIERS = floors.map(([x, from, y]) => { const count = wide(x) + 1; return each(count * 2 + 1, k => { const u = (k - count) * GAP; return Math.abs(u) < 62 && y < 140 ? '' : cut([[u - 3, -from], [u - 3, -y - 6], [u, -y - 16], [u + 3, -y - 6], [u + 3, -from]]); }); }).join('');
  // Neighbours, from the far ones to the near ones, each with a small roof of its own.
  const NEAR = [[-470, -330, 430], [330, 480, 500], [-600, -430, 262], [-392, -276, 318], [276, 384, 262], [420, 600, 338]], blocks = NEAR.map(([a, b, h], i) => box(a, -h, b - a, h) + box(a + 18, -h - 16, b - a - 36, 17) + (i % 2 ? box((a + b) / 2 - 22, -h - 40, 44, 26) + box((a + b) / 2 - 1.5, -h - 96, 3, 58) : box(a + 34, -h - 30, b - a - 68, 16)));
  const near = NEAR.flatMap(([a, b, h], i) => { const columns = Math.floor((b - a - 14) / 26), left = (a + b) / 2 - (columns - 1) * 13; return Array.from({length: columns * Math.floor((h - 30) / 32)}, (_, k) => [left + (k % columns) * 26, -h + 40 + Math.floor(k / columns) * 32, i]); });

  Loom.forms.tower = {
    kin: 'hotel', about: 'A skyscraper with a crown of arches and searchlights behind it. Every window belongs to a part of the song, and the crown lights up arch by arch as the song fills up.',
    box: [1000, 1060], fill: [0.96, 0.97], at: 0.5, ground: 0,
    shots: [{}, {size: [2.1, 1.9], x: 0.66, sun: {at: 0.24, size: 0.8, high: 0.1}}, {size: [0.62, 0.68], x: 0.28, sun: {at: 0.60, size: 1.25}}],
    draw({sound, t, bars = 0, kick = 0, full = 0.6}) {
      const parts = sound.notes.map((notes, part) => part).filter(part => sound.notes[part].length), count = Math.max(1, parts.length), lit = new Map(), small = new Map();
      // Which rooms a part has changes every two bars, one after another, and no window snaps.
      const add = (map, key, d) => map.set(key, (map.get(key) || '') + d);
      cells.forEach((c, i) => { const slow = Math.floor(bars / 2 + rand(i * 1.7)), who = rand(i * 3.1 + slow * 7.7); if (who < 0.62) add(lit, parts[Math.floor(who / 0.62 * count)], pane(c)); });
      near.forEach(([x, y, house], i) => { if (rand(i * 5.3 + 2) < 0.4) add(small, house * 3 + i % 3, pane([x, y], 5.5, 12)); });
      const beam = (x, a, wide) => { const [u, v] = [x + REACH * Math.sin(a), -REACH * Math.cos(a)], c = REACH * wide * Math.cos(a), z = REACH * wide * Math.sin(a); return `M${x} -20L${n(u - c)} ${n(v - z)}L${n(u + c)} ${n(v + z)}Z`; };
      const beams = [[-430, 0.42, 0.034, 0.11], [-330, -0.10, 0.026, 0.17], [340, -0.36, 0.034, 0.13], [470, 0.14, 0.026, 0.19]].map(([x, a, w, v], i) => beam(x, a + 0.26 * Math.sin(bars * TAU * v + i * 2), w));
      const crown = FANS.map((_, i) => 0.18 + 0.82 * ease(i * 0.15, i * 0.15 + 0.25, full) * (0.78 + 0.22 * kick));
      return [
        {d: beams.join(''), role: 'glint', tier: 1, o: 0.9 + 0.5 * kick},
        {d: 'M-640 0H640', role: 'ground', tier: 1},
        ...blocks.flatMap((d, i) => [{d, role: i % 2 ? 'mass' : 'dark', tint: 0.62 + 0.06 * i, tier: i < 2 ? 2 : 1}, {d, role: 'contour', fine: true, tier: i < 2 ? 2 : 1}, {d: near.filter(c => c[2] === i).map(c => pane(c, 5.5, 12)).join(''), role: 'pane', small: true, tier: 2, tube: ''}, ...[0, 1, 2].filter(k => small.has(i * 3 + k)).map(k => ({d: small.get(i * 3 + k), role: 'light', small: true, tint: 0.16 + 0.2 * k, tier: 2, o: 0.55 + 0.22 * k * kick}))]),
        {d: `M${SHAFT}Z`, role: 'body', tier: 1}, {d: `M${SHAFT}`, role: 'contour', tier: 1},
        ...floors.slice(1).map(([x, from, y], i) => ({d: box(-x, -y, 2 * x, y - from), role: 'coat', tint: 0.60 + 0.12 * i, tier: 2})),
        {d: floors.map(([x, from, y], i) => box(x - (i ? 44 : 54), -y, i ? 44 : 54, y - from)).join(''), role: 'dusk', tier: 2, o: 0.45},
        {d: cells.map(c => pane(c)).join(''), role: 'plane', flat: true, small: true, tier: 2, tube: ''}, ...[...lit].map(([part, d]) => ({d, role: 'light', small: true, tint: part / sound.score.parts.length, tier: 1, o: 0.12 + 0.88 * sound.level(part, t)})),
        {d: PIERS, tube: both(s => [30, 90].map(x => `M${s * x} -150V-592`).join('')), role: 'ledge', small: true, tier: 2, o: 0.9},
        {d: STEPS.slice(0, 3).map(([x, y], i) => { const inside = STEPS[i + 1][0]; return both(s => box(s > 0 ? inside : -x - 4, -y - 7, x - inside + 4, 10)); }).join(''), role: 'ledge', tier: 2},
        // The crown, from the highest fan at the back to the widest in front.
        {d: cut([[-8, -905], [-3, -960], [0, -TIP], [3, -960], [8, -905]]), role: 'ledge', small: true, tier: 1}, {d: circle(0, -TIP, 6), role: 'accent', small: true, tint: 0.02, tier: 1, o: 0.35 + 0.65 * Math.max(0, Math.sin(bars * TAU / 2))},
        ...FANS.map((f, i) => [{d: fan(f), role: 'body', tier: 1, tube: ''}, {d: fan(f), role: 'coat', tint: 0.08 + 0.08 * i, tier: 2, tube: ''}, {d: fan(f), role: 'thread', tier: 2}, {d: spokes[i], role: 'line', tier: 3}, {d: flames[i], role: 'light', small: true, tint: 0.14, tier: 1, o: crown[i]}, {d: fan(f), role: 'contour', fine: true, tier: 1}]).reverse().flat(),
        {d: box(-134, -606, 268, 12), role: 'ledge', small: true, tier: 1},
        // The way in: a door as tall as a house, with its own small arch. Someone is always just arriving.
        {d: 'M-58 0V-70C-58 -112 -24 -130 0 -134C24 -130 58 -112 58 -70V0Z', role: 'ledge', tier: 2}, {d: 'M-46 0V-66C-46 -100 -20 -116 0 -120C20 -116 46 -100 46 -66V0Z', role: 'plane', tier: 2}, {d: 'M-46 0V-66C-46 -100 -20 -116 0 -120C20 -116 46 -100 46 -66V0Z', role: 'light', tint: 0.16, tier: 1, o: 0.75 + 0.25 * kick},
        {d: 'M-23 0V-104M0 0V-120M23 0V-104M-46 -58H46' + each(5, i => { const a = Math.PI * (i + 1) / 6; return `M0 -58L${n(45 * Math.cos(a))} ${n(-58 - 58 * Math.sin(a))}`; }), role: 'seam', tier: 2},
        {d: [[-140, 0], [96, 1], [190, 2]].map(([x, i]) => { const u = x + 26 * Math.sin(bars * TAU / 16 + i * 2); return circle(u, -37, 4.4) + cut([[u - 6, -31], [u + 6, -31], [u + 8, -12], [u + 4, 0], [u - 4, 0], [u - 8, -12]]) + (i === 1 ? `M${n(u - 20)} -42Q${n(u)} -66 ${n(u + 20)} -42Z` + box(u + 5, -54, 1.8, 32) : ''); }).join(''), role: 'figure', tier: 1},
      ];
    },
  };
})();

// ---- forms/cinema.js
// A picture palace with a tall sign and a running canopy. An original drawing. Units: ground at y = 0, up is negative.
(function () {
  const {n, box, circle, cut, bar, leaf, ease} = Loom.pen, TAU = Math.PI * 2;
  const both = make => [1, -1].map(make).join(''), each = (count, make) => Array.from({length: count}, (_, i) => make(i)).join('');
  const FRONT = 'M-430 0V-404H-372V-432H-300V-462H-226V-494H-150C-140 -540 -84 -572 0 -574C84 -572 140 -540 150 -494H226V-462H300V-432H372V-404H430V0';
  const FAN = 'M-128 -486C-120 -528 -70 -552 0 -554C70 -552 120 -528 128 -486Z', rays = each(11, i => { const a = Math.PI * (i + 1) / 12; return `M${n(20 * Math.cos(a))} ${n(-486 - 8 * Math.sin(a))}L${n(122 * Math.cos(a))} ${n(-486 - 64 * Math.sin(a))}`; });
  const wedges = Array.from({length: 12}, (_, i) => { const p = (a, r) => [r * 124 * Math.cos(a), -486 - r * 66 * Math.sin(a)], [a, b] = [i, i + 1].map(k => Math.PI * k / 12); return cut([p(a + 0.03, 0.2), p(a + 0.03, 1), p(b - 0.03, 1), p(b - 0.03, 0.2)]); });
  // Three tall windows of glass brick, with fins between them.
  const BAYS = [-92, 0, 92], bay = x => `M${x - 32} -236V-420Q${x - 32} -448 ${x} -450Q${x + 32} -448 ${x + 32} -420V-236Z`, bricks = BAYS.map(x => each(9, i => `M${x - 32} ${-256 - i * 20}H${x + 32}`) + `M${x - 11} -236V-444M${x + 11} -236V-444`).join('');
  const PIERS = both(s => [46, 138, 168, 198].map((x, i) => box(s * x - 3, -(468 - i * 8), 6, 232 - i * 8)).join('')), BANDS = both(s => [0, 1, 2, 3].map(i => box(s > 0 ? 222 : -430, -384 + i * 13, 208, 4)).join(''));
  // The sign: strokes for each letter, in a field 34 wide and 46 high.
  const LETTERS = {C: [[30, 8, 22, 1], [22, 1, 10, 1], [10, 1, 2, 10], [2, 10, 2, 36], [2, 36, 10, 45], [10, 45, 22, 45], [22, 45, 30, 38]], I: [[16, 1, 16, 45]], N: [[3, 45, 3, 1], [3, 1, 29, 45], [29, 45, 29, 1]], E: [[28, 1, 4, 1], [4, 1, 4, 45], [4, 45, 28, 45], [4, 22, 22, 22]], M: [[2, 45, 4, 1], [4, 1, 16, 28], [16, 28, 28, 1], [28, 1, 30, 45]], A: [[2, 45, 16, 1], [16, 1, 30, 45], [8, 29, 24, 29]]};
  const WORD = [...'CINEMA'], SIGN = [254, -678, 78, 420], LETTER = WORD.map((name, i) => LETTERS[name].map(([a, b, c, d]) => bar(SIGN[0] + 23 + a, SIGN[1] + 44 + i * 61 + b, SIGN[0] + 23 + c, SIGN[1] + 44 + i * 61 + d, 3.8)).join(''));
  const [sx, sy, sw, sh] = SIGN, BLADE = `M${sx} ${sy + 26}Q${sx} ${sy} ${sx + sw / 2} ${sy - 10}Q${sx + sw} ${sy} ${sx + sw} ${sy + 26}V${sy + sh - 20}L${sx + sw / 2} ${sy + sh + 14}L${sx} ${sy + sh - 20}Z`;
  const edge = Array.from({length: 46}, (_, i) => { const q = i / 46 * 2, y = q < 1 ? sy + 34 + (sh - 62) * q : sy + sh - 28 - (sh - 62) * (q - 1); return circle(q < 1 ? sx + 7 : sx + sw - 7, y, 3); });
  // The canopy, its board and the bulbs beneath it.
  const CANOPY = 'M-340 -226H340L356 -210V-150H-356V-210Z', BOARD = [-322, -212, 644, 50], bulbs = Array.from({length: 36}, (_, i) => circle(-346 + i * 19.77, -141, 3.6)), rim = Array.from({length: 34}, (_, i) => circle(-330 + i * 20, -219, 2.8));
  const DOORS = [-126, -42, 42, 126], posters = [-262, 262];
  const PALM = (x, t) => [-1.5, -1.1, -0.7, -0.3, 0.1, 0.5, 0.9, 1.3].map((a, i) => leaf(x, -52, a * 0.75 + 0.05 * Math.sin(t * 0.8 + i + x), 60 - 7 * Math.abs(a), 6, 0.6 * a)).join('') + `M${x - 17} -24L${x - 12} 0H${x + 12}L${x + 17} -24ZM${x - 3} -24V-54H${x + 3}V-24Z`;

  Loom.forms.cinema = {
    kin: 'hotel', about: 'A picture palace at night. The board over the doors shows the melody that is about to play, note by note, the bulbs run round the canopy, and the letters of the sign light up one after another.',
    box: [1010, 700], fill: [0.93, 0.95], at: 0.47, ground: 0,
    shots: [{}, {size: [1.8, 1.65], x: 0.40, sun: {at: 0.78, size: 0.7}}, {size: 0.5, x: 0.30, sun: {at: 0.64, size: 1.25}}],
    draw({sound, t, bars = 0, kick = 0, voice = [], flow = 0}) {
      const beats = bars * 4, beat = Math.floor(beats), k = ease(0, 0.35, beats - beat), out = [];
      // The board is the next two bars of the melody. A note is lit while it sounds, just inside the left end.
      const lead = voice.length ? voice : sound.notes.map((_, i) => i), span = 480 / sound.score.bpm, from = t - span * 0.08, [bx, by, bw, bh] = BOARD, coming = lead.flatMap(part => { const list = sound.notes[part]; return list.slice(Math.max(0, sound.after(list, from) - 6), sound.after(list, from + span)).filter(([s, long]) => s + long > from).map(note => [note, part]); });
      const pitches = lead.flatMap(part => sound.notes[part].map(note => note[2])).filter(Boolean), low = Math.min(...pitches, 127), high = Math.max(...pitches, low + 1);
      const row = ([, , pitch]) => by + bh - 12 - Math.round((((pitch || low) - low) / (high - low)) * 6) * 5.4, note = ([s, long]) => [Math.max(bx + 6, bx + 6 + (bw - 12) * (s - from) / span), Math.min(bx + bw - 6, bx + 6 + (bw - 12) * (s + Math.max(long, span * 0.02) - from) / span)];
      const marks = coming.map(([one, part]) => { const [a, b] = note(one); return b - a > 1.5 ? {now: one[0] <= t && one[0] + one[1] > t, part, d: box(a, row(one) - 2.4, b - a - 1.2, 4.8)} : null; }).filter(Boolean);
      const letter = i => { const at = (beat + (i < 0 ? 1 : 0)) % 8; return at >= 6 ? (at === 7 && beats % 1 > 0.5 ? 0.25 : 1) : i < at ? 1 : i === at ? k : 0; };
      out.push({d: 'M-620 0H620', role: 'ground', tier: 1}, {d: FRONT + 'Z', role: 'body', tier: 1}, {d: FRONT, role: 'contour', tier: 1, hide: BLADE},
        {d: both(s => box(s > 0 ? 222 : -430, -404, 208, 404)), role: 'coat', tint: 0.62, tier: 2}, {d: box(-206, -494, 412, 268), role: 'coat', tint: 0.86, tier: 2},
        {d: box(-430, -404, 30, 404) + box(388, -404, 42, 404), role: 'dusk', tier: 2, o: 0.5}, {d: box(-430, -150, 860, 60), role: 'dusk', tier: 2, o: 0.45},
        {d: BANDS, role: 'ledge', tier: 2}, {d: both(s => [[430, 404, 372], [372, 432, 300], [300, 462, 226], [226, 494, 150]].map(([a, y, b]) => box(s > 0 ? b : -a, -y - 3, a - b, 7)).join('')), role: 'ledge', tier: 1, tube: ''},
        // The fan over the front opens to the beat, one blade at a time from the middle.
        {d: FAN, role: 'plane', tier: 2}, ...wedges.map((d, i) => ({d, role: 'accent', matte: true, tint: 0.08 + i * 0.07, tier: 2, tube: '', o: 0.45 + 0.55 * Math.max(0, Math.sin(bars * TAU / 2 - Math.abs(i - 5.5) * 0.5))})), {d: rays, role: 'line', tier: 2}, {d: 'M-150 -494C-140 -540 -84 -572 0 -574C84 -572 140 -540 150 -494L140 -492C130 -532 80 -562 0 -564C-80 -562 -130 -532 -140 -492Z', role: 'ledge', tier: 1}, {d: FAN + rays, role: 'contour', fine: true, tier: 1},
        ...BAYS.map((x, i) => ({d: bay(x), role: 'plane', tier: 2})), ...BAYS.map((x, i) => ({d: bay(x), role: 'light', tint: 0.50 + 0.10 * i, tier: 1, o: 0.35 + 0.40 * (i === 1 ? kick : 0.5 + 0.5 * Math.sin(bars * TAU / 2 + i))})), {d: bricks, role: 'seam', tier: 2}, {d: PIERS, role: 'ledge', tier: 1},
        // Street level: doors, posters, and a pool of light under the canopy.
        {d: box(-400, -138, 800, 138), role: 'plane', tier: 2, tube: ''}, {d: box(-182, -134, 364, 134), role: 'light', tint: 0.14, tier: 1, o: 0.66 + 0.28 * kick},
        {d: DOORS.map(x => box(x - 39, -118, 78, 118)).join(''), role: 'line', tier: 2, tube: ''}, {d: DOORS.map(x => `M${x - 39} -118H${x + 39}M${x - 39} -118V0M${x + 39} -118V0M${x} -118V0M${x - 8} -60V-44M${x + 8} -60V-44`).join(''), role: 'seam', tier: 2}, {d: DOORS.flatMap(x => [x - 19, x + 19]).map(x => circle(x, -84, 11)).join(''), role: 'plane', small: true, tier: 2},
        ...posters.flatMap((x, i) => [{d: box(x - 40, -124, 80, 104), role: 'ledge', tier: 2}, {d: box(x - 34, -118, 68, 92), role: 'dark', tier: 2, tube: ''}, {d: i ? circle(x, -70, 22) + cut([[x - 34, -26], [x - 6, -60], [x + 34, -26]]) : leaf(x, -28, -0.4, 74, 16, 0.2) + leaf(x, -28, 0.1, 82, 16, 0.1) + leaf(x, -28, 0.6, 72, 16, -0.2), role: 'accent', tint: 0.02 + 0.5 * i, tier: 2, matte: true}]),
        // Two people are looking for their tickets.
        {d: Loom.people.couple(beats * Math.PI / 4, kick * 0.5), role: 'figure', tier: 1, m: [0.92, 0, 0, 0.92, -128, 0]}, {d: Loom.people.dreamer(beats * Math.PI / 5, 0), role: 'figure', tier: 1, m: [-0.88, 0, 0, 0.88, 138, 0]},
        {d: CANOPY, role: 'mass', tint: 0.94, tier: 1}, {d: box(-356, -158, 712, 10), role: 'ledge', tier: 1}, {d: box(-340, -229, 680, 5), role: 'ledge', tier: 2, tube: ''}, {d: box(bx, by, bw, bh), role: 'dark', tier: 2}, {d: CANOPY + box(bx, by, bw, bh), role: 'contour', fine: true, tier: 1},
        {d: marks.filter(m => !m.now).map(m => m.d).join(''), role: 'ledge', flat: true, small: true, tier: 1, o: 0.75}, ...[...new Set(marks.filter(m => m.now).map(m => m.part))].map(part => ({d: marks.filter(m => m.now && m.part === part).map(m => m.d).join(''), role: 'light', small: true, tint: part / sound.score.parts.length, tier: 1})));
      // One bulb in three is out, and the gap runs along the canopy and round the sign.
      const run = Math.floor(beats * 2);
      for (const i of [0, 1, 2]) out.push({d: [...bulbs, ...rim].filter((_, b) => b % 3 === i).join(''), role: 'light', tint: 0.12, small: true, tier: 1, o: (run + i) % 3 === 0 ? 0.22 : 1});
      out.push({d: box(sx - 24, sy + 90, 26, 10) + box(sx - 24, sy + sh - 90, 26, 10), role: 'dark', tier: 2}, {d: BLADE, role: 'mass', tint: 0.02, tier: 1}, {d: `M${sx + 14} ${sy + 32}Q${sx + 14} ${sy + 12} ${sx + sw / 2} ${sy + 4}Q${sx + sw - 14} ${sy + 12} ${sx + sw - 14} ${sy + 32}V${sy + sh - 28}L${sx + sw / 2} ${sy + sh - 2}L${sx + 14} ${sy + sh - 28}Z`, role: 'dark', tier: 2, tube: ''}, {d: BLADE, role: 'contour', tier: 1});
      for (const i of [0, 1, 2]) out.push({d: edge.filter((_, b) => b % 3 === i).join(''), role: 'light', tint: 0.12, small: true, tier: 2, o: (run + i) % 3 === 0 ? 0.22 : 1});
      WORD.forEach((_, i) => out.push({d: LETTER[i], role: 'ledge', small: true, tier: 1, tube: '', o: 0.22}, {d: LETTER[i], role: 'light', small: true, tint: 0.92, tier: 1, o: letter(i)}));
      out.push({d: PALM(-470, t) + PALM(478, t), role: 'dark', tier: 2, tube: ''});
      return out;
    },
  };
})();

// ---- forms/jellyfish.js
// Units: horizon at y = 0, up is negative. The animal has a frame of its own, with the opening of its bell at y = 0.
(function () {
  const {n, through, ribbon, rand} = Loom.pen, TAU = Math.PI * 2, THREADS = 15;
  const chosen = new WeakMap();
  const parts = sound => {
    if (!chosen.has(sound)) chosen.set(sound, sound.notes.map((x, part) => [part, x.length]).filter(([, count]) => count > 12).sort((a, b) => b[1] - a[1]).slice(0, THREADS).map(([part]) => part).sort((a, b) => rand(a + 2) - rand(b + 2)));
    return chosen.get(sound);
  };
  // Close quickly, open slowly. `q` is how much of the stroke is over, 0-1.
  const stroke = q => (1 - Math.exp(-q * 16)) * Math.exp(-q * 3.6) * (1 - q ** 4) * 1.35;
  // The bell is a soft hood that draws in at its rim. A wave runs along the rim, so no two moments have the same edge.
  function bell(R, tall, beat, waves = 11) {
    const rim = (u, near) => { const x = -Math.cos(Math.PI * u), s = Math.sin(Math.PI * u); return [x * R * 0.90, (near ? 40 : -20) * s + 5 * s * Math.sin(u * waves * Math.PI + beat * TAU / 4 + (near ? 0 : 2))]; };
    const edge = near => Array.from({length: 23}, (_, i) => rim(i / 22, near)), hood = [[-R * 0.90, 0], [-R * 1.02, -tall * 0.22], [-R * 0.97, -tall * 0.52], [-R * 0.70, -tall * 0.84], [-R * 0.28, -tall * 0.985], [0, -tall], [R * 0.28, -tall * 0.985], [R * 0.70, -tall * 0.84], [R * 0.97, -tall * 0.52], [R * 1.02, -tall * 0.22], [R * 0.90, 0]];
    return {rim, hood, dome: through(hood), near: edge(true), far: edge(false)};
  }
  Loom.forms.jellyfish = {
    about: 'A jellyfish swimming across the sky with its veils behind it. The bell closes on the beat, and each note runs down the thread of its part.',
    box: [900, 640], fill: [0.95, 0.98], at: 0.52, ground: 0, floats: true, middle: 380,
    shots: [{}, {size: [1.5, 1.65], x: 0.60, sun: {at: 0.24, size: 0.7, high: 0.08}}, {size: [0.46, 0.52], x: [0.26, 0.32], sun: {at: 0.64, size: 1.25}}],
    draw({sound, t, kick = 0, lean = 0}) {
      const beat = t * sound.score.bpm / 60, close = stroke((beat / 2) % 1) * (0.75 + 0.25 * kick) + 0.04 * Math.sin(beat * TAU / 16);
      const push = Math.sin(Math.PI * Math.min(1, ((beat / 2) % 1) * 1.15)), R = 176 * (1 - 0.20 * close), tall = 214 * (1 + 0.14 * close), tilt = 0.62 + 0.07 * Math.sin(beat * TAU / 32 + 1) + 0.03 * lean;
      const x = 96 + 16 * push + 12 * Math.sin(beat * TAU / 64), y = -408 - 20 * push - 12 * Math.sin(beat * TAU / 32), m = [Math.cos(tilt), Math.sin(tilt), -Math.sin(tilt), Math.cos(tilt), x, y];
      const voice = Math.max(0, Math.min(1, (lean + 1) / 2)), {rim, dome, hood, near, far} = bell(R, tall, beat);
      // Everything that hangs from the bell trails behind it and sinks a little, and each stroke runs down it as a slow wave.
      const trail = (from, long, i, sway) => Array.from({length: 13}, (_, k) => { const s = k / 12; return [from * (1 - 0.35 * s) - 150 * s * s + sway * (0.15 + s) * Math.sin(s * 5.2 - beat * TAU / 8 + i * 1.3), 10 + long * s - 40 * close * s * (1 - s * 0.4)]; });

      // Others, further down in the dark, each closing in its own time.
      const out = [[-356, -470, 0.24, 0.3, 0.5], [352, -196, 0.17, 0.62, 0.8], [-60, -596, 0.11, 0.05, 0.3]].map(([x, h, k, late, a]) => {
        const shut = stroke((beat / 2 + late) % 1), other = bell(200 * (1 - 0.2 * shut), 230 * (1 + 0.14 * shut), beat + late * 9), hang = [-0.62, -0.3, 0, 0.32, 0.64].map((q, i) => ribbon([0, 1, 2, 3].map(j => [q * 190 * (1 - 0.12 * j) - 24 * j * j * 0.5 + 16 * j * Math.sin(j * 1.3 - beat * TAU / 8 + i + late * 9), 20 + 118 * j]), [20, 15, 10, 3])).join('');
        return {d: `${other.dome}${through([...other.near].reverse(), false, 'L')}Z${hang}`, role: 'far', tier: 1, m: [k * Math.cos(a), k * Math.sin(a), -k * Math.sin(a), k * Math.cos(a), x + 14 * Math.sin(beat * TAU / 48 + late * 9), h - 18 * shut]};
      });

      parts(sound).forEach((part, i, all) => {
        const u = (i + 0.5) / all.length, [x0, y0] = rim(u, i % 2), long = 380 + 130 * rand(i + 11), level = sound.level(part, t), notes = sound.notes[part], plucks = [];
        for (let j = sound.after(notes, t) - 1; j >= 0 && t - notes[j][0] < 0.95 && plucks.length < 6; j--) plucks.push(t - notes[j][0]);
        const line = Array.from({length: 19}, (_, k) => {
          const s = k / 18, run = plucks.reduce((sum, age) => sum + Math.exp(-(((s + 0.18 - age * 1.5) / 0.10) ** 2)) * Math.exp(-age * 0.9), 0) * Math.sin(Math.PI * Math.min(1, s * 1.6 + 0.02)) * (0.4 + 0.6 * level);
          return [x0 * (1 - 0.25 * s) - 190 * s * s + (6 + 40 * s) * Math.sin(s * 4.6 - beat * TAU / 8 + i * 0.55) + 26 * run * (i % 2 ? 1 : -1), y0 + long * s - 44 * close * s * (1 - s * 0.4)];
        });
        out.push({d: through(line), role: 'thread', tint: part / sound.score.parts.length, tier: i % 3 === 1 ? 1 : 2, m, o: 0.45 + 0.55 * level * sound.weight[part]});
      });

      // Four veils, ruffled along one side. The outer two hang behind the bell, and the inner two come out of its opening.
      const veils = [-92, -30, 34, 88].map((from, i) => {
        const inside = i === 1 || i === 2, spine = trail(from * (inside ? 0.8 : 1), 330 + 70 * rand(i + 3), i, 34), wide = s => (inside ? 25 : 19) * Math.sin(Math.PI * Math.min(1, 0.10 + s * 0.92)) ** 0.55 * (1 - 0.45 * s) + 1.5;
        const side = (dir, ruffle) => spine.flatMap(([a, b], k) => [0, 0.5].filter(h => k < 12 || !h).map(h => { const [c, d] = spine[Math.min(12, k + 1)], s = (k + h) / 12; return [a + (c - a) * h + dir * wide(s) * (1 + ruffle * Math.sin((k + h) * 3.4 + i * 2 - beat * TAU / 4)), b + (d - b) * h]; }));
        const left = side(-1, 0.42), right = side(1, 0.12);
        return {d: through([...left, ...right.reverse()], true), left, fold: through(spine.slice(1))};
      }), tint = i => 0.12 + i * 0.22;
      for (const i of [0, 3]) out.push({d: veils[i].d, role: 'body', tint: tint(i), tier: 2, m, tube: through(veils[i].left)});
      const front = [1, 2].map(i => ({...veils[i], tint: tint(i)})), hide = front.map(veil => veil.d).join('');
      out.push({d: `${dome}${through([...far].reverse(), false, 'L')}Z`, role: 'body', tier: 1, m, tube: dome + through(near)});
      // The side away from the light is in shade, and light comes through the crown.
      out.push({d: `${through(hood.slice(0, 6))}${through([[0, -tall], [-R * 0.42, -tall * 0.86], [-R * 0.70, -tall * 0.50], [-R * 0.66, -tall * 0.14], [-R * 0.60, 6]], false, 'L')}Z`, role: 'dusk', tier: 2, m, o: 0.5});
      out.push({d: through([[R * 0.30, -tall * 0.93], [R * 0.68, -tall * 0.78], [R * 0.90, -tall * 0.46], [R * 0.93, -tall * 0.18], [R * 0.80, -tall * 0.44], [R * 0.60, -tall * 0.72]], true), role: 'glint', tier: 3, m, o: 2.6});
      // Inside the crown lie four rings, as in a moon jelly. The voice fills them with light.
      [-0.45, -0.16, 0.16, 0.45].forEach((u, i) => {
        const cx = u * R, cy = -tall * (0.62 - 0.32 * u * u), wide = 22 - 14 * Math.abs(u), high = 27 - 6 * Math.abs(u), ring = (k, turn) => Array.from({length: 11}, (_, j) => { const a = turn * (0.35 + j / 10 * 5.6) + Math.PI / 2; return [cx + k * wide * Math.cos(a), cy + k * high * Math.sin(a)]; });
        out.push({d: `${through(ring(1, 1))}${through(ring(0.52, 1).reverse(), false, 'L')}Z`, role: 'accent', tint: 0.08 + i * 0.09, small: true, tier: 1, m, o: 0.40 + 0.60 * voice});
      });
      // The near rim, with the dark of the opening under it.
      out.push({d: `${through(far)}${through([...near].reverse(), false, 'L')}Z`, role: 'dark', tube: '', tier: 2, m, o: 0.85});
      out.push(...front.map(({d, left, tint}) => ({d, role: 'mass', tint, tier: 1, m, tube: through(left)})), {d: front.map(veil => veil.fold).join(''), role: 'seam', tier: 3, m});
      out.push({d: through(far), role: 'contour', fine: true, tier: 1, m, hide}, ...veils.map(({left}, i) => ({d: through(left), role: 'contour', fine: true, tier: 1, m, ...(i % 3 === 0 && {hide})})), {d: dome + through(near), role: 'contour', tier: 1, m});
      return out;
    },
  };
})();

// ---- forms/palms.js
// Each frond is cut once, leaflet by leaflet, and swings about the crown.
// Units: ground at y = 0, up is negative.
(function () {
  const {n, bar, cut, leaf, ribbon, through} = Loom.pen;
  // A frond along a falling spine. Leaflets hang from it and shorten toward both ends.
  function frond(angle, length, fall) {
    const spine = s => [length * s * Math.cos(angle), -length * s * Math.sin(angle) + fall * s * s];
    const slope = s => { const [x, y] = spine(s + 0.01), [a, b] = spine(s - 0.01), k = Math.hypot(x - a, y - b); return [(x - a) / k, (y - b) / k]; };
    const upper = [], lower = [], COUNT = 13, down = Math.cos(angle) >= 0 ? 1 : -1;
    for (let i = 0; i <= COUNT; i++) {
      const s = 0.06 + 0.94 * i / COUNT, [x, y] = spine(s), [tx, ty] = slope(s), nx = -ty * down, ny = tx * down;
      const long = length * 0.27 * Math.sin(Math.PI * Math.min(1, 0.16 + s * 0.86)) ** 0.8, short = long * 0.34;
      upper.push(`${n(x - nx * short + tx * short * 0.9)} ${n(y - ny * short + ty * short * 0.9)}`);
      lower.push(`${n(x + nx * length * 0.018)} ${n(y + ny * length * 0.018)}`, `${n(x + nx * long + tx * long * 0.62)} ${n(y + ny * long + ty * long * 0.62)}`);
    }
    const edge = (from, to, off) => Array.from({length: 5}, (_, i) => { const s = from + (to - from) * i / 4, [x, y] = spine(s), [tx, ty] = slope(s), k = off(s); return [x - ty * down * k, y + tx * down * k]; });
    const tip = spine(1.05), mid = spine(0.5), end = spine(1), bend = [2 * mid[0] - end[0] / 2, 2 * mid[1] - end[1] / 2];
    return {
      leaf: `M0 0L${upper.join('L')}L${n(tip[0])} ${n(tip[1])}L${lower.reverse().join('L')}Z`,
      // A bent tube follows the shape of the frond, not every leaflet.
      tube: through([[0, 0], ...edge(0.12, 0.84, s => -length * 0.035 * Math.sin(Math.PI * s)), tip, ...edge(0.86, 0.12, s => length * 0.17 * Math.sin(Math.PI * Math.min(1, 0.12 + s * 0.86)) ** 0.7)], true),
      spine: `M0 0Q${n(bend[0])} ${n(bend[1])} ${n(end[0])} ${n(end[1])}`,
    };
  }
  const fan = [[2.95, 235, 150], [2.55, 262, 120], [2.1, 250, 74], [1.62, 222, 40], [1.12, 246, 76], [0.66, 270, 118], [0.26, 240, 150], [3.35, 176, 120], [-0.2, 180, 116]]
    .map(([a, l, f]) => frond(a, l, f));
  const tree = (crown, foot, back) => {
    const [cx, cy] = crown, [fx] = foot, mx = fx + (cx - fx) * 0.18, my = cy * 0.52;
    const rings = Array.from({length: 11}, (_, i) => {
      const s = 0.08 + i * 0.08, q = 1 - s, x = q * q * fx + 2 * q * s * mx + s * s * cx, y = 2 * q * s * my + s * s * cy, w = 15 - 6 * s;
      return `M${n(x - w)} ${n(y + 3)}Q${n(x)} ${n(y - 5)} ${n(x + w)} ${n(y + 1)}`;
    }).join('');
    return {crown, back,
      shade: `M${fx - 25} 0Q${mx - 15} ${my} ${cx - 8} ${cy}L${cx - 1} ${cy}Q${mx - 5} ${my} ${fx - 6} 0Z`,
      trunk: `M${fx - 25} 0Q${mx - 15} ${my} ${cx - 8} ${cy}L${cx + 9} ${cy}Q${mx + 14} ${my} ${fx + 21} 0Z`,
      stem: `M${fx} 0Q${mx} ${my} ${cx} ${cy}`, rings};
  };
  const trees = [tree([196, -372], [262, 0], true), tree([-64, -496], [-150, 0], false)];
  const nut = [[-14, 12], [9, 17], [-2, 27]].map(([x, y]) => `M${x + 11} ${y}A11 11 0 1 1 ${x - 11} ${y}A11 11 0 1 1 ${x + 11} ${y}Z`).join('');

  function grove({flow = 0, kick = 0}) {
    const out = [], wind = Math.sin(flow * Math.PI * 2);
    for (const {crown: [x, y], trunk, shade, stem, rings, back} of trees) {
      const k = back ? 0.74 : 1, far = back ? 1.3 : 0;
      out.push({d: trunk, role: 'mass', tint: back ? 0.76 : 0.92, tier: 2}, ...(back ? [] : [{d: shade, role: 'shade', flat: true, tier: 2, o: 0.9}]), {d: stem, role: 'limb1', tier: 1}, {d: rings, tube: '', role: 'seam', tier: 2});
      fan.forEach((f, i) => {
        const a = 0.035 * wind + 0.030 * Math.sin(flow * Math.PI * 4 + i * 1.7 + far) + 0.022 * kick * (i % 2 ? 1 : -1);
        const m = [k * Math.cos(a), k * Math.sin(a), -k * Math.sin(a), k * Math.cos(a), x, y];
        out.push({d: f.leaf, tube: f.tube, role: i > 6 || back && i % 3 === 2 ? 'dark' : 'body', tint: (back ? 0.5 : 0.05) + i * 0.05, tier: 2, m}, {d: f.spine, role: 'contour', fine: back, tier: 1, m}, {d: f.spine, role: 'line', tier: 3, m});
      });
      out.push({d: nut, role: 'accent', matte: true, tint: 0.15, tier: 2, m: [k, 0, 0, k, x, y]});
    }
    return out;
  }
  // The bar of sand they grow on, with its grass.
  const sand = t => ({d: 'M-352 5C-280 -8 -214 -26 -120 -25C-40 -24 30 -12 116 -18C190 -24 250 -27 316 -16C366 -8 392 0 420 5Z' + [-196, -184, -172, -160, -116, -104, 214, 226, 238, 292, 304].map((x, i) => leaf(x, -16, (i * 0.37 % 1 - 0.5) * 1.1 + 0.05 * Math.sin(t + i), 34 + i * 13 % 26, 3.4, 0.3 * (i * 0.37 % 1 - 0.5))).join(''), role: 'dark', tier: 2, tube: ''});
  // A sail on the horizon, and gulls. They are there to say how far away the horizon is.
  const sail = flow => { const x = 372 - 26 * Math.sin(flow * 0.7), w = 1.2 * Math.sin(flow * Math.PI * 2); return {d: `M${n(x - 19)} -6H${n(x + 17)}L${n(x + 11)} 1H${n(x - 14)}Z` + cut([[x + w, -46], [x + 1, -8], [x + 17 + w, -9]]) + cut([[x - 1 + w, -40], [x - 1, -8], [x - 13 + w, -9]]), role: 'dark', tier: 2, tube: ''}; };
  const gull = (x, y, k, beat) => { const up = 7 * Math.sin(beat); return ribbon([[x - 17 * k, y - up * k * 0.6], [x - 8 * k, y - (4 + up) * k], [x, y], [x + 8 * k, y - (4 + up) * k], [x + 17 * k, y - up * k * 0.6]], [0.6, 2.4 * k, 3 * k, 2.4 * k, 0.6]); };

  Loom.forms.palms = {
    about: 'Two coconut palms by the water. The wind follows the bars and the fronds spread on the kick.',
    box: [1000, 690], fill: [0.95, 0.97], at: 0.47, ground: 0,
    shots: [{}, {size: [1.06, 1.12], x: 0.80, sun: {at: 0.32, size: 0.95}}, {size: 0.55, x: 0.24, sun: {at: 0.60, size: 1.2}}],
    draw(motion) {
      const {flow = 0, t = 0} = motion, out = [{d: 'M-520 0H520', role: 'ground', tier: 1}, sail(flow)];
      out.push({d: [[316, -404, 1], [362, -436, 0.8], [392, -390, 0.62], [-330, -300, 0.7]].map(([x, y, k], i) => gull(x + 24 * Math.sin(flow * 0.9 + i), y + 6 * Math.sin(flow * 1.7 + i), k, t * 5 + i * 2)).join(''), role: 'dark', tier: 2, tube: ''}, ...grove(motion), sand(t));
      for (let j = 0; j < 4; j++) {
        const w = 330 - j * 62, s = 14 * Math.sin(flow * Math.PI * 4 + j);
        out.push({d: `M${n(-w + s)} ${24 + j * 21}Q${n(-w / 2 + s)} ${14 + j * 21} ${n(s)} ${24 + j * 21}T${n(w + s)} ${24 + j * 21}`, role: 'air', tier: 2, o: 0.85 - j * 0.15});
      }
      return out;
    },
    // The grove far down the beach.
    far(motion) {
      const as = {body: 'far', dark: 'far', mass: 'far', contour: 'farline', limb1: 'farline'}, paths = grove(motion).filter(p => as[p.role]);
      return [[0.42, 330, 1], [0.34, 640, -1], [0.36, -560, 1]].flatMap(([k, x, side]) => paths.map(p => {
        const [a, b, c, d, e, f] = p.m || [1, 0, 0, 1, 0, 0];
        return {d: p.d, role: as[p.role], tier: 1, m: [side * k * a, k * b, side * k * c, k * d, x + side * k * e, k * f]};
      }));
    },
  };
})();

// ---- forms/piano.js
// A concert grand that plays the song by itself. It is built once in metres and seen by one fixed camera,
// so that keys, strings, rim and lid stay true to each other whatever is drawn on them.
// x runs from bass to treble, y from the player toward the tail, z up from the floor.
(function () {
  const {n, circle, cut, through} = Loom.pen;
  const WIDE = 1.57, TOP = 1.02, LOW = 0.665, HINGE = 40 * Math.PI / 180, LIP = 0.42, HARP = TOP - 0.012, SCALE = 300;

  // The camera stands to the right of the player, far away, so that parallel lines stay nearly parallel.
  const AIM = [0.75, 1.1, 0.95], EYE = (() => { const a = 48 * Math.PI / 180, e = 11 * Math.PI / 180, far = 7;
    return [AIM[0] + far * Math.cos(e) * Math.cos(a), AIM[1] - far * Math.cos(e) * Math.sin(a), AIM[2] + far * Math.sin(e)]; })();
  const less = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0), unit = a => a.map(v => v / Math.hypot(...a)),
    cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const AHEAD = unit(less(AIM, EYE)), RIGHT = unit([AHEAD[1], -AHEAD[0], 0]), UP = cross(RIGHT, AHEAD), FAR = Math.hypot(...less(AIM, EYE));
  const raw = p => { const d = less(p, EYE), k = SCALE * FAR / dot(d, AHEAD); return [k * dot(d, RIGHT), -k * dot(d, UP)]; };
  const [MID, FLOOR] = [raw([0.86, 1.1, 0])[0], raw([0.42, 2.1, 0])[1]];
  // The looks mirror everything at the horizon, so what stands nearer than the tail is drawn a little closer to it than it would be.
  const at = (x, y, z) => { const [u, v] = raw([x, y, z]); return [u - MID, v - FLOOR - (z < LOW ? 0.30 * (1 - z / LOW) * (raw([x, y, 0])[1] - FLOOR) : 0)]; };
  const see = points => points.map(p => at(...p)), face = (...points) => cut(see(points)), run = (...points) => through(see(points)), mix = (a, b, k) => a + (b - a) * k;
  const line = (...points) => `M${see(points).map(p => p.map(n).join(' ')).join('L')}`;

  // The case from above, treble side first: straight past the keys, the long S of the bent side, the round tail, the straight bass side.
  const smooth = (points, steps) => points.slice(1).flatMap((c, i) => { const b = points[i], a = points[i - 1] || b, d = points[i + 2] || c;
    return Array.from({length: steps}, (_, k) => { const s = (k + 1) / steps;
    return [0, 1].map(j => 0.5 * (2 * b[j] + (c[j] - a[j]) * s + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * s * s + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * s ** 3)); }); });
  const PLAN = [[WIDE, 0.24], ...smooth([[WIDE, 0.24], [WIDE, 0.5], [WIDE, 0.76], [1.54, 0.98], [1.45, 1.20], [1.325, 1.42], [1.20, 1.64], [1.085, 1.88], [0.995, 2.12], [0.92, 2.36],
    [0.82, 2.56], [0.66, 2.69], [0.45, 2.735], [0.24, 2.70], [0.08, 2.58], [0, 2.38], [0, 1.9], [0, 1.2], [0, 0.24]], 5)];
  // The same line some way inside the case.
  const inset = by => PLAN.map(([x, y], i) => { const a = PLAN[Math.max(0, i - 1)], b = PLAN[Math.min(PLAN.length - 1, i + 1)], k = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [x - (b[1] - a[1]) / k * by, y + (b[0] - a[0]) / k * by]; });
  const flat = (points, z) => points.map(([x, y]) => [x, y, z]);
  // The near side ends where the tail turns away from the camera.
  const TURN = PLAN.findIndex(([x, y], i) => { const [u, v] = PLAN[i + 1] || [x, y]; return y > 2 && (v - y) * (EYE[0] - x) - (u - x) * (EYE[1] - y) < 0; });
  const SIDE = PLAN.slice(0, TURN + 1);
  // The arms beside the keys sweep up to the height of the case.
  const ARM = [[0, 0.785], [0.06, 0.79], [0.11, 0.815], [0.15, 0.88], [0.185, 0.96], [0.21, 1.0], [0.24, TOP]], arm = x => ARM.map(([y, z]) => [x, y, z]);

  // The lid, by distance from its hinge and by depth. `off` lifts a line off its underside.
  const lid = (r, y, off = 0) => [r * Math.cos(HINGE) - off * Math.sin(HINGE), y, TOP + 0.012 + r * Math.sin(HINGE) + off * Math.cos(HINGE)];
  const SAIL = [[WIDE + 0.02, LIP], ...PLAN.filter(p => p[1] > LIP).map(([x, y]) => [x + (x > 0.3 ? 0.02 : 0), y]), [0, LIP]];
  const LID = SAIL.map(([r, y]) => lid(r, y)), LEAF = SAIL.map(([r, y]) => lid(r, y, 0.03));
  const turned = SAIL.findIndex(([r, y], i) => { const [u, v] = SAIL[i + 1] || [r, y], [a, b] = [v - y, -(u - r)];
    return i && a * (Math.cos(HINGE) * (EYE[0] - LID[i][0]) + Math.sin(HINGE) * (EYE[2] - LID[i][2])) + b * (EYE[1] - y) < 0; });
  const RIMS = [cut(see([lid(0, LIP), LID[0], LEAF[0], lid(0, LIP, 0.03)])), cut(see([...LID.slice(0, turned + 1), ...LEAF.slice(0, turned + 1).reverse()]))].join('');

  // A shape one long and one wide to each side, laid along the line between two points.
  const lay = ([x, y], [u, v]) => { const k = Math.hypot(u - x, v - y) || 1; return wide => [u - x, v - y, -(v - y) / k * wide, (u - x) / k * wide, x, y]; };
  // Keys: 52 white ones, the black ones between them, each narrowed where the other stands.
  const FIRST = 0.1725, PITCH = 0.0235, BED = 0.762, HIGH = BED + 0.010, FRONT = 0.008, BACK = 0.196, NOTCH = 0.084, LIPS = 0.016;
  const KEYS = Array.from({length: 88}, (_, i) => { const tone = (i + 9) % 12, black = [1, 3, 6, 8, 10].includes(tone),
    white = Math.floor((i + 9) / 12) * 7 + [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6][tone] - 5;
    return {black, x: FIRST + PITCH * (white + (black ? [0, -0.09, 0, 0.09, 0, 0, -0.12, 0, 0, 0, 0.12][tone] : 0)), mid: 0}; });
  KEYS.forEach((k, i) => {
    const next = KEYS[i + 1]?.black ? KEYS[i + 1].x - 0.0062 : k.x + PITCH - 0.0014, last = KEYS[i - 1]?.black ? KEYS[i - 1].x + 0.0062 : k.x + 0.0014,
      [l, r] = [k.x + 0.0014, k.x + PITCH - 0.0014];
    k.mid = k.black ? k.x : k.x + PITCH / 2;
    k.top = k.black ? face([k.x - 0.0040, NOTCH + 0.006, HIGH], [k.x + 0.0040, NOTCH + 0.006, HIGH], [k.x + 0.0040, BACK, HIGH], [k.x - 0.0040, BACK, HIGH])
      : face([l, FRONT, BED - LIPS], [r, FRONT, BED - LIPS], [r, NOTCH, BED], [next, NOTCH, BED], [next, BACK, BED], [last, BACK, BED], [last, NOTCH, BED], [l, NOTCH, BED]);
    k.block = k.black ? face([k.x - 0.0050, NOTCH, BED], [k.x + 0.0050, NOTCH, BED], [k.x + 0.0050, BACK, BED], [k.x + 0.0040, BACK, HIGH], [k.x - 0.0040, BACK, HIGH],
      [k.x - 0.0040, NOTCH + 0.006, HIGH]) : '';
    // The polished board behind the keys shows each one a second time. Three lengths over each other make it fade upward.
    const half = k.black ? 0.005 : PITCH / 2 - 0.001, up = h => [mix(BACK + 0.003, 0.222, h), mix(BED, 0.945, h)];
    k.glow = [0.22, 0.42, 0.66].map(h => face([k.mid - half, ...up(0)], [k.mid + half, ...up(0)], [k.mid + half, ...up(h)], [k.mid - half, ...up(h)]));
    // A pressed key turns about its far end, so its near edge drops the most.
    const [[ax, ay], [bx, by], [cx, cy]] = see([[k.mid, BACK, BED], [k.mid, k.black ? NOTCH : FRONT, BED], [k.mid + 0.1, BACK, BED]]), [ux, uy] = [bx - ax, by - ay],
      [vx, vy] = [cx - ax, cy - ay], det = ux * vy - uy * vx, gx = vy / det, gy = -vx / det;
    k.press = dip => [1, dip * gx, 0, 1 + dip * gy, 0, -dip * (gx * ax + gy * ay)];
  });

  // Strings. Each octave down is nearly twice as long until the bass, which is wound with copper and crosses over the rest.
  const LAST = FIRST + 52 * PITCH;
  const STRIKE = 0.60, CROSS = 20;
  const inside = ([r, y], edge = SAIL) => { let odd = false; for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) { const [a, b] = edge[i], [c, d] = edge[j];
    if (b > y !== d > y && r < (c - a) * (y - b) / (d - b) + a) odd = !odd; } return odd; };
  // The underside of the lid is a mirror. What it shows stands as far behind it as the string lies below, and only
  // the stretch that the camera can find within the edge of the lid is seen.
  const mirrored = ([x, y, z]) => { const h = z - TOP - 0.012, c = Math.cos(2 * HINGE), s = Math.sin(2 * HINGE); return [x * c + h * s, y, TOP + 0.012 + x * s - h * c]; };
  const found = q => { const d = less(q, EYE), side = [Math.sin(HINGE), 0, -Math.cos(HINGE)], foot = [0, 0, TOP + 0.012], k = dot(less(foot, EYE), side) / dot(d, side),
    p = EYE.map((v, i) => v + d[i] * k); return inside([p[0] / Math.cos(HINGE), p[1]]); };
  const STRINGS = KEYS.map(({mid}, i) => {
    const long = i < CROSS ? 1.98 - 0.42 * i / CROSS : 0.054 * 1.88 ** ((87 - i) / 12), from = [mid, STRIKE - 0.03 * i / 87, HARP],
      to = i < CROSS ? [mid + 0.27 + 0.09 * i / CROSS, STRIKE + long, HARP + 0.01] : [mid - 0.12 * long, STRIKE + long, HARP];
    const near = Array.from({length: 41}, (_, k) => mirrored(from.map((v, j) => mix(v, to[j], k / 40)))).filter(found);
    return {line: line(from, to), ends: see([from, to]), place: lay(...see([from, to])),
      image: near.length > 1 && {line: line(near[0], near.at(-1)), ends: see([near[0], near.at(-1)]), place: lay(...see([near[0], near.at(-1)]))}};
  });
  const hair = ([[x, y], [u, v]], w) => { const k = Math.hypot(u - x, v - y) || 1, a = -(v - y) / k * w, b = (u - x) / k * w;
    return `M${n(x + a)} ${n(y + b)}L${n(u + a)} ${n(v + b)}L${n(u - a)} ${n(v - b)}L${n(x - a)} ${n(y - b)}Z`; };
  const sheen = ([[x, y], [u, v]], w) => { const k = Math.hypot(u - x, v - y) || 1, a = -(v - y) / k * w, b = (u - x) / k * w, [p, q] = [(x + u) / 2, (y + v) / 2];
    return `M${n(x)} ${n(y)}Q${n(p + a)} ${n(q + b)} ${n(u)} ${n(v)}Q${n(p - a)} ${n(q - b)} ${n(x)} ${n(y)}Z`; };
  // One swinging string, as long as 1 and as wide as 1 to each side.
  const SWING = 'M0 0C0.25 1 0.75 1 1 0C0.75 -1 0.25 -1 0 0Z';

  const rim = SIDE.map(([x, y]) => [x, y, TOP]), hem = SIDE.map(([x, y]) => [x, y, LOW]).reverse();
  // Legs and lyre are turned pieces seen from the front: half widths down their height, in metres. They begin where the case stops hiding them.
  const SKIRT = see([[0, 0, LOW], [WIDE, 0, LOW], ...hem.slice().reverse()]);
  const under = points => u => points.reduce((low, [x, y], i) => { const [a, b] = points[i + 1] || points[0];
    return a !== x && (u - x) * (u - a) <= 0 ? Math.max(low, y + (b - y) * (u - x) / (a - x)) : low; }, -1e3), skirt = under(SKIRT);
  const lathe = (x, y, list, from = 0, to = 1, skirt = under(SKIRT)) => {
    const [u] = at(x, y, 0), rows = list.map(([z, r]) => [at(x, y, z)[1], r * SCALE]), a = r => u - r + 2 * r * from, b = r => u - r + 2 * r * to, [, r0] = rows[0],
      [l, r] = [a(r0), b(r0)], high = Math.max(skirt(l), skirt(r)), top = u => { const v = skirt(u); return (v < -900 ? high : v) - 1; };
    return cut([[l, top(l)], [r, top(r)], ...rows.filter(([v]) => v > high).flatMap(([v, k]) => [[b(k), v]]), ...rows.filter(([v]) => v > high).map(([v, k]) => [a(k), v]).reverse()]);
  };
  const POST = [[LOW, 0.066], [0.555, 0.066], [0.545, 0.054], [0.525, 0.054], [0.515, 0.048], [0.135, 0.030], [0.128, 0.040], [0.098, 0.040], [0.09, 0.020], [0.040, 0.020]];
  const FEET = [[0.42, 2.12], [0.17, 0.36], [1.40, 0.36]], LYRE = [0.80, 0.34];
  const brick = (x, y, w, d, z, h) => face([x - w, y - d, z], [x + w, y - d, z], [x + w, y - d, h], [x - w, y - d, h]) + face([x + w, y - d, z], [x + w, y + d, z], [x + w, y + d, h],
    [x + w, y - d, h]) + face([x - w, y - d, h], [x + w, y - d, h], [x + w, y + d, h], [x - w, y + d, h]);
  const POSTS = FEET.map(([x, y]) => lathe(x, y, POST)).join(''), STANDS = [-0.075, 0.075].map(x => lathe(LYRE[0] + x, LYRE[1], [[LOW, 0.021], [0.52, 0.021], [0.14, 0.015]])).join(''),
    BOX = brick(...LYRE, 0.12, 0.05, 0.075, 0.15);
  const WHEELS = FEET.map(([x, y]) => circle(...at(x, y, 0.030), 0.024 * SCALE)).join('');
  const PEDALS = [-0.07, 0, 0.07].map(x => face([LYRE[0] + x - 0.013, LYRE[1] - 0.05, 0.095], [LYRE[0] + x + 0.013, LYRE[1] - 0.05, 0.095], [LYRE[0] + x + 0.018, LYRE[1] - 0.19, 0.06],
    [LYRE[0] + x - 0.018, LYRE[1] - 0.19, 0.06])).join('');
  const stand = [
    {d: POSTS + STANDS + BOX, role: 'body', tint: 0.62, tier: 1, tube: ''},
    {d: POSTS + STANDS + BOX, role: 'dusk', tier: 2, o: 0.45},
    {d: FEET.map(([x, y]) => lathe(x, y, POST, 0.62)).join('') + face([LYRE[0] + 0.12, LYRE[1] - 0.05, 0.075], [LYRE[0] + 0.12, LYRE[1] + 0.05, 0.075],
      [LYRE[0] + 0.12, LYRE[1] + 0.05, 0.15], [LYRE[0] + 0.12, LYRE[1] - 0.05, 0.15]), role: 'dusk', tier: 2, o: 0.6},
    {d: FEET.map(([x, y]) => lathe(x, y, POST.slice(4, 6), 0.2, 0.34)).join(''), role: 'glint', tier: 3, o: 2.4},
    {d: '', tube: FEET.map(([x, y]) => { const [u, v] = at(x, y, 0.03); return `M${n(u)} ${n(skirt(u) + 6)}V${n(v)}`; }).join(''), role: 'limb', tier: 1},
    {d: WHEELS + PEDALS, role: 'ledge', tier: 2, tube: ''},
    {d: POSTS + WHEELS, role: 'contour', fine: true, tier: 1, tube: ''},
    {d: STANDS + PEDALS, role: 'contour', fine: true, tier: 1, tube: '', hide: BOX},
    {d: BOX, role: 'contour', fine: true, tier: 1, tube: ''},
  ];

  // The stool, pushed back and turned a little, as if someone has just left.
  const STOOL = (() => {
    const c = Math.cos(0.42), s = Math.sin(0.42), p = (u, v, z) => [0.46 + u * c - v * s, -0.50 + u * s + v * c, z], [a, b] = [0.225, 0.145],
      round = z => Array.from({length: 24}, (_, i) => { const t = i / 24 * 2 * Math.PI, k = v => Math.sign(v) * Math.abs(v) ** 0.35; return p(a * k(Math.cos(t)), b * k(Math.sin(t)), z); });
    const hull = points => { const q = [...points].sort((g, h) => g[0] - h[0] || g[1] - h[1]),
      half = list => { const o = []; for (const r of list) {
          while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (r[1] - o.at(-2)[1]) - (o.at(-1)[1] - o.at(-2)[1]) * (r[0] - o.at(-2)[0]) <= 0) o.pop();
          o.push(r);
        } return o.slice(0, -1); }; return [...half(q), ...half(q.reverse())]; };
    const legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([i, j]) => p(i * (a - 0.035), j * (b - 0.035), 0)),
      post = [[0.42, 0.024], [0.38, 0.024], [0.37, 0.019], [0.02, 0.011], [0, 0.011]];
    const shell = hull(see([...round(0.50), ...round(0.40)]));
    return {legs: legs.map(([x, y]) => lathe(x, y, post, 0, 1, under(shell))).join(''), seat: cut(shell), pad: cut(see(round(0.50)))};
  })();

  const FLANK = face(...arm(WIDE), ...rim, ...hem, [WIDE, 0, LOW]);
  const band = (z, wide) => face(...SIDE.map(([x, y], i) => [x, y, z + wide * Math.sin(Math.PI * i / (SIDE.length - 1)) ** 0.7]), ...SIDE.map(([x, y]) => [x, y, z]).reverse());
  const SLIP = face([0, 0, 0.785], [0.06, 0, 0.785], [0.06, 0, 0.741], [WIDE - 0.06, 0, 0.741], [WIDE - 0.06, 0, 0.785], [WIDE, 0, 0.785], [WIDE, 0, LOW], [0, 0, LOW]);
  const FRONT_FACE = face([0, 0, 0.785], ...arm(0), ...arm(WIDE).reverse(), [WIDE, 0, LOW], [0, 0, LOW]);
  // The case as one bent tube: from the tail down, along the hem, round the keys and up the far arm.
  const CASE = line(rim.at(-1), ...hem, [WIDE, 0, LOW], [0, 0, LOW], ...arm(0));
  const well = inset(0.045), [plate, edge] = [0.062, 0.125].map(by => inset(by).map(([x, y]) => [x, Math.max(0.36, y)]));
  const DECK = face(...flat(PLAN, TOP), [0, 0.24, TOP]);
  const struts = [[0.36, 0.30], [0.62, 0.60], [0.93, 0.90], [1.2, 1.17]].map(([x, u]) => {
    const end = edge.filter(p => p[1] > 0.7 && p[0] > 0.3).reduce((best, p) => Math.abs(p[0] - u) < Math.abs(best[0] - u) ? p : best);
    return face([x - 0.011, 0.5, HARP], [x + 0.011, 0.5, HARP], [end[0] + 0.011, end[1] + 0.03, HARP], [end[0] - 0.011, end[1] + 0.03, HARP]); }).join('');
  const holes = edge.map((p, i) => [p, plate[i]]).filter((_, i) => i > 14 && i < 74 && i % 5 === 0).map(([[a, b],
    [c, d]]) => cut(see(Array.from({length: 12}, (_, k) => [(a + c) / 2 + 0.018 * Math.cos(k * Math.PI / 6), (b + d) / 2 + 0.018 * Math.sin(k * Math.PI / 6), HARP])))).join('');

  const floor = {d: 'M-1000 0H1000', role: 'ground', tier: 1};
  // The dark opening of the case as the lid mirrors it: for each depth, the stretch of lid from which the opening is seen.
  const OPEN = (() => {
    const hole = [...well, [0.045, 0.27], [WIDE - 0.045, 0.27]], eye = mirrored(EYE), near = [], far = [];
    const seen = (r, y) => { if (!inside([r, y])) return false; const p = lid(r, y), k = (TOP - eye[2]) / (p[2] - eye[2]);
      return inside([eye[0] + (p[0] - eye[0]) * k, eye[1] + (p[1] - eye[1]) * k], hole); };
    for (let i = 0; i <= 60; i++) {
      const y = mix(LIP + 0.001, 2.72, i / 60), hit = Array.from({length: 60}, (_, k) => 0.004 + 1.6 * k / 60).filter(r => seen(r, y));
      if (!hit.length) continue;
      let [r, past] = [hit.at(-1), hit.at(-1) + 0.03];
      for (let k = 0; k < 7; k++) { const half = (r + past) / 2; if (seen(half, y)) r = half; else past = half; }
      near.push(lid(hit[0], y));
      far.unshift(lid(r, y));
    }
    return near.length ? face(...near, ...far) : '';
  })();
  const sail = [
    {d: face(...LID), role: 'body', tint: 0.84, tier: 1},
    {d: RIMS, role: 'ledge', tier: 2, tube: ''},
    {d: face(...LID), role: 'dusk', tier: 2, o: 1},
    {d: face(...SAIL.filter(p => p[0] > 0.9).map(([r, y]) => lid(Math.min(r, 1.13), y)), ...SAIL.filter(p => p[0] > 0.9).map(([, y]) => lid(0.98, y)).reverse()), role: 'glint', tier: 3,
      o: 0.9},
    {d: OPEN, role: 'shade', tier: 2, flat: true, o: 0.75},
  ];
  const harp = [
    {d: DECK, role: 'body', tier: 1, tube: CASE},
    {d: '', tube: run(...arm(WIDE), ...rim), role: 'line', tier: 2},
    {d: face(...flat(well, TOP), [0.045, 0.27, TOP], [WIDE - 0.045, 0.27, TOP]), role: 'plane', tier: 2, tube: ''},
    {d: face(...flat(plate, HARP), ...flat(edge, HARP).reverse()) , role: 'accent', matte: true, tier: 2, o: 0.68, tube: ''},
    {d: struts, role: 'accent', matte: true, tier: 2, o: 0.68, tube: ''},
    {d: holes, role: 'dark', tier: 3},
    {d: STRINGS.slice(CROSS).map(s => hair(s.ends, 0.32)).join(''), role: 'glint', tier: 2, o: 1.5},
    {d: STRINGS.slice(0, CROSS).map(s => hair(s.ends, 0.5)).join(''), role: 'glint', tier: 2, o: 2},
    {d: STRINGS.filter((_, i) => i % 7 === 3).map(s => s.line).join(''), role: 'seam', tier: 2, tube: ''},
  ];
  const prop = [{d: line([1.545, 0.98, TOP], lid(1.22, 0.98)), role: 'limb', tier: 1}, {d: line([1.545, 0.98, TOP], lid(1.22, 0.98)), role: 'thread', tier: 3}];
  const DESK = face([0.36, 0.31, TOP], [1.21, 0.31, TOP], [1.18, 0.50, TOP], [0.39, 0.50, TOP]);
  const front = [
    {d: FLANK, role: 'body', tier: 1, tube: ''},
    {d: FRONT_FACE + SLIP, role: 'body', tier: 1, tube: ''},
    {d: face([0, 0.24, TOP], [WIDE - 0.06, 0.24, TOP], [WIDE - 0.06, 0.222, 0.945], [0.06, 0.222, 0.945], [0.06, 0, 0.78], ...arm(0)), role: 'dusk', tier: 2, o: 0.5},
    {d: FLANK, role: 'dusk', tier: 2, o: 0.5},
    {d: face([WIDE, 0, 0.775], ...SIDE.map(([x, y], i) => [x, y, 0.80 + 0.03 * Math.min(1, i / 9)]), ...hem, [WIDE, 0, LOW]), role: 'dusk', tier: 2, o: 0.6},
    {d: band(0.93, 0.055), role: 'glint', tier: 2, o: 3},
    // Desk folded flat, stretcher, fallboard and the arm on the far side.
    {d: DESK, role: 'glint', tier: 2, o: 1.6},
    {d: face([FIRST - 0.03, 0.222, 0.945], [LAST + 0.03, 0.222, 0.945], [LAST + 0.03, BACK + 0.002, BED], [FIRST - 0.03, BACK + 0.002, BED]), role: 'dark', tier: 2, tube: ''},
    {d: face([FIRST - 0.004, 0, 0.741], [LAST + 0.004, 0, 0.741], [LAST + 0.004, BACK + 0.004, 0.757], [FIRST - 0.004, BACK + 0.004, 0.757]), role: 'dark', tier: 2, tube: ''},
    {d: face(...arm(0.06), [0.06, 0.24, 0.775], [0.06, 0, 0.775]), role: 'dusk', tier: 2, o: 0.8},
    {d: KEYS.filter(k => !k.black).map(k => k.top).join(''), role: 'ledge', tier: 1, tube: line([FIRST, FRONT, BED], [LAST, FRONT, BED])},
    {d: KEYS.filter(k => !k.black).map(k => k.top).join(''), role: 'glint', tier: 2, o: 2.2},
    {d: face([FIRST, FRONT, BED], [LAST, FRONT, BED], [LAST, FRONT, BED - LIPS], [FIRST, FRONT, BED - LIPS]), role: 'shade', tier: 2, o: 0.55},
    {d: KEYS.filter(k => k.black).map(k => k.block).join(''), role: 'figure', tier: 2, tube: ''},
    {d: KEYS.filter(k => k.black).map(k => k.top).join(''), role: 'glint', tier: 3, o: 0.9},
    {d: SLIP, role: 'dusk', tier: 2, o: 0.4},
    {d: face(...arm(WIDE - 0.045), ...arm(WIDE).reverse()), role: 'glint', tier: 2, o: 3.2},
    // Hairlines between the white keys, for the pencil. Every piece is one straight line, because the other looks would fill a bent one.
    {d: Array.from({length: 53}, (_, i) => { const x = FIRST + i * PITCH, back = KEYS.some(k => k.black && Math.abs(k.x - x) < 0.006) ? NOTCH : BACK;
      return line([x, FRONT, BED - LIPS], [x, FRONT, BED]) + line([x, FRONT, BED], [x, back, BED]); }).join('') + line([FIRST, FRONT, BED],
      [LAST, FRONT, BED]) + line([FIRST, BACK, BED], [LAST, BACK, BED]), role: 'spoke', tier: 2, tube: ''},
  ];
  const stool = [
    {d: STOOL.legs, role: 'dark', tier: 2, tube: ''},
    {d: STOOL.legs, role: 'contour', fine: true, tier: 1, tube: ''},
    {d: STOOL.seat, role: 'body', tint: 0.10, tier: 2, tube: ''},
    {d: STOOL.seat, role: 'dusk', tier: 2, o: 0.9},
    {d: STOOL.pad, role: 'glint', tier: 2, o: 1.6},
    {d: STOOL.seat, role: 'contour', fine: true, tier: 1, tube: ''},
  ];
  const drawn = [
    {d: face(...LID), role: 'contour', tier: 1, hide: DECK + FLANK},
    {d: run(...arm(WIDE)) + run(...rim) + run(...arm(0)), role: 'contour', tier: 1},
    {d: line(rim.at(-1), hem[0]) + run(...flat(PLAN.slice(TURN, -4), TOP)), role: 'contour', fine: true, tier: 1, hide: face(...LID)},
    {d: run(...hem.slice().reverse()) , role: 'contour', tier: 1},
    {d: DESK, role: 'contour', fine: true, tier: 1, tube: ''},
    {d: SLIP, role: 'contour', fine: true, tier: 1},
    {d: line([0.06, 0.24, TOP], [WIDE - 0.06, 0.24, TOP]) + line([0.06, 0.222, 0.945], [WIDE - 0.06, 0.222, 0.945]), role: 'contour', fine: true, tier: 1},
  ];

  // Who plays. A part with one or two pitches is a drum or an effect and stays off the keyboard, unless nobody else is there.
  // A song that only knows how loud its parts are has one pitch for everything, so each part gets a key of its own.
  const scores = new WeakMap(), HUES = 9;
  function played(sound) {
    if (scores.has(sound)) return scores.get(sound);
    const keys = KEYS.map(() => []), kinds = sound.notes.map(notes => new Set(notes.map(note => note[2])).size), pitched = kinds.some(k => k > 2);
    const parts = kinds.map((k, part) => part).filter(part => kinds[part] > (pitched ? 2 : 0)), single = new Set(parts.flatMap(part => sound.notes[part].map(note => note[2]))).size < 2;
    parts.forEach((part, i) => {
      const own = KEYS.reduce((best, k, key) => !k.black && Math.abs(key - 87 * (i + 0.5) / parts.length) < Math.abs(best - 87 * (i + 0.5) / parts.length) ? key : best, 2);
      for (const [start, long, pitch, velocity] of sound.notes[part]) {
        let key = single ? own : pitch - 21;
        while (key < 0) key += 12;
        while (key > 87) key -= 12;
        keys[key].push({start, end: start + Math.max(0.09, long), part, force: velocity / 127});
      }
    });
    // A key has to come up before it can go down again.
    for (const list of keys) { list.sort((a, b) => a.start - b.start);
      list.forEach((note, i) => { if (list[i + 1]) note.end = Math.max(note.start + 0.05, Math.min(note.end, list[i + 1].start - 0.05)); }); }
    // The strings each hue has played so far, in the order they were first struck.
    const count = sound.score.parts.length, hueOf = note => Math.floor(note.part / count * HUES);
    const first = keys.map((list, key) => ({...list[0], key})).filter(note => note.start !== undefined).sort((a, b) => a.start - b.start);
    const warm = Array.from({length: HUES}, (_, hue) => first.filter(note => hueOf(note) === hue))
      .map((seen, hue) => ({hue, seen, parts: [...new Set(seen.map(note => note.part))]})).filter(w => w.seen.length);
    scores.set(sound, {keys, warm});
    return scores.get(sound);
  }
  const clip = x => Math.max(0, Math.min(1, x));
  function sounding(sound, t) {
    const out = [], count = sound.score.parts.length;
    played(sound).keys.forEach((list, key) => {
      let lo = 0, hi = list.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].start <= t) lo = mid + 1; else hi = mid; }
      for (let i = lo - 1; i >= Math.max(0, lo - 5); i--) {
        const {start, end, part, force} = list[i], weight = sound.weight[part];
        if (weight < 0.02) continue;
        const age = t - start, gone = Math.max(0, t - end), down = weight * clip(age / 0.03) * (1 - clip(gone / 0.12)) ** 2,
          ring = weight * (0.45 + 0.55 * force) * Math.exp(-age * (0.45 + 1.1 * key / 87) - gone * 2.1) * clip(age / 0.02);
        if (down > 0.01 || ring > 0.03) out.push({key, tint: part / count, down, ring, strike: Math.exp(-age * 7), level: sound.level(part, t)});
        break;
      }
    });
    return out;
  }

  // Every string that has been played keeps some warmth, so the harp and its mirror image fill with colour and cool at the end.
  function warmth(sound, t, image, strong) {
    const struck = key => image ? sheen(STRINGS[key].image.ends, 5) : hair(STRINGS[key].ends, 0.5);
    return played(sound).warm.map(({hue, seen, parts}) => ({
      d: seen.filter(note => note.start <= t && (!image || STRINGS[note.key].image)).map(note => struck(note.key)).join(''),
      role: 'light', small: true, tier: 2, tube: image ? '' : undefined, tint: (hue + 0.5) / HUES, o: strong * Math.max(...parts.map(part => sound.weight[part])),
    })).filter(p => p.d && p.o > 0.01);
  }

  Loom.forms.piano = {
    about: 'A concert grand with its lid open that plays the song by itself. Each key that goes down is a real note of the song, and its string rings under the lid until it dies away.',
    box: [800, 560], fill: [0.95, 0.96], at: 0.55, ground: 0,
    shots: [{}, {size: [2.3, 2.1], x: 0.72, sun: {at: 0.22, size: 0.6, high: 0.12}}, {size: 0.42, x: 0.30, sun: {at: 0.60, size: 1.25}}],
    draw({sound, t, grown = 0, full = 0, ebb = 0}) {
      const now = sounding(sound, t), warm = (0.12 + 0.20 * grown + 0.14 * full) * (1 - 0.85 * ebb), out = [floor, ...stand, ...sail, ...warmth(sound, t, true, warm * 0.35)];
      const swing = (place, wide, o, tint, rest) => ({d: SWING, role: 'accent', tier: 2, tint, m: place(wide), o: clip(o), tube: '', ...rest});
      // On the lacquer the light is wide and soft. It has no core, so it never looks like a second set of strings.
      for (const {key, ring, tint} of now) if (STRINGS[key].image) {
        const {place} = STRINGS[key].image;
        if (ring > 0.15) out.push(swing(place, 7 + 20 * ring, 0.20 * ring, tint), swing(place, 4 + 11 * ring, 0.26 * ring, tint));
        out.push(swing(place, 2 + 5 * ring, 0.34 * ring, tint, {tube: SWING, role: 'light', small: true}));
      }
      out.push(...harp, ...warmth(sound, t, false, warm));
      // A string swings widest when it is struck. Glass has a tube of its own for it.
      for (const {key, ring, tint} of now) {
        const {place, line} = STRINGS[key];
        if (ring > 0.15) out.push(swing(place, 4 + 9 * ring, 0.42 * ring, tint));
        out.push({d: line, role: 'thread', tier: 3, tint, o: clip(1.3 * ring)}, swing(place, 0.9 + 3 * ring, 1.5 * ring, tint, {tier: 1}),
          {d: '', tube: line, role: 'accent', tier: 2, tint, o: clip(1.3 * ring)});
      }
      out.push(...prop, ...front);
      // A key takes the light of its part, brightest at the stroke, and the lacquer behind it mirrors that light until it is lost in the dark.
      for (const {key, down, strike, tint, level} of now) if (down > 0.01) {
        const {black, block, top, glow, press} = KEYS[key], d = black ? block : top, m = press(5 * down), shine = down * clip(0.6 + 0.4 * level + 0.4 * strike);
        const lit = {role: 'accent', tier: 2, tint, tube: ''};
        out.push(...glow.map(g => ({...lit, d: g, o: (0.17 + 0.13 * strike) * shine})), {d, role: 'mass', tier: 2, tint, m, o: down});
        out.push({...lit, d, tier: 1, m, o: shine * (0.5 + 0.5 * strike)});
      }
      out.push(...stool, ...drawn);
      return out;
    },
  };
})();

// ---- forms/rooms.js
// Units: ground at y = 0, up is negative.
(function () {
  const {n, circle, box, bar, bust, rand, ease} = Loom.pen;
  const CAST = Object.keys(Loom.people);
  const casting = [[/viola|violin|bow/i, 'violinist'], [/cello|bass|weight|sub/i, 'bassist'], [/piano|upright|marimba|vibra|chord/i, 'pianist'], [/horn|brass|clarinet|trumpet/i, 'trumpeter'], [/vowel|voice|answer/i, 'couple'], [/hat|kick|keel|pulse|impact/i, 'dancer']];

  const COLS = 8, FLOORS = 4, BAY = 146, RISE = 108, BASE = 112, LEFT = -COLS * BAY / 2, TOP = -(BASE + FLOORS * RISE + 24);
  const W = 104, H = 78, across = c => LEFT + BAY * (c + 0.5), sill = f => -(BASE + f * RISE + 12);
  const homes = new WeakMap();
  function lease(sound) {
    if (homes.has(sound)) return homes.get(sound);
    const heard = sound.notes.map((x, part) => [part, x.length]).filter(([, count]) => count).sort((a, b) => b[1] - a[1]).slice(0, COLS * FLOORS).map(([part]) => part).sort((a, b) => rand(a) - rand(b));
    const list = [];
    heard.forEach((part, i) => {
      const f = Math.floor(i / COLS), c = i % COLS, {name} = sound.score.parts[part];
      // The part's own kind of neighbour if there is one, but never the same people next door.
      const near = [list[i - 1], list[i - 2], list[i - COLS], list[i - COLS + 1], list[i - COLS - 1]].map(r => r?.scene);
      const fits = who => f < FLOORS - 1 || who !== 'pianist';   // Her lamp is too tall for an arched window.
      const wish = [casting.find(([test]) => test.test(name))?.[1], ...CAST.map((_, k) => CAST[(i * 3 + k) % CAST.length])];
      list.push({part, f, x: across(c), y: sill(f), scene: wish.find(s => s && fits(s) && !near.includes(s)), flip: rand(part + 5) > 0.5 ? -1 : 1});
    });
    homes.set(sound, list);
    return list;
  }

  const each = (count, make) => Array.from({length: count}, (_, i) => make(i)).join(''), SIDES = [1, -1], both = make => SIDES.map(make).join('');
  const all = make => each(FLOORS * COLS, i => make(across(i % COLS), sill(Math.floor(i / COLS)), Math.floor(i / COLS), i % COLS));
  // The windows of the top floor are arched. `grow` draws the same opening larger, for the frame around it.
  const opening = (x, y, f, grow = 0) => f < FLOORS - 1 ? box(x - W / 2 - grow, y - H - grow, W + 2 * grow, H + grow)
    : `M${x - W / 2 - grow} ${y}H${x + W / 2 + grow}V${y - 48}A${W / 2 + grow} ${30 + grow} 0 0 0 ${x - W / 2 - grow} ${y - 48}Z`;
  const GABLE = `H-150V${TOP - 14}H-128C-112 ${TOP - 14} -104 ${TOP - 22} -96 ${TOP - 34}C-78 ${TOP - 60} -40 ${TOP - 66} 0 ${TOP - 66}C40 ${TOP - 66} 78 ${TOP - 60} 96 ${TOP - 34}C104 ${TOP - 22} 112 ${TOP - 14} 128 ${TOP - 14}H150V${TOP}`;
  const TANK = `H-452V${TOP - 80}L-410 ${TOP - 106}L-368 ${TOP - 80}V${TOP}`, EDGE = -LEFT + 12;
  const wall = roof => `M${-EDGE} 0V${TOP + 12}Q${-EDGE} ${TOP} ${12 - EDGE} ${TOP}${roof}H${EDGE - 12}Q${EDGE} ${TOP} ${EDGE} ${TOP + 12}V0`;

  // A striped awning with a scalloped hem. Every other stripe is the lighter one.
  const STRIPES = 14, awning = (x, w, odd) => each(STRIPES, i => {
    if (odd !== undefined && i % 2 !== odd) return '';
    const a = w / STRIPES, b = (w + 28) / STRIPES, [p, q, u, v] = [x + i * a, x + (i + 1) * a, x - 14 + i * b, x - 14 + (i + 1) * b];
    return `M${n(p)} -88L${n(u)} -58A${n(b / 2)} 7 0 0 0 ${n(v)} -58L${n(q)} -88Z`;
  });
  const SHOPS = [[LEFT + 26, 436], [-LEFT - 462, 436]], shop = make => SHOPS.map(([x, w]) => make(x, w)).join('');
  // Wrought iron: a rail with a belly, and a scroll in every other gap.
  const iron = (x, y, wide) => `M${x} ${y - 29}H${x + wide}M${x} ${y - 25}H${x + wide}M${x} ${y - 3}H${x + wide}` + each(Math.round(wide / 13) + 1, i => {
    const at = x + wide * i / Math.round(wide / 13);
    return `M${n(at)} ${y - 25}C${n(at + 4)} ${y - 18} ${n(at + 4)} ${y - 8} ${n(at)} ${y - 3}`;
  });
  const BALCONIES = [[0, 1, 1], [7, 1, 1], [2, 2, 2], [4, 2, 2], [0, 1, 3], [7, 1, 3]].map(([c, wide, f]) => [across(c) - 64, sill(f) + 4, BAY * wide - 18]);

  const shell = [
    // Roof: a water tank on legs, chimneys, aerials.
    {d: bar(-446, TOP, -440, TOP - 34, 2) + bar(-374, TOP, -380, TOP - 34, 2) + bar(-410, TOP, -410, TOP - 34, 2) + bar(-446, TOP - 4, -376, TOP - 32, 1) + bar(-374, TOP - 4, -444, TOP - 32, 1), role: 'dark', tier: 2, tube: ''},
    {d: `M-452 ${TOP - 32}V${TOP - 80}H-368V${TOP - 32}Z`, role: 'mass', tier: 1},
    {d: `M-460 ${TOP - 78}L-410 ${TOP - 108}L-360 ${TOP - 78}Z` + bar(-410, TOP - 106, -410, TOP - 114, 2), role: 'dark', tier: 2},
    {d: each(6, i => `M${-440 + i * 12} ${TOP - 78}V${TOP - 34}`) + `M-452 ${TOP - 44}H-368M-452 ${TOP - 66}H-368`, role: 'seam', tier: 3},
    {d: [276, 300, 450].map(x => box(x, TOP - 40, 18, 40) + box(x - 3, TOP - 42, 24, 5) + box(x + 4, TOP - 54, 10, 13)).join(''), role: 'dark', tier: 2},
    {d: `M380 ${TOP}V${TOP - 84}M362 ${TOP - 78}H398M366 ${TOP - 66}H394M370 ${TOP - 54}H390M-250 ${TOP}V${TOP - 46}M-266 ${TOP - 40}H-234`, role: 'seam', tier: 2},
    {d: wall(GABLE) + 'Z', role: 'body', tier: 1},
    {d: wall(TANK + GABLE), role: 'contour', tier: 1},
    ...Array.from({length: FLOORS}, (_, f) => ({d: box(-EDGE, -(BASE + (f + 1) * RISE), 2 * EDGE, RISE), role: 'coat', tint: 0.62 + 0.11 * f, tier: 2})),
    // Corners of dressed stone, and shade where the wall lies under something.
    {d: both(s => each(15, i => box(s > 0 ? EDGE - 26 - i % 2 * 12 : -EDGE, TOP + 24 + i * 29, 26 + i % 2 * 12, 25))), role: 'dusk', tier: 3, o: 0.26},
    {d: box(-EDGE, TOP + 9, 2 * EDGE, 13) + each(FLOORS, f => box(-EDGE, -(BASE + f * RISE) + 2, 2 * EDGE, 6)), role: 'dusk', tier: 2, o: 0.55},
    {d: box(-EDGE, TOP + 14, 26, -TOP - 14), role: 'dusk', tier: 2, o: 0.34}, {d: box(EDGE - 46, TOP + 24, 8, -TOP - 120), role: 'glint', tier: 3, o: 1.4},
    // Cornice on brackets, string courses, and a stone frame round every window.
    {d: `M${-EDGE - 12} ${TOP - 7}V${TOP + 1}H${-EDGE - 4}V${TOP + 9}H${EDGE + 4}V${TOP + 1}H${EDGE + 12}V${TOP - 7}Z`, role: 'ledge', tier: 1, tube: `M${-EDGE - 12} ${TOP}H${EDGE + 12}`},
    {d: each(43, i => box(-EDGE + 9 + i * 28, TOP + 9, 9, 10)), role: 'ledge', tier: 3, tube: ''},
    {d: each(FLOORS, f => box(-EDGE - 5, -(BASE + f * RISE + 4), 2 * EDGE + 10, 6)), role: 'ledge', tier: 1, tube: each(FLOORS, f => `M${-EDGE - 5} ${-(BASE + f * RISE + 1)}H${EDGE + 5}`)},
    {d: all((x, y, f) => opening(x, y, f, 5) + box(x - W / 2 - 9, y, W + 18, 4) + (f < FLOORS - 1 ? box(x - W / 2 - 10, y - H - 10, W + 20, 5) : '') + `M${x - 6} ${y - H - 13}L${x - 4} ${y - H + 3}H${x + 4}L${x + 6} ${y - H - 13}Z`), role: 'ledge', tier: 3, tube: ''},
    {d: all((x, y, f) => opening(x, y, f)), role: 'plane', tier: 2},
    {d: all((x, y, f, c) => { const k = 8 + (c * 5 + f * 3) % 4 * 4, at = x + ((c * 3 + f) % 5 - 2) * 9; return `M${at - k + 12} ${y - H + 8}L${at - k - 14} ${y}H${at + k - 14}L${at + k + 12} ${y - H + 8}Z`; }), role: 'glint', tier: 3, o: 0.8},
    // Curtains in the rooms where nobody is playing.
    {d: all((x, y, f, c) => both(s => (c * 7 + f * 5) % 3 ? bust([[x + s * W / 2, y - H + (f === 3 ? 34 : 0)], [x + s * (W / 2 - 20 - (c * 3 + f) % 3 * 6), y - H + (f === 3 ? 14 : 0)], [x + s * (W / 2 - 17), y - 44], [x + s * (W / 2 - 8), y - 30], [x + s * (W / 2 - 13), y - 12], [x + s * (W / 2 - 14), y], [x + s * W / 2, y]]) : '')), role: 'pane', tier: 3},
    // An oculus in the gable.
    {d: circle(0, TOP - 34, 20), role: 'ledge', tier: 2}, {d: circle(0, TOP - 34, 15.6), role: 'plane', tier: 2, tube: ''},
    // Shops and door.
    {d: shop((x, w) => box(x - 5, -64, w + 10, 64)) + 'M-58 0V-58A58 40 0 0 1 58 -58V0Z', role: 'ledge', tier: 2, tube: ''},
    {d: shop((x, w) => box(x, -60, w, 52)) + `M-46 0V-58A46 31 0 0 1 46 -58V0Z`, role: 'plane', tier: 2},
  ];
  const street = [
    {d: shop((x, w) => each(3, i => `M${n(x + w * (i + 1) / 4)} -60V-8`)), role: 'seam', tier: 2},
    {d: shop((x, w) => box(x, -8, w, 8)), role: 'dark', tier: 2, tube: ''},
    {d: 'M0 -58V0M-46 -58H46' + each(5, i => { const a = Math.PI * (i + 1) / 6; return `M0 -58L${n(46 * Math.cos(a))} ${n(-58 - 31 * Math.sin(a))}`; }) + both(s => `M${s * 8} -50H${s * 38}V-30H${s * 8}ZM${s * 8} -24H${s * 38}V-6H${s * 8}Z`), role: 'seam', tier: 3},
    {d: shop((x, w) => awning(x, w)), tube: shop((x, w) => `M${x} -88L${x - 14} -58${each(STRIPES, i => `A${n((w + 28) / STRIPES / 2)} 7 0 0 0 ${n(x - 14 + (i + 1) * (w + 28) / STRIPES)} -58`)}L${x + w} -88Z`), role: 'mass', tier: 1, tint: 0.94},
    {d: shop((x, w) => awning(x, w, 1)), role: 'ledge', tier: 2, tube: ''},
    {d: `M${-EDGE} ${TOP + 20}H${EDGE}M${-EDGE} ${-(BASE + 1)}H${EDGE}M-46 0V-58A46 31 0 0 1 46 -58V0` + shop((x, w) => `M${x} -88L${x - 14} -58${each(STRIPES, i => `A${n((w + 28) / STRIPES / 2)} 7 0 0 0 ${n(x - 14 + (i + 1) * (w + 28) / STRIPES)} -58`)}L${x + w} -88Z`), role: 'contour', fine: true, tier: 1},
  ];
  const rails = BALCONIES.map(b => iron(...b)).join(''), floorsOut = BALCONIES.map(([x, y, w]) => box(x - 4, y - 3, w + 8, 6) + [0.12, 0.5, 0.88].map(k => `M${n(x + w * k - 5)} ${y + 3}H${n(x + w * k + 5)}L${n(x + w * k)} ${y + 13}Z`).join('')).join('');
  // The café and the instrument shop stay open all night.
  const REGULARS = [['reader', 0.12], ['couple', 0.37], ['plant', 0.62], ['dreamer', 0.86], ['bassist', 0.12], ['gramophone', 0.38], ['violinist', 0.63], ['trumpeter', 0.85]];

  Loom.forms.rooms = {
    about: 'An apartment house at night. Each room belongs to one part: its light comes on while the part plays, and whoever lives there moves.',
    box: [1230, 684], fill: [0.94, 0.95], at: 0.5, ground: 0,
    shots: [{}, {size: [1.9, 1.7], x: 0.72, sun: {at: 0.12, size: 0.7, high: 0.10}}, {size: 0.5, x: 0.30, sun: {at: 0.64, size: 1.25}}],
    draw({sound, t, kick = 0}) {
      const beat = t * sound.score.bpm / 60, sway = beat * Math.PI / 2, warm = 0.66 + 0.18 * kick, out = [{d: 'M-820 0H820', role: 'ground', tier: 1}, ...shell];
      out.push({d: circle(0, TOP - 34, 13.6), role: 'light', tier: 1, small: true, tint: 0.62, o: 0.55 + 0.45 * kick}, {d: `M0 ${TOP - 50}V${TOP - 18}M-16 ${TOP - 34}H16`, role: 'seam', tier: 3});
      for (const r of lease(sound)) {
        // A lamp comes on at once and goes out slowly, so a busy part keeps its room lit instead of flashing.
        let held = 0;
        for (let k = 0; k < 14; k++) held = Math.max(held, sound.level(r.part, t - k * 0.09) * Math.exp(-k * 0.16));
        const light = ease(0.05, 0.34, held);
        if (light < 0.02) continue;
        const {strike} = sound.touch(r.part, t);
        out.push({d: opening(r.x, r.y, r.f), role: 'light', tier: 1, tint: r.part / sound.score.parts.length, o: light}, {d: Loom.people[r.scene](sway + r.part, strike), role: 'figure', tier: 1, o: light, m: [r.flip, 0, 0, 1, r.x, r.y]});
      }
      out.push({d: shop((x, w) => box(x, -60, w, 52)) + 'M-44 0V-58A44 29 0 0 1 44 -58V0Z', role: 'light', tier: 1, tint: 0.14, o: warm});
      REGULARS.forEach(([who, k], i) => { const [x, w] = SHOPS[i >> 2]; out.push({d: Loom.people[who](sway * 0.5 + i, kick * 0.5), role: 'figure', tier: 1, o: 0.94, m: [0.66, 0, 0, 0.66, x + w * k, -8]}); });
      out.push(...street, {d: floorsOut, role: 'ledge', tier: 2, tube: ''}, {d: rails, role: 'seam', tier: 2});
      // The cat goes where it likes.
      out.push({d: Loom.people.cat(sway * 0.5, kick), role: 'dark', tier: 2, tube: '', m: [0.52, 0, 0, 0.52, 204, TOP - 7]});
      return out;
    },
  };
})();

// ---- forms/salon.js
// A tall room in an old flat, with water over its floor. Three arched windows are cut out of the wall, so whatever backdrop
// stands behind it is the view: the moon, the sea, a city. Nobody is in it.
// Units: the water at y = 0, up is negative, one unit is a thousandth of the frame's height.
(function () {
  const {n, box, through, ribbon, present, about, rand} = Loom.pen, TAU = Math.PI * 2;
  const HALF = 161, CENTRES = [-510, 0, 510], WIDE = 1700, TOP = -1500, SPRING = 364, ROD = -558, TIE = -132;
  const sum = (list, make) => list.map(make).join('');
  const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

  // Everything that never moves.
  const WALL = (() => {
    const RAYS = [-60, -30, 30, 60].map(d => d * Math.PI / 180), ROWS = [-16, -132, -248];
    // An opening winds against everything else, and that cuts it out of the wall.
    const arch = (x, r) => `M${x - r} 0V${-SPRING}A${r} ${r} 0 0 1 ${x + r} ${-SPRING}V0`, holes = sum(CENTRES, x => arch(x, HALF) + 'Z');
    const band = (x, r, w) => `M${x - r - w} 0V${-SPRING}A${r + w} ${r + w} 0 0 1 ${x + r + w} ${-SPRING}V0H${x + r}V${-SPRING}A${r} ${r} 0 0 0 ${x - r} ${-SPRING}V0Z`;
    const ray = (x, a, from, to, w) => { const [s, c] = [Math.sin(a), -Math.cos(a)], p = (r, k) => `${n(x + s * r - c * k)} ${n(-SPRING + c * r + s * k)}`; return `M${p(from, w)}L${p(to, w)}L${p(to, -w)}L${p(from, -w)}Z`; };
    const frame = x => box(x - 7, -SPRING - HALF, 14, SPRING + HALF) + box(x - HALF, -SPRING - 5, HALF * 2, 10) + sum(ROWS, y => box(x - HALF, y - 2.4, HALF * 2, 4.8)) + sum([-84, 84], k => box(x + k - 2.4, -SPRING, 4.8, SPRING))
      + sum(RAYS, a => ray(x, a, 66, HALF, 2.2)) + `M${x + 68} ${-SPRING}A68 68 0 0 0 ${x - 68} ${-SPRING}H${x - 63}A63 63 0 0 1 ${x + 63} ${-SPRING}Z`;
    const bars = sum(CENTRES, x => `M${x} 0V${-SPRING - HALF}M${x - HALF} ${-SPRING}H${x + HALF}` + sum(ROWS, y => `M${x - HALF} ${y}H${x + HALF}`) + sum([-84, 84], k => `M${x + k} 0V${-SPRING}`)
      + sum(RAYS, a => `M${n(x + Math.sin(a) * 66)} ${n(-SPRING - Math.cos(a) * 66)}L${n(x + Math.sin(a) * HALF)} ${n(-SPRING - Math.cos(a) * HALF)}`) + `M${x - 66} ${-SPRING}A66 66 0 0 1 ${x + 66} ${-SPRING}`);
    // Panels stand between the windows and beyond them, and a cornice closes the wall.
    const panel = (x, k) => { const w = Math.abs(x) > 900 ? 74 : 28; return box(x - w + k, -502 + k, (w - k) * 2, 456 - k * 2); }, piers = [-1020, -765, -255, 255, 765, 1020], whole = box(-WIDE, TOP, WIDE * 2, -TOP);
    return [
      {d: whole + holes + sum(CENTRES, frame), role: 'body', tier: 1, tube: whole + holes},
      {d: '', role: 'line', tier: 2, tube: bars},
      {d: sum(CENTRES, x => arch(x, HALF)), role: 'contour', tier: 1, tube: ''}, {d: bars, role: 'contour', tier: 2, tube: '', fine: true},
      {d: sum(CENTRES, x => band(x, HALF + 12, 15)), role: 'ledge', tier: 1, tube: sum(CENTRES, x => arch(x, HALF + 22)), flat: true}, {d: sum(CENTRES, x => arch(x, HALF + 27)), role: 'contour', tier: 2, tube: '', fine: true},
      {d: sum(piers, x => panel(x, 0) + panel(x, 9)), role: 'seam', tier: 2, tube: sum(piers, x => panel(x, 0)), flat: true}, {d: sum(piers, x => panel(x, 0)), role: 'contour', tier: 2, tube: '', fine: true},
      {d: sum([[-624, 9], [-606, 4], [-588, 14]], ([y, h]) => box(-WIDE, y, WIDE * 2, h)), role: 'ledge', tier: 1, tube: `M${-WIDE} -600H${WIDE}`, flat: true}, {d: `M${-WIDE} -574H${WIDE}M${-WIDE} -612H${WIDE}`, role: 'contour', tier: 2, tube: '', fine: true},
    ];
  })();

  // A curtain falls from its rod, is gathered at the tie and opens again below it. `blow` lifts the free end into the room.
  function curtain(x, side, blow, phase) {
    const rows = [0, 0.16, 0.34, 0.52, 0.68, 0.80, 1], span = TIE - ROD, foot = -TIE;
    const at = k => {   // From the outer edge, k = 0, to the inner, k = 1.
      const high = rows.map(u => { const inner = 74 + 6 * u + 84 * u ** 2.6 + 5 * Math.sin(phase + u * 4) * (1 - u); return [x + side * (216 + (inner - 216) * k), ROD + span * u]; });
      const low = [0.18, 0.45, 0.72, 1].map(u => { const spread = 1 - (1 - u) ** 2, inner = 158 - (30 + 78 * blow) * spread - 9 * Math.sin(phase * 1.3 + u * 3) * u; return [x + side * (214 + (inner - 214) * k), TIE + foot * u - blow * 34 * u * u * k]; });
      return [...high, ...low];
    };
    const edge = at(1), back = at(0).reverse(), hem = [0.8, 0.6, 0.4, 0.2].map((k, i) => { const [a, b] = at(k).at(-1); return [a, b + (i % 2 ? 5 : -7)]; });
    const strip = (a, b) => through(at(a)) + through(at(b).reverse(), false, 'L') + 'Z';
    return {
      shape: through(edge) + through([edge.at(-1), ...hem, back[0]], false, 'L') + through(back, false, 'L') + 'Z',
      folds: sum([0.24, 0.48, 0.74], k => through(at(k))), shade: strip(0.10, 0.26) + strip(0.54, 0.68), tie: box(x + side * 187 - 33, TIE - 6, 66, 11),
    };
  }

  // The chandelier has a flame for each of the busiest parts. Its arms reach out in two rings, seen a little from below.
  const HUB = -372, TIERS = [[172, -392, 0], [98, -466, 0.5]], MOST = 18;
  const lamps = count => { const low = Math.ceil(count * 0.62); return [low, count - low].flatMap((many, tier) => Array.from({length: many}, (_, i) => { const [r, y, turn] = TIERS[tier], a = (i + 0.5 + turn) / many * TAU; return {x: r * Math.cos(a), y: y + r * 0.13 * Math.sin(a), near: Math.sin(a), tier}; })).sort((a, b) => a.near - b.near); };
  const reach = ({x, y, tier}) => { const from = tier ? HUB - 84 : HUB; return [[0, from], [x * 0.30, from + 26], [x * 0.72, y + 44], [x, y]]; };
  const STEM = `M-1.6 ${TOP}H1.6V-520C5 -512 5 -500 2 -492C9 -480 12 -462 5 -448C2 -438 3 -424 8 -414C16 -402 17 -382 9 -368C5 -358 3 -352 0 -340C-3 -352 -5 -358 -9 -368C-17 -382 -16 -402 -8 -414C-3 -424 -2 -438 -5 -448C-12 -462 -9 -480 -2 -492C-5 -500 -5 -512 -1.6 -520Z`;
  const FLAME = 'M0 -19C7 -9 7 -1 0 2C-7 -1 -7 -9 0 -19Z', hung = new WeakMap();
  function chandelier(sound) {
    if (!hung.has(sound)) {
      const count = Math.min(MOST, sound.notes.length), all = lamps(count);
      const who = sound.notes.map((list, i) => [list.length, i]).sort((x, y) => y[0] - x[0]).slice(0, count).map(([, i]) => i).sort((x, y) => x - y);
      hung.set(sound, {who, all, arms: sum(all, l => ribbon(reach(l), [2.6, 2.2, 1.9, 2.4])), wires: sum(all, l => through(reach(l))) + `M0 ${TOP}V-340`, cups: sum(all, ({x, y}) => box(x - 7, y - 2, 14, 4) + box(x - 3, y - 20, 6, 19))});
    }
    return hung.get(sound);
  }

  // Once the last full moment of the song is over it is morning, and birds go by outside. A beat of a wing is two strokes.
  function birds(ebb, bars) {
    const flight = ebb * 26;
    return ebb && sum(Array.from({length: 15}, (_, i) => i), i => {
      const k = flight * (0.055 + 0.03 * rand(i + 5)) - 0.11 * i;
      if (k < 0 || k > 1.2) return '';
      const x = -1000 + 1900 * k, y = -300 - 330 * rand(i + 31) + 22 * Math.sin(k * 9 + i), a = 11 + 9 * rand(i + 77), w = a * 0.7 * Math.sin(bars * 11 * (0.8 + 0.4 * rand(i + 9)) + i * 2);
      return `M${n(x - a)} ${n(y - w)}Q${n(x - a * 0.4)} ${n(y - a * 0.4 - w * 0.4)} ${n(x)} ${n(y)}Q${n(x + a * 0.4)} ${n(y - a * 0.4 - w * 0.4)} ${n(x + a)} ${n(y - w)}Q${n(x + a * 0.35)} ${n(y - a * 0.1 - w * 0.4)} ${n(x)} ${n(y + a * 0.2)}Q${n(x - a * 0.35)} ${n(y - a * 0.1 - w * 0.4)} ${n(x - a)} ${n(y - w)}Z`;
    });
  }

  Loom.forms.salon = {
    about: 'A tall flooded room with the backdrop in its three arched windows. The curtains blow with the voice, and the chandelier has a flame for each part.',
    box: [1, 735], fill: [1, 1], at: 0.5, ground: 0,
    shots: [{size: [1, 1.10]}, {size: [1.7, 1.5], x: 0.18}, {size: [1.9, 1.7], sun: {at: 0.55, size: 1}}],
    draw({sound, t, bars, kick, voice = [], ebb = 0, aspect = 16 / 9, frame: {size = 1, x: middle = 0.5} = {}}) {
      const out = [], put = (d, role, tier, more) => out.push({d, role, tier, ...more}), pen = (d, tier, more) => put(d, 'contour', tier, {tube: '', ...more});
      // `stars` has somebody on its hill, far to the left. Nobody is seen from this room, so a nearer hill stands there, whatever the shot.
      const hill = -462 * aspect, flock = birds(ebb, bars);
      put(`M${n(hill - 300)} 0C${n(hill - 160)} -70 ${n(hill - 90)} -104 ${n(hill)} -104C${n(hill + 110)} -104 ${n(hill + 190)} -40 ${n(hill + 330)} 0Z`, 'figure', 1, {m: [1 / size, 0, 0, 1 / size, (0.5 - middle) * aspect * 1000 / size, 0]});
      if (flock) put(flock, 'figure', 1, {small: true});
      put(sum(CENTRES, x => box(x - HALF, -23, HALF * 2, 6)), 'dark', 2, {tube: ''});
      out.push(...WALL);

      const wind = Math.min(1, 0.14 + 0.62 * Math.max(0, ...voice.map(v => present(sound, v, t))) + 0.08 * kick);
      CENTRES.forEach((x, i) => [-1, 1].forEach((side, k) => {
        const c = curtain(x, side, wind * (0.55 + 0.45 * Math.sin(bars * Math.PI / 4 + i * 1.7 + k * 2.1)), bars * Math.PI / 2 + i * 2 + k), tint = ((i * 2 + k) / 6 + 0.08) % 1;
        put(c.shape, 'accent', 1, {tint, matte: true}); put(c.shade, 'shade', 2, {o: 0.7, flat: true, tube: ''}); put(c.folds, 'line', 2, {flat: true, tint});
        put(c.tie, 'ledge', 2, {flat: true, tube: ''}); pen(c.shape, 1, {fine: true}); pen(c.folds, 2, {fine: true});
      }));

      const {who, all, arms, wires, cups} = chandelier(sound), m = about(0, TOP, 0.010 * Math.sin(bars * Math.PI / 2));
      for (const d of [STEM, arms, cups]) put(d, 'figure', 1, {m, tube: ''});
      put('', 'thread', 1, {m, tube: wires});
      all.forEach(({x, y}, i) => {
        const lit = Math.min(1, 0.42 + 0.58 * sound.level(who[i], t) + 0.3 * sound.touch(who[i], t).strike), s = 0.75 + 0.5 * lit;
        put(FLAME, 'light', 1, {m: times(m, [s, 0, 0, s, x, y - 20]), o: lit, tint: i / all.length, small: true});
      });
      return out;
    },
  };
})();

// ---- forms/tree.js
// One old plum tree that lives through the whole song.
// The trunk and the main boughs are drawn by hand and stand from the first second. Everything on them grows: each part of
// the song has a branch of its own, which carries its flowers and answers its notes.
// Units: ground at y = 0, up is negative, about 50 to the metre. The sun stands behind it, high on the right.
(function () {
  const {n, through, cut, leaf, blob, bust, bar, ribbon, circle, rand, ease} = Loom.pen;
  const TAU = Math.PI * 2, UP = -Math.PI / 2, clamp = x => Math.max(0, Math.min(1, x)), mix = (a, b, k) => a + (b - a) * k;
  const wave = x => { const i = Math.floor(x), k = x - i; return mix(rand(i), rand(i + 1), k * k * (3 - 2 * k)) * 2 - 1; };   // Slow noise, -1..1.
  const SUN = [0.62, -0.78];

  // From the base to the tip: x, y and how thick it is there. Old plum wood turns at its nodes and runs almost straight between them.
  const TRUNK = [
    [210, 6, 176], [184, -28, 126], [150, -64, 100], [94, -104, 95], [74, -156, 88], [112, -208, 74], [146, -262, 58],
    [118, -320, 46], [84, -366, 36], [104, -422, 26], [66, -468, 18], [74, -516, 11], [48, -556, 6], [50, -590, 2],
  ];
  const BOUGHS = [
    [[84, -138, 58], [22, -188, 50], [-50, -170, 42], [-112, -206, 37], [-206, -204, 30], [-280, -236, 24],
      [-356, -206, 18], [-430, -238, 12], [-504, -222, 7], [-572, -262, 2]],
    [[134, -232, 44], [196, -276, 35], [262, -270, 27], [312, -322, 20], [384, -316, 14], [434, -362, 8], [500, -366, 2]],
    [[104, -334, 32], [44, -384, 26], [-28, -372, 21], [-84, -416, 16], [-166, -406, 11], [-226, -446, 6], [-290, -440, 2]],
    [[98, -388, 26], [160, -428, 21], [180, -482, 15], [240, -512, 10], [258, -560, 5], [294, -588, 2]],
  ];
  const FORKS = [
    [0, [[-166, -206, 22], [-214, -258, 16], [-208, -306, 11], [-262, -346, 6], [-266, -388, 2]]],
    [1, [[276, -284, 22], [312, -230, 15], [370, -218, 10], [408, -178, 5], [462, -172, 2]]],
  ];
  const ROOTS = [[[160, -46, 62], [104, -26, 42], [52, -24, 27], [8, -9, 18], [-40, -8, 8]], [[196, -44, 60], [258, -24, 42], [312, -24, 26], [356, -9, 16], [398, -7, 6]]];

  // Points along a bough, closer together where it is thin: x, y, half its width to the left and right, its direction, and how far along.
  function walk(points, rough, seed = 0) {
    const out = [], at = i => points[Math.max(0, Math.min(points.length - 1, i))];
    for (let i = 0; i < points.length - 1; i++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], long = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const steps = Math.max(2, Math.round(long / Math.max(4.5, Math.min(9, b[2] * 0.4))));
      for (let k = i ? 1 : 0; k <= steps; k++) {
        const s = k / steps, S = s * s, C = S * s, on = j => (2 * C - 3 * S + 1) * b[j] + 0.3 * (C - 2 * S + s) * (c[j] - a[j]) + (3 * S - 2 * C) * c[j] + 0.3 * (C - S) * (d[j] - b[j]);
        out.push([on(0), on(1), mix(b[2], c[2], s) / 2]);
      }
    }
    let far = 0;
    return out.map(([x, y, r], i) => {
      const p = out[Math.max(0, i - 1)], q = out[Math.min(out.length - 1, i + 1)], k = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      if (i) far += Math.hypot(x - out[i - 1][0], y - out[i - 1][1]);
      const bark = side => 1 + rough * (wave(far / 19 + seed + side * 40) + 0.6 * wave(far / 7 + seed + side * 90));
      return {x, y, u: (q[0] - p[0]) / k, v: (q[1] - p[1]) / k, r, left: r * bark(1), right: r * bark(2), far};
    });
  }
  // A point across a bough. `f` runs from -1 on its right edge to 1 on its left.
  const across = (p, f) => { const r = f * (f > 0 ? p.left : p.right); return [p.x + p.v * r, p.y - p.u * r, p.r]; };
  const near = (line, [x, y]) => line.reduce((best, p, i) => { const k = Math.hypot(p.x - x, p.y - y); return k < best.k ? {k, i} : best; }, {k: Infinity, i: 0});
  function grow(parent, points, rough, seed) {
    const line = walk(points, rough, seed), {i} = near(parent.line, points[0]), p = parent.line[i], q = line[Math.min(line.length - 1, 6)];
    const kid = {line, i, side: (q.x - p.x) * p.v - (q.y - p.y) * p.u > 0 ? 1 : -1, kids: []};
    parent.kids.push(kid);
    return kid;
  }
  function plant(rough) {
    const trunk = {line: walk(TRUNK, rough, 3), kids: []}, boughs = BOUGHS.map((b, i) => grow(trunk, b, rough, 20 + i * 9));
    for (const [on, b] of FORKS) boughs.push(grow(boughs[on], b, rough, 61 + on * 9));
    return {trunk, boughs, roots: ROOTS.map((r, i) => grow(trunk, r, rough, 80 + i * 7))};
  }
  // One line round the whole tree. The pen goes up the left of a bough, out round everything that grows there, over the tip and down again.
  // It leaves out what is thinner than `least`.
  function around({line: whole, kids}, least = 0) {
    const line = whole.filter(p => p.r > least), out = [], twigs = kids.filter(k => k.i < line.length && k.line[0].r > least);
    for (const side of [1, -1]) {
      const own = side > 0 ? line : [...line].reverse(), clear = spot => { const c = near(line, spot); return c.k > line[c.i].r * 0.94; };
      const mine = twigs.filter(k => k.side === side).map(k => ({...k, i: side > 0 ? k.i : line.length - 1 - k.i, edge: around(k, least).filter(clear)}));
      mine.sort((a, b) => a.i - b.i);
      own.forEach((p, i) => {
        for (const kid of mine) if (kid.i === i) out.push(...kid.edge);
        const spot = across(p, side);
        if (!mine.some(({line: twig}) => { const c = near(twig, spot); return c.k < twig[c.i].r * 1.1; })) out.push(spot);
      });
    }
    return out;
  }
  const ends = ({line, kids}, least) => [line.findLast(p => p.r > least), ...kids.flatMap(k => ends(k, least))].filter(Boolean);
  const level = ([x, y]) => [x, Math.min(y, 3)];   // Nothing of it reaches below the ground.
  function smooth(points) {
    const mid = (a, b) => `${n((a[0] + b[0]) / 2)} ${n((a[1] + b[1]) / 2)}`;
    return `M${mid(points.at(-1), points[0])}` + points.map((p, i) => `Q${n(p[0])} ${n(p[1])} ${mid(p, points[(i + 1) % points.length])}`).join('') + 'Z';
  }
  const {trunk, boughs, roots} = plant(0.13), bare = plant(0.03).trunk;
  const OUTLINE = smooth(around(trunk).map(level)), TUBE = smooth(around(bare).map(level));
  // The pencil draws thick wood with the broad nib and thin wood with the fine one, and lifts where the tree goes into the earth.
  const THIN = 6.5, BROAD = smooth(around(trunk, THIN).map(level)), LIFTS = 'M-80 -5V60H440V-5Z' + ends(trunk, THIN).filter(p => p.r < THIN + 3).map(p => circle(p.x, p.y,
    p.r * 1.12)).join('');
  const FINE = [trunk, ...boughs].flatMap(({line}) => [1, -1].map(side => through(line.filter((p, i) => p.r <= THIN + 0.4 && (i % 2 || i === line.length - 1)).map(p => across(p, side))))).join('');

  // Where the wood turns away from the sun. The edge of the shadow is as torn as the bark.
  function shadow({line}, depth, seed) {
    const runs = [];
    let run = null;
    for (const p of line) {
      const lit = p.v * SUN[0] - p.u * SUN[1], k = depth / (lit || 1e-6), side = lit < 0 ? 1 : -1;
      if (!run || run.side !== side) runs.push(run = {side, inner: [], outer: []});
      run.outer.push(across(p, side));
      run.inner.push(across(p, Math.max(-1, Math.min(1, -k / Math.hypot(1, k) + 0.36 * wave(p.far / 11 + seed) + 0.22 * wave(p.far / 4 + seed)))));
    }
    return runs.filter(r => r.outer.length > 3).map(({outer, inner}) => cut([...outer, ...inner.reverse()].map(level))).join('');
  }
  // Long cracks that run with the grain and wind round the trunk.
  function cracks({line}, count, seed, wide) {
    return Array.from({length: count}, (_, i) => {
      const start = Math.floor(line.length * mix(0.02, 0.62, rand(i + seed))), long = 5 + Math.floor(9 * rand(i + seed + 50)), f = 1.7 * rand(i + seed + 90) - 0.95,
        turn = 0.5 * (rand(i + seed + 130) - 0.5);
      const points = line.slice(start, start + long).filter((_, k) => k % 2 === 0).map((p, k) => across(p, Math.max(-0.95, Math.min(0.95,
        f + turn * k / 4 + 0.10 * wave(k * 1.7 + i)))));
      return points.length > 2 ? ribbon(points, points.map((_, k) => wide * Math.sin(Math.PI * (k + 0.35) / points.length) * (0.5 + rand(i * 3 + k)))) : '';
    }).join('');
  }
  const all = [trunk, ...boughs, ...roots];
  const DUSK = all.map((b, i) => shadow(b, i ? 0.10 : 0.04, i * 31)).join(''), CORE = all.map((b, i) => shadow(b, i ? 0.62 : 0.5, i * 31 + 9)).join('');
  // A hollow where a bough was lost, with the lip the tree has grown around it.
  const HOLLOW = blob([[97, -196], [106, -204], [112, -191], [109, -174], [99, -160], [91, -165], [90, -181]])
    + ribbon([[82, -160], [80, -186], [92, -210], [110, -214], [121, -200]], [0.6, 2.6, 3.4, 2.4, 0.6])
    + ribbon([[118, -186], [116, -168], [104, -150], [92, -148]], [0.6, 2.8, 3, 0.6]);
  const BARK = HOLLOW + cracks(trunk, 54, 7, 3.8) + cracks(boughs[0], 24, 400, 2.8) + cracks(boughs[1], 14, 500, 2.4)
    + cracks(boughs[2], 8, 540, 2) + roots.map((b, i) => cracks(b, 9, 600 + i * 40, 2.6)).join('');

  // A branch as it grows in nature: it turns at every node, twigs leave wide on alternate sides, and young shoots go straight up.
  // Twigs are {points, from, long}: how far the branch has grown when the twig starts, and how much longer it takes.
  function branch(seed, angle, long, thick, along) {
    const twigs = [], flowers = [], r = i => rand(seed * 7.3 + i);
    function twig(x, y, a, long, w, from, depth, side, key) {
      const count = Math.max(2, Math.round(long / (depth ? 20 : 29))), points = [[x, y, depth ? w : w * 0.35]];
      for (let i = 1; i <= count; i++) {
        const k = i / count, step = long / count * (0.8 + 0.4 * r(key + i + 30)), begin = from + 0.72 * k * (depth ? 0.5 : 1);
        const way = a + (i % 2 ? 1 : -1) * side * (depth ? 0.17 : 0.27) * (0.6 + 0.8 * r(key + i)) + (depth > 1 ? 0 : 0.16 * k * Math.sin(UP - a));
        // It leaves the bough thin, along the grain, and only then has its own thickness.
        if (!depth && i === 1) points.push([x + 0.35 * step * Math.cos(way), y + 0.35 * step * Math.sin(way), w]);
        x += step * Math.cos(way); y += step * Math.sin(way);
        points.push([x, y, mix(w, 1.1, k ** 0.8)]);
        if (depth < 2 && i < count) {
          const s = (i % 2 ? 1 : -1) * side, shoot = r(key + i + 60) > 0.72, wide = way + s * (0.78 + 0.4 * r(key + i + 90));
          twig(x, y, shoot ? UP + 0.16 * (r(key + i + 70) - 0.5) : wide + 0.2 * Math.sin(UP - wide), long * (shoot ? 0.46 : 0.64 - 0.26 * k) * (0.6 + 0.6 * r(key + i + 120)),
            mix(w, 1.1, k) * 0.66, begin, depth + 1, s, key * 3.1 + i * 17);
        }
        bud(x, y, way, begin, key + i * 5, i === count);
      }
      twigs.push({points, from, long: depth ? 0.42 : 0.86});
    }
    // Flowers crowd close to the wood and leave long gaps. A few are large and stand in front, most are small, and the tips have only buds.
    // The ones on the side away from the sun lie behind, in the shade of the others.
    function bud(x, y, a, from, key, tip) {
      const many = tip ? 2 : r(key + 210) > 0.24 ? Math.floor(5 + 8 * r(key + 200)) : 0;
      for (let j = 0; j < many; j++) {
        const turn = a + TAU * (j + r(key + j + 220) * 0.8) / many, off = tip ? 3.4 * j : 2 + 15 * r(key + j + 240) ** 0.8, u = off * Math.cos(turn), v = off * Math.sin(turn);
        const f = {x: x + u, y: y + v, r: tip ? 3.6 + 1.6 * r(key + j + 260) : 5.4 + 8.8 * r(key + j + 260) ** 2, back: u * SUN[0] + v * SUN[1] < -0.8};
        if (flowers.some(g => g.back === f.back && Math.hypot(g.x - f.x, g.y - f.y) < 0.62 * (g.r + f.r))) continue;
        flowers.push({...f, turn: TAU * r(key + j + 280), flat: 0.6 + 0.4 * r(key + j + 300), lean: TAU * r(key + j + 310), from: Math.min(0.97, from + 0.06),
          late: tip ? 0.7 + 0.2 * r(key + j) : 0.72 * r(key + j + 320), most: tip || r(key + j + 330) < 0.12 ? 0.34 : 1, falls: r(key + j + 340)});
      }
    }
    // Some sit on the bough itself, to both sides of where the branch leaves it.
    [-3, -2, -1, 0, 1, 2, 3].forEach(k => bud(17 * k * along[0], 17 * k * along[1], angle, 0.05 * Math.abs(k), 700 + k * 23, false));
    twig(0, 0, angle, long, thick, 0, 0, r(1) > 0.5 ? 1 : -1, 3);
    return {twigs, flowers: flowers.sort((a, b) => a.r - b.r)};
  }
  // As much of its wood as has grown so far, 0-1.
  function sticks({twigs}, grown) {
    return twigs.map(({points, from, long}) => {
      const k = clamp((grown - from) / Math.min(long, 1 - from + 1e-6));
      if (k <= 0) return '';
      const whole = k * (points.length - 1), last = Math.min(points.length - 2, Math.floor(whole)), s = whole - last, thick = (0.4 + 0.6 * k) / 2, sides = [[], []];
      const line = [...points.slice(0, last + 1), [0, 1, 2].map(j => mix(points[last][j], points[last + 1][j], s) * (j < 2 ? 1 : 0.3 + 0.7 * k))];
      line.forEach(([x, y, w], i) => {
        const p = line[Math.max(0, i - 1)], q = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, u = -(q[1] - p[1]) / l * w * thick,
          v = (q[0] - p[0]) / l * w * thick;
        sides[0].push(`${n(x + u)} ${n(y + v)}`); sides[1].unshift(`${n(x - u)} ${n(y - v)}`);
      });
      return `M${sides[0].join('L')}L${sides[1].join('L')}Z`;
    }).join('');
  }

  // A plum flower: five round petals. `open` runs from a bud to the full flower, seen at a slant.
  const PETALS = [0, 1, 2, 3, 4];
  function flower({x, y, r, turn, flat, lean}, open, petals = PETALS) {
    const R = r * (0.36 + 0.64 * open), q = R * (1 - 0.5 * open), c = Math.cos(lean), s = Math.sin(lean);
    const at = (a, k) => { const u = k * Math.cos(a), v = k * Math.sin(a) * mix(1, flat, open); return `${n(x + u * c - v * s)} ${n(y + u * s + v * c)}`; };
    const petal = j => { const a = turn - j * TAU / 5; return `C${at(a + 0.62, R * 1.3)} ${at(a - 0.62, R * 1.3)} ${at(a - TAU / 10, q)}`; };
    return petals === PETALS ? `M${at(turn + TAU / 10, q)}${petals.map(petal).join('')}Z` : petals.map(j => `M${n(x)} ${n(y)}L${at(turn - j * TAU / 5 + TAU / 10, q)}${petal(j)}Z`).join('');
  }
  // Its petals on the sunny side, or the ones that lie in their own shade.
  const facing = (f, lit) => PETALS.filter(j => { const a = f.turn - j * TAU / 5, u = Math.cos(a), v = Math.sin(a) * f.flat,
    k = (u * Math.cos(f.lean) - v * Math.sin(f.lean)) * SUN[0] + (u * Math.sin(f.lean) + v * Math.cos(f.lean)) * SUN[1]; return lit ? k > 0.45 : k < -0.3; });
  function blossom({flowers}, grown, open, gone, deep) {
    const out = {back: '', front: '', shade: '', shine: '', heart: '', dots: ''};
    for (const f of flowers) {
      const k = Math.min(f.most, clamp((open * 1.3 - f.late) / 0.3)) * clamp((grown - f.from) * 12);
      if (k <= 0 || f.falls < gone) continue;
      out[f.back && deep ? 'back' : 'front'] += flower(f, k);
      if (f.back && !deep) out.shade += flower(f, k);
      else if (k > 0.3 && !f.back) { out.shade += flower(f, k, facing(f, false)); if (deep) out.shine += flower(f, k, facing(f, true)); }
      if (k > 0.55 && f.r > 5.4) out.heart += circle(f.x, f.y, f.r * 0.22);
      out.dots += circle(f.x, f.y, f.r * (0.14 + 0.26 * k));
    }
    return out;
  }
  const LIT = flower({x: 0, y: 0, r: 10, turn: 0.3, flat: 1, lean: 0}, 1);

  // Where a branch can start, and which way it goes. The lower trunk stays free.
  const wood = [trunk, ...boughs];
  const PLACES = wood.flatMap(({line}, w) => {
    const whole = line.at(-1).far, out = [];
    for (let far = whole * (w ? 0.2 : 0.5), side = 1; far < whole; far += 17, side = -side) {
      const p = line.find(q => q.far >= far), [x, y] = across(p, side * 0.5);
      out.push({x, y, r: p.r, along: [p.u, p.v], angle: Math.atan2(p.v * 0.7 - p.u * side * 0.8 - 0.34, p.u * 0.7 + p.v * side * 0.8 + 0.25 * Math.sign(p.x - 60))});
    }
    return out;
  });
  // Winter twigs, on the tree from the start: which bough, how far along it, and on which side.
  const WINTER = [[0, 0.62, 1], [0, 0.8, -1], [0, 0.97, 1], [1, 0.42, -1], [1, 0.6, -1], [1, 0.74, 1], [1, 0.97, -1], [2, 0.5, 1], [2, 0.72, 1], [2, 0.96, -1], [3, 0.5, -1],
    [3, 0.78, -1], [3, 0.97, -1], [4, 0.6, 1], [4, 0.95, -1], [5, 0.7, -1], [5, 0.96, -1], [6, 0.6, 1], [6, 0.96, -1]].map(([w, s, side], i) => {
    const {line} = wood[w], p = line[Math.floor(s * (line.length - 1))], [x, y] = across(p, side * 0.5), out = s > 0.9 ? 0.2 : 0.75;
    return {x, y, d: sticks(branch(300 + i, Math.atan2(p.v * 0.8 - p.u * side * out - 0.3, p.u * 0.8 + p.v * side * out), 84 - 24 * s + 26 * rand(i), Math.max(2.6, p.r * 0.7),
      [0, 0]), 1)};
  });

  // The whole song at once: when each part is first heard, which branch it gets, and which petal falls when.
  // All the blossom keeps to one quiet run of the ring. Only a flower that is struck shows the full hue of its part.
  const quiet = x => 0.92 + 0.30 * x, HUES = 3, known = new WeakMap();
  function song(sound) {
    if (known.has(sound)) return known.get(sound);
    const {duration, parts} = sound.score, heard = parts.map((_, part) => {
      let first = sound.notes[part][0]?.[0] ?? Infinity;
      for (let t = 0; t < Math.min(duration, first); t += 0.25) if (sound.measured(part, t) > 0.08) first = t;
      return {part, first};
    }).filter(p => p.first < Infinity).sort((a, b) => a.first - b.first || rand(a.part) - rand(b.part));
    let most = 0, peak = 1;
    for (let t = 0; t < duration; t += 0.5) { const s = sound.story(t); if (s.full > most + 0.01) { most = s.full; peak = Math.max(0.2, s.grown); } }
    // A few parts share the whole crown, so each of them gets several branches.
    const each = Math.max(1, Math.round(15 / Math.max(1, heard.length))), total = heard.length * each, taken = [], branches = [];
    for (let turn = 0; turn < each; turn++) for (const {part, first} of heard) {
      const i = branches.length, long = 178 * Math.min(1.1, (17 / total) ** 0.42) * (0.8 + 0.4 * rand(i + 5));
      // From the inside out, away from the branches that are there already, and near its neighbours on the ring of hues.
      let best = null, least = Infinity;
      for (const p of PLACES) {
        const x = p.x + 0.55 * long * Math.cos(p.angle), y = p.y + 0.55 * long * Math.sin(p.angle), top = p.y + 1.15 * long * Math.sin(p.angle);
        const crowd = taken.reduce((sum, q) => sum + Math.exp(-((x - q[0]) ** 2 + (y - q[1]) ** 2) / 9000), 0), out = Math.hypot((x - 60) / 520, (y + 360) / 300);
        const hue = Math.abs(((Math.atan2(-(y + 230), x - 60) - Math.PI * (1.12 - 1.24 * (part + 0.5) / parts.length)) / TAU + 1.5) % 1 - 0.5);
        const cost = 1.6 * crowd + 1.3 * out * (1 - i / total) + Math.max(0, y + 150) / 40 + Math.max(0, -640 - top) / 12 + 2.6 * hue + 0.2 * rand(i * 13 + p.x);
        if (cost < least) { least = cost; best = {...p, cx: x, cy: y}; }
      }
      taken.push([best.cx, best.cy]);
      // One that would leave the top of the picture stays shorter.
      const made = size => branch(i + 1, best.angle, size, Math.max(3.4, Math.min(9, best.r * 1.1)), best.along);
      let size = long, grown = made(size);
      while (size > 40 && best.y + Math.min(...grown.twigs.flatMap(w => w.points.map(q => q[1]))) < -672) grown = made(size *= 0.86);
      branches.push({part, turn, each, first: first + turn * 1.5, x: best.x, y: best.y, kept: {}, ...grown});
    }
    // Now and then one lets go while the song is loud. When it ends they all do.
    const petals = [], fall = (t, i, stays) => {
      const from = branches.filter(b => b.first < t - 9), b = from[Math.floor(rand(i * 3 + 1) * from.length)];
      if (!b) return;
      const f = b.flowers[Math.floor(rand(i * 5 + 2) * b.flowers.length)], x = b.x + f.x, y = b.y + f.y, low = 5 + 165 * rand(i * 7 + 3) ** 2.2, down = 46 + 26 * rand(i + 60);
      petals.push({t, x, y, low, down, stays, lands: t + (low - y) / down, i, hue: Math.floor(b.part / parts.length * HUES), size: 0.8 + 0.5 * low / 170 + 0.3 * rand(i + 8)});
    };
    const late = Math.max(0, duration - 4), rest = 4 / Math.max(1e-6, 1 - sound.story(late).ebb), start = duration - rest;
    for (let t = 12, i = 0; t < start; t += 2.1, i++) if (sound.story(t).full > 0.6 + 0.3 * rand(i)) fall(t + 2 * rand(i + 40), i, false);
    for (let i = 0; i < 170; i++) fall(start + rest * ((i + 0.5) / 170) ** 0.75, 1000 + i, true);
    const story = {branches, peak, petals: petals.sort((a, b) => a.lands - b.lands), lying: {}};
    known.set(sound, story);
    return story;
  }
  // A petal sinks in slow curves, turning over as it goes, and drifts with the wind.
  function falling({x, y, t: from, down, i, size}, t) {
    const age = t - from, w = age * 1.9 + i, px = x - 13 * age + 24 * (Math.sin(w) - Math.sin(i)), py = y + down * age + 9 * Math.sin(2 * w) - 9 * Math.sin(2 * i),
      a = 0.8 * Math.cos(w) + i, wide = 3.2 * size * (0.35 + 0.65 * Math.abs(Math.sin(w * 1.3)));
    return leaf(px - 4 * size * Math.sin(a), py + 4 * size * Math.cos(a), a, 8.4 * size, wide, 0.3);
  }
  const lies = p => { const age = p.lands - p.t, x = p.x - 13 * age + 24 * (Math.sin(age * 1.9 + p.i) - Math.sin(p.i)); return leaf(x - 5 * p.size, p.low,
    Math.PI / 2 + 0.24 * (rand(p.i + 5) - 0.5), 10 * p.size, 2.1 * p.size, 0.16); };

  // The bank the roots hold on to, with stones and grass. Its edge lies in front of them.
  const TUFTS = [-172, -164, -156, -96, -88, -20, -12, -5, 352, 362, 420, 429, 437, 446, 452].map((x, i) => leaf(x, x < 0 ? -3 : -6, (rand(i) - 0.62) * 1.1,
    16 + 17 * rand(i + 9), 2.2, 0.5 * (rand(i + 4) - 0.6))).join('');
  const BANK = bust([[-262, 5], [-214, -1], [-160, -4], [-110, -5], [-40, -10], [40, -20], [130, -27], [230, -26], [320, -18],
    [372, -9], [430, -7], [470, -4], [508, 5]]) + bust([[378, 2], [381, -11], [392, -18], [409, -17], [419, -9], [424, 2]]) + TUFTS;
  const LIP = blob([[-262, 4], [-180, 1], [-110, 1], [-52, -3], [0, 0], [60, -6], [120, -12], [170, -7], [236, -12], [300, -4], [350, -5], [420, 0], [508, 4], [420, 9], [300,
    10], [230, 15], [90, 17], [-10, 11], [-120, 9]]);

  // A swing on the low bough, and someone who comes every year. She faces right, with the seat at the origin.
  const HUNG = boughs[0].line[near(boughs[0].line, [-243, -220]).i], ROPE = -HUNG.y - 46;
  const ROPES = [-1, 1].map(side => bar(side * 3, -ROPE, side * 6.5, 1, 0.6)).join('');
  const RIDER = ROPES + cut([[-13, 0], [13, 0], [13, 2.6], [-13, 2.6]]) + circle(-6, -44, 5.6) + blob([[-2, -49.4], [-8, -50.6], [-12.6, -46], [-12, -40], [-16, -33], [-22,
    -27], [-14, -29], [-8.6, -36], [-7, -43]]) + bar(-6.4, -40, -7, -34, 1.9)
    + ribbon([[-7, -32], [0, -26], [6, -34]], [3.6, 3, 2.6]) + ribbon([[21, 6], [27, 17], [31, 25], [37, 26]], [4, 3.2, 2.4, 2]);
  const DRESS = blob([[-3, -35.6], [-9.6, -36], [-12, -28], [-10, -18], [-12.4, -7], [-9, 0.4], [4, 1], [12, 6], [20, 13], [30, 9], [26, -1], [16, -7], [5, -8], [-1, -18],
    [-1.4, -28]]);

  const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  const on = (m, x, y, a, k = 1) => times(m, [k * Math.cos(a), k * Math.sin(a), -k * Math.sin(a), k * Math.cos(a), x, y]);

  Loom.forms.tree = {
    about: 'An old plum tree that grows over the whole song. Every part has a branch of its own, which grows when the part is first heard, and each note lights a flower on it. '
      + 'The tree is in full blossom where the song is fullest, and at the end the petals fall.',
    box: [1380, 725], fill: [0.96, 0.96], at: 0.52, ground: 0,
    shots: [{}, {size: [2.4, 2.2], x: 0.74, sun: {at: 0.30, size: 0.6, high: 0.12}}, {size: 0.5, x: 0.30, sun: {at: 0.62, size: 1.25}}],
    draw({sound, t, flow = 0, kick = 0, grown = 0, full = 0, ebb = 0}) {
      const bars = flow * 4, wind = 0.6 * Math.sin(bars * TAU / 4) + 0.4 * Math.sin(bars * TAU / 2.5 + 1);
      const count = sound.score.parts.length, {branches, peak, petals, lying} = song(sound);
      // The whole tree leans by a hair and the kick weighs on its long bough. The roots stay where they are.
      const sway = [1, -0.0035 * kick, -0.006 * wind, 1, 0, 0], ripe = Math.min(1, grown / peak), bloom = clamp(0.62 * ripe + 0.42 * full),
        gone = Math.round(24 * ebb ** 1.3 * 0.98) / 24;
      const deep = branches.length <= 24;   // In a crowded crown each branch makes do with fewer layers.
      const out = [{d: 'M-620 0H640', role: 'ground', tier: 1}, {d: BANK, role: 'dark', tier: 2, tube: ''}], front = [], lit = [];
      WINTER.forEach((w, i) => out.push({d: w.d, role: 'figure', tube: '', tier: 2, m: on(sway, w.x, w.y, 0.018 * wind + 0.012 * Math.sin(bars * TAU / 2 + i * 1.9))}));
      branches.forEach((b, i) => {
        const age = t - b.first, {kept} = b, weight = sound.weight[b.part];
        if (age < 0) return;
        const size = Math.round(90 * (0.74 * ease(0, 7, age) + 0.26 * ripe)) / 90, open = Math.round(24 * bloom * ease(1.5, 12, age)) / 24, key = `${size}|${open}|${gone}`;
        if (kept.key !== key) {
          const ready = b.flowers.filter(f => f.from < size && f.most === 1 && f.r > 5).sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y));
          Object.assign(kept, {key, wood: sticks(b, size), out: ready, ...blossom(b, size, open, gone, deep)});
        }
        // The last few notes that belong to this branch. Low ones sit near the bough and high ones at its tips.
        const notes = sound.notes[b.part], struck = [];
        for (let j = sound.after(notes, t) - 1; j >= 0 && struck.length < 2 && t - notes[j][0] < 6; j--) {
          const since = t - notes[j][0], glow = Math.max(Math.exp(-since * 2.8), since < notes[j][1] ? 0.55 : 0.55 * Math.exp(-(since - notes[j][1]) * 5));
          if (j % b.each === b.turn && glow > 0.04) struck.push({since, glow: glow * (0.5 + notes[j][3] / 254) * weight, at: (sound.place(b.part,
            notes[j]) ?? rand(j)) * 0.86 + 0.14 * rand(j + 7)});
        }
        // Each of them sends a small shiver through it.
        const shiver = struck.reduce((sum, {since}) => sum + 0.016 * Math.sin(since * 15) * Math.exp(-since * 4), 0) * weight;
        const m = on(sway, b.x, b.y, 0.022 * wind + 0.014 * Math.sin(bars * TAU / 2 + i * 1.3) + shiver), tint = quiet(b.part / count), seen = 0.12 + 0.88 * weight,
          awake = sound.level(b.part, t);
        out.push({d: kept.back, role: 'accent', matte: true, tint, tube: '', tier: 2, m, o: 0.92 * seen}, {d: kept.back, role: 'shade', tube: '', tier: 2, m, o: 0.42 * seen},
          {d: kept.wood, role: 'figure', tube: '', tier: 2, m});
        front.push({d: kept.front, role: 'accent', matte: true, tint, tube: '', tier: 2, m, o: 0.92 * seen}, {d: kept.shade, role: 'shade', tube: '', tier: 2, m,
          o: 0.3 * seen}, {d: kept.shine, role: 'glint', tier: 3, m, o: 2.6 * seen});
        front.push({d: kept.heart, tube: kept.dots, role: 'light', small: true, tint, tier: 2, m, o: (0.55 + 0.45 * awake) * seen});
        for (const {since, glow, at} of struck) {
          const f = kept.out[Math.floor(at * kept.out.length)] || {x: 0, y: 0, r: 8, turn: 0};
          lit.push({d: LIT, role: 'light', tint: b.part / count, tier: 1, m: on(m, f.x, f.y, f.turn, Math.max(8, f.r) / 10 * (0.7 + 0.75 * (1 - Math.exp(-since * 22)))),
            o: glow, since});
        }
      });
      // The main wood stands in front of the branches that come out from behind it.
      out.push({d: OUTLINE, tube: TUBE, role: 'body', tier: 1, m: sway}, {d: DUSK, role: 'dusk', tier: 2, m: sway, o: 0.8}, {d: CORE, role: 'dark', tube: '', tier: 2, m: sway,
        o: 0.55}, {d: BARK, role: 'dark', tube: '', tier: 2, m: sway, o: 0.8});
      out.push({d: BROAD, hide: LIFTS, tube: '', role: 'contour', tier: 1, m: sway}, {d: FINE, tube: '', role: 'contour', fine: true, tier: 1, m: sway}, {d: LIP, role: 'dark',
        tube: '', tier: 2});
      const seat = on(on(sway, HUNG.x, HUNG.y + HUNG.r * 0.6, -(0.10 + 0.12 * full) * Math.sin(bars * TAU / 2)), 0, ROPE, 0);
      out.push({d: RIDER, tube: '', role: 'figure', tier: 2, m: seat}, {d: DRESS, tube: '', role: 'accent', matte: true, tint: 0.02, tier: 2, m: seat}, {d: '',
        tube: `M-3 ${n(-ROPE)}L-6.5 1M3 ${n(-ROPE)}L6.5 1M-13 1H13`, role: 'line', tier: 2, m: seat});
      out.push(...front, ...lit.sort((a, b) => a.since - b.since).slice(0, 20));

      const air = Array(HUES).fill(''), landed = petals.findLastIndex(p => p.lands <= t) + 1, first = petals.findIndex(p => p.stays || p.lands > t - 24),
        key = `${first}|${landed}`;
      for (const p of petals) if (p.t < t && p.lands > t) air[p.hue] += falling(p, t);
      if (lying.key !== key) Object.assign(lying, {key, d: air.map((_, hue) => petals.slice(Math.max(0, first), landed).filter(p => p.hue === hue).map(lies).join(''))});
      const afloat = [1, 0, 0, 1, 5 * Math.sin(bars * TAU / 8), 0];
      air.forEach((d, hue) => out.push({d: lying.d[hue], tube: '', role: 'accent', matte: true, tint: quiet((hue + 0.5) / HUES), tier: 2, m: afloat, o: 0.85}, {d,
        role: 'light', small: true, tint: quiet((hue + 0.5) / HUES), tier: 2, o: 0.95}));
      return out.filter(p => p.d || p.tube);
    },
  };
})();

// ---- forms/whale.js
// Whales. Each outline is redrawn along a spine in every frame. Units: horizon at y = 0, up is negative. They swim to the left.
(function () {
  const {n, circle, bar: rod, bust, blob, ribbon, leaf, through, rand, ease} = Loom.pen;
  const TAU = Math.PI * 2, LONG = 900;
  const curve = (xs, ys) => s => {
    let i = 0;
    while (i < xs.length - 2 && s > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], k = Math.max(0, Math.min(1, (s - xs[i]) / h)), m = j => j <= 0 || j >= xs.length - 1 ? 0 : (ys[j + 1] - ys[j - 1]) / (xs[j + 1] - xs[j - 1]);
    return (2 * k ** 3 - 3 * k * k + 1) * ys[i] + (k ** 3 - 2 * k * k + k) * h * m(i) + (3 * k * k - 2 * k ** 3) * ys[i + 1] + (k ** 3 - k * k) * h * m(i + 1);
  };
  // A body around a spine. `at(s, off)` is a point beside it, `s` from the head at 0 to the tail at 1 and `off` toward the belly, and `run` a row of them.
  const along = (spine, e = 0.01) => {
    const at = (s, off = 0) => {
      const [x, y] = spine(s), [a, b] = spine(s - e), [c, d] = spine(s + e), k = Math.hypot(c - a, d - b) || 1;
      return [x - (d - b) / k * off, y + (c - a) / k * off];
    };
    return {at, run: (from, to, count, off) => Array.from({length: count + 1}, (_, i) => { const s = from + (to - from) * i / count; return at(s, off(s)); })};
  };
  const join = p => p.map(n).join(' '), place = (x, y, a, k = 1, squash = 1) => [k * Math.cos(a), k * Math.sin(a), -k * squash * Math.sin(a), k * squash * Math.cos(a), x, y];
  const moved = (m, points) => points.map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  // Tail flukes as a continuation of a line that arrives along the back. They tilt against the stroke, so they open and close as the tail passes level.
  const BEND = [[14, -14, 42, -34, 66, -92], [76, -124, 108, -150, 146, -160], [128, -122, 118, -72, 92, -10], [116, 38, 122, 78, 142, 112], [104, 106, 78, 86, 64, 60], [42, 28, 14, 13, -22, 9]];
  function flukes(at, swing, size = 1) {
    const tail = at(1), before = at(0.96), m = place(...tail, Math.atan2(tail[1] - before[1], tail[0] - before[0]) + 0.3 * swing, size), open = 0.72 + 0.28 * Math.abs(swing);
    return BEND.map(c => 'C' + moved(m, [0, 2, 4].map(i => [c[i], c[i + 1] * (Math.abs(c[i + 1]) > 20 ? open : 1)])).map(join).join(' ')).join('');
  }
  // The parts of the song as spots on a flank.
  const spots = ({sound, t}, at, off, [from, to], size = 1) => sound.notes.flatMap((notes, part) => {
    if (!notes.length) return [];
    const s = from + (to - from) * rand(part + 21), level = sound.level(part, t), {strike} = sound.touch(part, t);
    return [{d: circle(...at(s, off(s, rand(part + 57))), (1.8 + 2.6 * level + 4.5 * strike * level) * size), role: 'accent', tint: part / sound.score.parts.length, tier: 2, o: 0.22 + 0.78 * level}];
  });
  // Somebody has rowed out to see it. Everything about the size of the animal is said by this boat.
  function boat({sound, t, kick = 0}, x) {
    const wave = t * sound.score.bpm / 480, rock = 0.05 * Math.sin(wave * TAU * 2), m = [Math.cos(rock), Math.sin(rock), -Math.sin(rock), Math.cos(rock), x + 30 * Math.sin(wave * 0.35), 3 + 1.6 * Math.sin(wave * TAU * 2 + 1)];
    return [{d: 'M-34 -9C-20 -6 18 -6 32 -10C28 1 18 5 0 5C-18 5 -30 1 -34 -9Z' + bust([[-13, -6], [-12.4, -15], [-9, -20], [-4.6, -19], [-2, -13], [2, -6]]) + circle(-5.6, -24, 3.7, 4.2) + rod(-7, -17, 5, -21, 1.3) + rod(5, -21, 20, -7, 0.8) + rod(25, -9, 25, -35, 0.7) + rod(25, -35, 31, -36, 0.6), role: 'dark', tier: 2, tube: 'M-34 -9H32C28 1 18 5 0 5C-18 5 -30 1 -34 -9ZM25 -9V-35H31', m}, {d: circle(31, -31, 3.6), role: 'light', small: true, tint: 0.10, tier: 1, o: 0.7 + 0.3 * kick, m}];
  }
  // Rings that open on the water around `x`, one for each beat of the bar.
  const rings = (t, bpm, x, wide) => Array.from({length: 4}, (_, j) => { const q = (t * bpm / 240 + j / 4) % 1, w = wide * (0.5 + 1.1 * q); return {d: `M${n(x - w)} ${n(5 + 40 * q)}Q${n(x)} ${n(12 + 62 * q)} ${n(x + w)} ${n(5 + 40 * q)}`, role: 'air', tier: 2, o: 0.9 * Math.sin(Math.PI * q)}; });

  const S = [0, 0.03, 0.10, 0.22, 0.36, 0.52, 0.70, 0.86, 1];
  const back = curve(S, [4, 20, 36, 56, 70, 66, 42, 20, 11]), belly = curve(S, [6, 34, 74, 110, 112, 78, 38, 17, 10]), lip = curve([0, 0.08, 0.18, 0.26], [6, 10, 26, 24]);

  Loom.forms.whale = {
    about: 'A humpback crossing the sky. One slow wave runs down its spine every two bars, and the spots on its flank are the parts of the song. A rowing boat waits below.',
    box: [1240, 640], fill: [0.94, 0.94], at: 0.5, ground: 0, floats: true, middle: 330,
    shots: [{}, {size: [2, 1.8], x: [1.02, 0.82], sun: {at: 0.24, size: 0.6, high: 0.16}}, {size: 0.42, x: [0.38, 0.30], sun: {at: 0.64, size: 1.25}}],
    draw({sound, t, kick = 0}) {
      const bar = t * sound.score.bpm / 240, wave = bar / 2, y0 = -372 - 20 * Math.sin(wave * TAU * 0.5);
      const spine = s => [-LONG * 0.53 + LONG * s, y0 + 5 * Math.sin(wave * TAU + 0.6) * (1 - s) + 78 * Math.max(0, s) ** 2.1 * Math.sin(TAU * (0.42 * s - wave)) - 26 * s * s];
      const {at, run} = along(spine);
      const top = [run(0, 0.625, 17, s => -back(s)), run(0.69, 0.97, 9, s => -back(s))], under = run(0.92, 0, 25, belly);
      const FLUKES = flukes(at, 1.8 * 0.55 * Math.cos(TAU * (0.42 - wave)) / 0.99);
      // Back, flukes and belly are one line, so no material can show a joint.
      const r1 = top[1][0], [t0, t1] = [at(0.672, -back(0.672) - 34), at(0.655, -back(0.655) - 22)];
      const HOOK = `Q${join(t1)} ${join(t0)}Q${join(at(0.668, -back(0.668) - 8))} ${join(r1)}`;
      const HULL = through(top[0]) + HOOK + through(top[1], false, 'L') + FLUKES + through(under, false, 'L') + 'Z';
      const [fx, fy] = at(0.30, 74), beat = 0.30 * Math.sin(wave * TAU + 0.9);
      const FIN = 'M-34 -8C-20 40 6 96 52 146C84 180 124 204 164 214C172 200 160 188 156 176C142 168 140 154 128 146C116 138 116 122 104 112C92 100 90 84 78 68C62 46 50 22 38 2C28 -22 -26 -30 -34 -8Z';
      const chin = run(0.004, 0.5, 18, s => s < 0.26 ? lip(s) : 24 + (belly(s) - 24) * ((s - 0.26) / 0.24) ** 1.5), throat = run(0.5, 0.004, 18, belly);
      const pleats = [0.2, 0.4, 0.6, 0.8].map((k, i) => through(run(0.03 + 0.012 * i, 0.44 - 0.035 * Math.abs(i - 1), 12, s => { const a = s < 0.26 ? lip(s) : 24 + (belly(s) - 24) * ((s - 0.26) / 0.24) ** 1.5; return a + (belly(s) - a) * k; })));
      const far = place(fx + 58, fy - 16, beat * 0.7 - 0.55, 0.74), near = place(fx, fy, beat);
      // The pencil lifts where the near fin passes in front.
      const hide = `M${Loom.lines.apply(near, Loom.lines.flatten(FIN))[0].points.map(join).join('L')}Z`;
      const out = [
        {d: FIN, role: 'dark', tier: 2, m: far},
        {d: HULL, role: 'body', tier: 1},
        // The underside is in shade, and the sky lies along the back.
        {d: through([...run(0.20, 0.93, 16, s => belly(s) * 0.30), ...run(0.93, 0.20, 16, belly)], true), role: 'dusk', tier: 2, o: 0.5},
        {d: through([...run(0.05, 0.60, 14, s => -back(s) * 0.94), ...run(0.60, 0.05, 14, s => -back(s) * (0.94 - 0.24 * Math.sin(Math.PI * (s - 0.05) / 0.55)))], true), role: 'glint', tier: 3, o: 1.8},
        {d: through([...chin, ...throat], true), role: 'ledge', flat: true, tier: 2},
        {d: pleats.join(''), role: 'seam', tier: 2}, {d: pleats.join(''), role: 'contour', fine: true, hide, tier: 1},
        {d: through(chin.slice(0, 10)), role: 'seam', tier: 2}, {d: through(chin.slice(0, 13)), role: 'contour', fine: true, hide, tier: 1},
        {d: circle(...at(0.215, 6), 4.6, 4), role: 'dark', flat: true, tier: 2}, {d: circle(...at(0.215, 6), 4.6, 4), role: 'figure', tier: 1},
      ];
      out.push(...spots({sound, t}, at, (s, side) => -back(s) * 0.82 + (back(s) + belly(s) * 0.18) * side, [0.24, 0.90]));
      out.push({d: FIN, role: 'mass', tier: 1, m: near},
        {d: 'M-34 -8C-20 40 6 96 52 146C84 180 124 204 164 214C122 188 94 164 68 132C36 92 12 50 -6 0Z', role: 'shade', flat: true, tier: 2, m: near, o: 0.8}, {d: [[42, 8], [56, 30], [72, 54], [88, 74], [104, 94], [122, 124]].map(([x, y]) => circle(x - 7, y + 4, 3.4)).join(''), role: 'ledge', flat: true, tier: 3, m: near, o: 0.8},
         {d: HULL, role: 'contour', hide, tier: 1}, {d: FIN, role: 'contour', tier: 1, m: near});
      out.push(...boat({sound, t, kick}, -286));
      return out;
    },
  };

  // ---- Its kin

  const far = {size: 0.42, x: [0.36, 0.30], sun: {at: 0.64, size: 1.25}};

  // Sperm whales sleep upright, like standing stones. The big one drifts nearest, and the others hang behind it.
  const headBack = curve([-0.03, -0.012, 0.03, 0.14, 0.30, 0.42, 0.56, 0.70, 0.86, 1], [32, 60, 74, 80, 78, 75, 66, 47, 24, 13]);
  const headBelly = curve([-0.03, -0.012, 0.03, 0.14, 0.27, 0.40, 0.56, 0.70, 0.86, 1], [22, 40, 45, 40, 66, 90, 82, 52, 23, 12]);
  function sleeper(m, bar, phase, kick) {
    const sway = 0.05 * Math.sin(bar * TAU / 4 + phase), spine = s => { const a = Math.PI / 2 - 0.10 + sway - 0.16 * s, k = 570 * s; return [k * Math.cos(a) + 16 * Math.sin(TAU * (0.5 * s - bar / 4) + phase) * s * s, k * Math.sin(a)]; };
    const {at, run} = along(spine), ridge = s => headBack(s) + (s > 0.60 && s < 0.90 ? 5 * Math.abs(Math.sin((s - 0.60) * Math.PI / 0.05)) * (0.90 - s) / 0.30 + 15 * Math.exp(-(((s - 0.615) / 0.018) ** 2)) : 0);
    const HULL = through(run(-0.03, 0.97, 64, s => -ridge(s))) + flukes(at, 0.7 + 0.2 * Math.sin(bar * TAU / 4 + phase), 0.82) + through(run(0.93, -0.03, 32, headBelly), false, 'L') + 'Z';
    const jaw = [...run(0.265, 0.035, 10, s => 42 + 12 * ((s - 0.035) / 0.23)), ...run(0.03, 0.30, 11, s => 54 + 24 * ((s - 0.03) / 0.27) ** 0.8)];
    return {at, run, HULL, JAW: through(jaw, true), m, ridge};
  }
  Loom.forms['sperm-whale'] = {
    kin: 'whale', about: 'Sperm whales asleep, upright in the sky like standing stones. They sway once in four bars, and the parts of the song run down the flank of the nearest.',
    box: [860, 720], fill: [0.94, 0.96], at: 0.46, ground: 0, floats: true, middle: 350,
    shots: [{}, {size: [1.7, 1.55], x: 0.66, sun: {at: 0.22, size: 0.7, high: 0.1}}, {size: [0.5, 0.56], x: 0.30, sun: {at: 0.62, size: 1.25}}],
    draw(motion) {
      const {sound, t, kick = 0} = motion, bar = t * sound.score.bpm / 240, lift = y => y - 8 * Math.sin(bar * TAU / 4), out = [];
      // Two more sleep further off, and a calf lies along its mother.
      for (const [x, y, k, phase, turn] of [[-330, -560, 0.62, 2, 1], [330, -640, 0.74, 4, -1]]) {
        const w = sleeper([k * turn, 0, 0, k, x, lift(y)], bar, phase, kick);
        out.push({d: w.HULL, role: 'body', tint: 0.70 + 0.05 * phase, tier: 1, m: w.m}, {d: through([...w.run(0.05, 0.90, 14, s => headBelly(s) * 0.25), ...w.run(0.90, 0.05, 14, headBelly)], true), role: 'shade', flat: true, tier: 2, m: w.m, o: 0.7},
          {d: w.HULL, role: 'contour', fine: true, tier: 1, m: w.m, o: 0.8});
      }
      const near = sleeper([1, 0, 0, 1, 6, lift(-706)], bar, 0, kick), {at, run, HULL, JAW, m} = near;
      const wrinkles = [0.16, 0.40, 0.64, 0.86].map((k, i) => through(run(0.40 + 0.05 * (i % 2), 0.84 - 0.09 * i, 26, s => -near.ridge(s) * 0.72 + (near.ridge(s) * 0.72 + headBelly(s) * 0.62) * k + 1.3 * Math.sin(s * 60 + i * 2.1)))).join('');
      const FIN = 'M-22 -10C-30 22 -22 62 2 88C18 100 38 96 40 78C44 50 36 18 22 -6C12 -20 -14 -22 -22 -10Z', fin = place(...at(0.335, 44), 0.18 + 0.10 * Math.sin(bar * TAU / 4 + 1));
      out.push({d: JAW, role: 'ledge', tier: 2, m}, {d: JAW, role: 'contour', fine: true, tier: 1, m}, {d: HULL, role: 'body', tier: 1, m},
        {d: through([...run(0.02, 0.92, 22, s => headBelly(s) * 0.18), ...run(0.92, 0.02, 22, headBelly)], true), role: 'dusk', tier: 2, m, o: 0.5},
        {d: through([...run(0.01, 0.58, 16, s => -headBack(s) * 0.93), ...run(0.58, 0.01, 16, s => -headBack(s) * (0.93 - 0.30 * Math.sin(Math.PI * (s - 0.01) / 0.57)))], true), role: 'glint', tier: 3, m, o: 1.9},
        // The whole front of the head is one great case, and old squid have written on it.
        {d: through([at(0.315, -66), at(0.335, -30), at(0.325, 8), at(0.29, 40)]) + through(run(0.05, 0.20, 5, s => 20 + 30 * (s - 0.05))), role: 'seam', tier: 2, m}, {d: wrinkles, role: 'seam', tier: 2, m, o: 0.8},
        {d: [[0.06, -30], [0.10, -8], [0.15, -38], [0.19, -14], [0.23, -44]].map(([s, off], i) => circle(...at(s, off), 5 + i % 3 * 2) ).join(''), role: 'line', tier: 3, m}, {d: wrinkles, role: 'contour', fine: true, tier: 1, m, o: 0.6},
        {d: circle(...at(0.292, 26), 4.2, 4.8), role: 'dark', flat: true, tier: 2, m}, {d: circle(...at(0.292, 26), 4.2, 4.8), role: 'figure', tier: 1, m});
      out.push(...spots(motion, at, (s, side) => -near.ridge(s) * 0.70 + (near.ridge(s) * 0.70 + headBelly(s) * 0.2) * side, [0.34, 0.90], 1.1).map(p => ({...p, m})));
      const fm = Loom.lines && [fin[0], fin[1], fin[2], fin[3], fin[4] + m[4], fin[5] + m[5]];
      out.push({d: FIN, role: 'mass', tier: 1, m: fm}, {d: 'M22 -6C36 18 44 50 40 78C38 96 18 100 2 88C24 84 30 40 22 -6Z', role: 'shade', flat: true, tier: 2, m: fm, o: 0.8}, {d: HULL, role: 'contour', tier: 1, m}, {d: FIN, role: 'contour', tier: 1, m: fm});
      // What breath they keep goes up in single bubbles.
      const [hx, hy] = at(-0.03, -30);
      out.push({d: Array.from({length: 7}, (_, i) => { const q = (bar / 4 + i / 7) % 1; return circle(hx + m[4] - 24 + 14 * Math.sin(q * 9 + i), hy + m[5] - 6 - 60 * q, (1.5 + 3.4 * q) * (1 - ease(0.8, 1, q)) + 0.1); }).join(''), role: 'ledge', flat: true, small: true, tier: 2, o: 0.8}, ...boat(motion, -210));
      return out;
    },
  };

  // An orca and her calf. The white is what makes them, so it is drawn as carefully as the outline.
  const oBack = curve([0, 0.02, 0.08, 0.18, 0.32, 0.50, 0.68, 0.86, 1], [3, 15, 34, 55, 70, 68, 45, 20, 12]), oBelly = curve([0, 0.02, 0.08, 0.18, 0.32, 0.50, 0.68, 0.86, 1], [5, 16, 34, 56, 74, 76, 50, 19, 11]);
  const PADDLE = 'M-30 -14C-44 26 -40 78 -8 122C14 148 46 150 56 126C66 94 54 40 34 2C22 -22 -20 -32 -30 -14Z';
  function orca(long, wave, x0, y0, tall) {
    const spine = s => [x0 + long * s, y0 + 6 * Math.sin(wave * TAU + 0.6) * (1 - s) + 0.082 * long * s ** 2 * Math.sin(TAU * (0.42 * s - wave)) - 0.10 * long * Math.sin(Math.PI * s) + 0.03 * long * s];
    const k = long / 760, b = s => oBack(s) * k, u = s => oBelly(s) * k, {at, run} = along(spine), h = tall * k, up = (s, more) => join(at(s, -b(s) - more * h));
    const FIN = `C${up(0.40, 0.18)} ${up(0.445, 0.80)} ${up(0.485, 1)}C${up(0.475, 0.62)} ${up(0.485, 0.20)} ${join(at(0.535, -b(0.535)))}`;
    const HULL = through(run(0, 0.365, 14, s => -b(s))) + FIN + through(run(0.535, 0.97, 13, s => -b(s)), false, 'L') + flukes(at, 0.95 * Math.cos(TAU * (0.42 - wave)), 0.80 * k) + through(run(0.92, 0, 25, u), false, 'L') + 'Z';
    const patch = (s, off, long_, wide, a) => { const [x, y] = at(s, off * k), [p, q] = at(s + 0.02, off * k), turn = Math.atan2(q - y, p - x) + a, c = Math.cos(turn), z = Math.sin(turn); return blob([[-1, 0.1], [-0.5, -0.8], [0.3, -0.9], [1, -0.1], [0.4, 0.75], [-0.5, 0.7]].map(([i, j]) => [x + (i * long_ * c - j * wide * z) * k, y + (i * long_ * z + j * wide * c) * k])); };
    // White from the chin to the belly, with one wave of it thrown up along the flank.
    const under = [...run(0.006, 0.16, 7, s => (7 + 60 * s) * k), ...run(0.20, 0.44, 7, s => u(s) * (0.50 + 0.9 * (s - 0.2))), at(0.53, u(0.53) * 0.60), at(0.62, u(0.62) * 0.05), at(0.71, -u(0.71) * 0.12), at(0.685, u(0.685) * 0.38), at(0.70, u(0.70) * 0.80), ...run(0.72, 0.01, 22, s => u(s) * 0.995)];
    return {at, run, HULL, WHITE: through(under, true), EYE: patch(0.155, -13, 30, 12, -0.16), SADDLE: through([at(0.545, -b(0.545) * 0.96), at(0.60, -b(0.6) * 0.95), at(0.665, -b(0.665) * 0.9), at(0.63, -b(0.63) * 0.45), at(0.575, -b(0.575) * 0.30), at(0.54, -b(0.54) * 0.55)], true), MOUTH: through(run(0.004, 0.115, 6, s => (6 + 105 * s) * k)), b, u, k};
  }
  Loom.forms.orca = {
    kin: 'whale', about: 'An orca with her calf at her side. They rise and fall together, one wave in two bars, and the parts of the song light up along her back.',
    box: [1080, 640], fill: [0.92, 0.92], at: 0.5, ground: 0, floats: true, middle: 330,
    shots: [{}, {size: [1.75, 1.6], x: [0.86, 0.74], sun: {at: 0.24, size: 0.7, high: 0.1}}, far],
    draw(motion) {
      const {sound, t} = motion, wave = t * sound.score.bpm / 480, rise = 22 * Math.sin(wave * TAU * 0.5), out = [];
      const animal = (w, main, phase) => {
        const {at, k} = w, beat = 0.24 * Math.sin((wave + phase) * TAU + 0.9), near = place(...at(0.275, 40 * k), beat - 0.42, 0.90 * k), back = place(...at(0.315, 38 * k), beat * 0.7 - 0.86, 0.66 * k);
        const hide = `M${moved(near, Loom.lines.flatten(PADDLE)[0].points).map(join).join('L')}Z`;
        return [
          {d: PADDLE, role: 'dark', tier: 2, m: back}, {d: w.HULL, role: 'body', tint: main ? undefined : 0.72, tier: 1},
          {d: through([...w.run(0.25, 0.93, 16, s => w.u(s) * 0.30), ...w.run(0.93, 0.25, 16, w.u)], true), role: main ? 'dusk' : 'shade', flat: true, tier: 2, o: 0.5},
          {d: through([...w.run(0.04, 0.36, 9, s => -w.b(s) * 0.92), ...w.run(0.36, 0.04, 9, s => -w.b(s) * (0.92 - 0.30 * Math.sin(Math.PI * (s - 0.04) / 0.32)))], true), role: 'glint', tier: 3, o: 1.9},
          {d: w.SADDLE, role: 'ledge', flat: true, tier: 2, o: 0.45}, {d: w.WHITE, role: 'ledge', flat: true, tier: 1}, {d: w.EYE, role: 'ledge', flat: true, tier: 1},
          {d: w.WHITE + w.EYE + w.SADDLE, role: 'contour', fine: true, hide, tier: 1}, {d: w.MOUTH, role: 'seam', tier: 2}, {d: w.MOUTH, role: 'contour', fine: true, tier: 1},
          {d: circle(...at(0.118, -3 * k), 3.6 * k, 4.2 * k), role: 'figure', tier: 1},
          ...(main ? spots(motion, at, (s, side) => -w.b(s) * (0.86 - 0.62 * side), [0.20, 0.90]) : []),
          {d: PADDLE, role: 'body', tint: main ? undefined : 0.72, tier: 1, m: near}, {d: PADDLE, role: 'seam', tier: 2, m: near}, {d: 'M34 2C54 40 66 94 56 126C46 150 14 148 -8 122C28 116 40 60 34 2Z', role: 'shade', flat: true, tier: 2, m: near, o: 0.8},
          {d: w.HULL, role: 'contour', hide, fine: !main, tier: 1}, {d: PADDLE, role: 'contour', fine: !main, tier: 1, m: near},
        ];
      };
      out.push(...animal(orca(300, wave + 0.16, -196, -150 - rise * 0.8, 84), false, 0.16), ...animal(orca(800, wave, -440, -366 - rise, 146), true, 0), ...boat(motion, -390));
      return out;
    },
  };

  // Narwhals arch over the water, one after another. Their tusks are the longest lines in the library.
  const nBack = curve([0, 0.015, 0.06, 0.12, 0.20, 0.34, 0.52, 0.70, 0.87, 1], [10, 34, 52, 53, 58, 70, 66, 44, 20, 10]), nBelly = curve([0, 0.015, 0.06, 0.12, 0.20, 0.34, 0.52, 0.70, 0.87, 1], [6, 18, 28, 38, 56, 74, 70, 42, 17, 9]);
  function narwhal(long, wave, x0, y0, arch) {
    // From the tail in the air to the head going down: an arc with the stroke running through it.
    const spine = s => { const a = Math.PI * (0.22 + 0.54 * s); return [x0 - long * 0.60 * Math.cos(a), y0 - arch * Math.sin(a) + 0.055 * long * s * s * Math.sin(TAU * (0.42 * s - wave))]; };
    const {at, run} = along(spine), k = long / 640, b = s => nBack(s) * k, u = s => nBelly(s) * k;
    const HULL = through(run(0, 0.97, 30, s => -b(s) - 4 * k * Math.exp(-(((s - 0.58) / 0.08) ** 2)))) + flukes(at, 0.95 * Math.cos(TAU * (0.42 - wave)), 0.66 * k) + through(run(0.92, 0, 25, u), false, 'L') + 'Z';
    const from = at(0.012, 0), [hx, hy] = at(0.05, 0), a = Math.atan2(from[1] - hy, from[0] - hx) - 0.02, tusk = 0.44 * long, point = (q, side) => [from[0] + tusk * q * Math.cos(a) - side * 5.6 * k * (1 - 0.86 * q) * Math.sin(a), from[1] + tusk * q * Math.sin(a) + side * 5.6 * k * (1 - 0.86 * q) * Math.cos(a)];
    return {at, run, HULL, b, u, k, TUSK: `M${join(point(0, -1))}L${join(point(1, -1))}L${join(point(1, 1))}L${join(point(0, 1))}Z`, TWIST: Array.from({length: 17}, (_, i) => `M${join(point(0.03 + i * 0.054, -1))}L${join(point(0.055 + i * 0.054, 1))}`).join(''), ROD: `M${join(point(0, 0))}L${join(point(1, 0))}`};
  }
  const FLIPPER = 'M-16 -8C-26 16 -20 48 2 66C16 78 30 74 24 60C32 50 34 20 20 0C12 -14 -10 -18 -16 -8Z';
  Loom.forms.narwhal = {
    kin: 'whale', about: 'Three narwhals arching over the water, one behind another. Each spot on the nearest is a part of the song, and drops fall from them on the beat.',
    box: [1180, 620], fill: [0.94, 0.90], at: 0.54, ground: 0, floats: true, middle: 280,
    shots: [{}, {size: [1.6, 1.5], x: [0.92, 0.80], sun: {at: 0.26, size: 0.7, high: 0.08}}, {...far, x: [0.40, 0.34]}],
    draw(motion) {
      const {sound, t, kick = 0} = motion, wave = t * sound.score.bpm / 480, out = [];
      const animal = (w, main, tint) => {
        const {at, k} = w, near = place(...at(0.27, 36 * k), 0.5 + 0.22 * Math.sin(wave * TAU + 0.9), k), marks = Array.from({length: main ? 60 : 26}, (_, i) => { const s = 0.10 + 0.82 * rand(i + 3), side = rand(i * 3.1) ** 1.6; return circle(...at(s, -w.b(s) * (0.88 - 1.1 * side)), (1.6 + 4.4 * rand(i * 7.7)) * k * (1 - 0.5 * side), (1.2 + 2.8 * rand(i * 5.3)) * k * (1 - 0.5 * side)); }).join('');
        return [
          {d: w.TUSK, tube: w.ROD, role: 'ledge', tier: 1}, {d: w.TWIST, role: 'seam', tier: 2}, {d: w.TUSK, role: 'contour', fine: true, tier: 1},
          {d: w.HULL, role: 'body', tint: main ? undefined : tint, tier: 1}, {d: through([...w.run(0.10, 0.93, 16, s => w.u(s) * 0.30), ...w.run(0.93, 0.10, 16, w.u)], true), role: 'ledge', flat: true, tier: 2, o: 0.5},
          {d: through([...w.run(0.15, 0.93, 16, s => w.u(s) * 0.62), ...w.run(0.93, 0.15, 16, w.u)], true), role: main ? 'dusk' : 'shade', flat: true, tier: 2, o: 0.42},
          {d: marks, role: 'dark', flat: true, small: true, tier: 2, tube: '', o: 0.62}, {d: marks, role: 'contour', fine: true, tier: 1, o: 0.7},
          {d: through(w.run(0.004, 0.07, 5, s => (5 + 90 * s) * k)), role: 'seam', tier: 2}, {d: circle(...at(0.095, 4 * k), 3.2 * k), role: 'figure', tier: 1},
          ...(main ? spots(motion, at, (s, side) => -w.b(s) * (0.80 - 0.9 * side), [0.16, 0.90]) : []),
          {d: FLIPPER, role: main ? 'mass' : 'dark', tint: main ? undefined : tint, tier: 1, m: near}, {d: w.HULL, role: 'contour', fine: !main, tier: 1}, {d: FLIPPER, role: 'contour', fine: !main, tier: 1, m: near},
        ];
      };
      const bob = q => 16 * Math.sin((wave * 0.5 + q) * TAU), packs = [[320, 0.30, 400, 10, 210, false, 0.80], [440, 0.16, 190, -10, 300, false, 0.68], [690, 0, -90, 50, 470, true]];
      for (const [long, phase, x, y, arch, main, tint] of packs) out.push(...animal(narwhal(long, wave + phase, x, y - bob(phase), arch), main, tint));
      // Water runs off them.
      out.push({d: Array.from({length: 18}, (_, i) => { const q = (wave * 2 + rand(i)) % 1, x = -330 + 640 * rand(i + 9); return circle(x, -150 + 40 * rand(i + 4) + 150 * q * q, 2.6 * (1 - q) + 0.8, 4 * (1 - q) + 1); }).join(''), role: 'ledge', flat: true, small: true, tier: 2, o: 0.85}, ...rings(t, sound.score.bpm, -60, 260), ...boat(motion, -430));
      return out;
    },
  };

  // The leap. Only what is above the water is drawn, and the splash hides where it comes from.
  const WING = 'M-30 -12C-26 34 -4 92 40 142C76 182 122 210 168 222C178 206 166 192 160 180C146 172 144 158 130 150C118 140 118 124 104 114C90 102 90 84 76 68C60 46 50 20 36 0C24 -22 -28 -34 -30 -12Z';
  Loom.forms['whale-leap'] = {
    kin: 'whale', about: 'A humpback leaping clear of the water with its fins thrown wide. It hangs in the air and leans on the bars, and every note throws a drop from the splash.',
    box: [900, 740], fill: [0.94, 0.97], at: 0.5, ground: 0, middle: 0,
    shots: [{}, {size: [1.5, 1.38], x: 0.72, sun: {at: 0.26, size: 0.8, high: 0.06}}, {size: 0.5, x: [0.32, 0.28], sun: {at: 0.62, size: 1.25}}],
    draw(motion) {
      const {sound, t, kick = 0} = motion, bars = t * sound.score.bpm / 240, lean = 0.05 * Math.sin(bars * TAU / 4), up = 18 * Math.sin(bars * TAU / 4 + 1);
      const spine = s => { const a = 0.94 + lean + 0.78 * s, k = 960 * s; return [-190 + k * Math.cos(a) + 60 * s * s, -640 - up + k * Math.sin(a) * 0.93]; }, {at, run} = along(spine);
      // Where the back and the belly meet the water.
      const wet = off => { let s = 0.4; while (at(s, off(s))[1] < 10 && s < 1) s += 0.004; return s; }, b = s => back(s) * 1.12, u = s => belly(s) * 1.10, end = wet(s => -b(s)), low = wet(u);
      const HULL = through(run(0, end, 22, s => -b(s))) + `L${join(at(low, u(low)))}` + through(run(low, 0, 22, u), false, 'L') + 'Z', flap = 0.10 * Math.sin(bars * TAU / 2);
      const near = place(...at(0.27, 64), -0.62 + flap, 1.22), other = place(...at(0.25, -40), 2.10 - flap, 1.0, -1), l = s => (s < 0.26 ? lip(s) : 24 + (belly(s) - 24) * ((s - 0.26) / 0.24) ** 1.4) * 1.1;
      const deep = Math.min(0.54, low), chin = run(0.004, deep, 18, l), throat = run(deep, 0.004, 18, u), pleats = [0.14, 0.28, 0.42, 0.56, 0.70, 0.84].map((k, i) => through(run(0.03 + 0.008 * i, deep - 0.02 * Math.abs(i - 2.5), 14, s => l(s) + (u(s) - l(s)) * k))).join('');
      const hide = `M${moved(near, Loom.lines.flatten(WING)[0].points).map(join).join('L')}Z`, x0 = (at(end, -b(end))[0] + at(low, u(low))[0]) / 2;
      // Sheets of water stand up around it and fall outward, drops first.
      const sheet = (wide, high, seed, from = 0) => blob([[x0 - wide, 12], ...Array.from({length: 27}, (_, i) => { const q = i / 26, side = q * 2 - 1, tall = 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, Math.abs(side) * 1.25)), h = high * tall * (i % 2 ? 0.45 + 1.0 * rand(i * 3.3 + seed) ** 1.5 : 0.16 + 0.14 * rand(i + seed)) * (1 + 0.14 * kick + 0.08 * Math.sin(bars * TAU + i * 1.9 + seed)); return [x0 + side * wide * (1 + (i % 2 ? 0.16 * h / high : 0)), from - h]; }), [x0 + wide, 12], [x0, 26]]);
      const thrown = sound.notes.flatMap((notes, part) => notes.length ? notes.slice(Math.max(0, sound.after(notes, t) - 2), sound.after(notes, t)).map(([start, , , force], i) => { const age = t - start, r = rand(start * 7.7 + part), dir = r * 2 - 1, v = 330 + 260 * rand(start + part * 3), y = -v * age + 330 * age * age; return age < 2.2 && y < 6 ? {d: circle(x0 + dir * (120 + 190 * age), y - 26, (2.4 + 5.6 * force / 127) * (1 - 0.25 * age)), role: 'accent', tint: part / sound.score.parts.length, tier: 2, small: true, o: 1 - 0.3 * age} : null; }).filter(Boolean) : []);
      return [
        {d: sheet(262, 200, 3), role: 'mass', tint: 0.60, tier: 2, o: 0.85}, {d: WING, role: 'dark', tier: 2, m: other}, {d: WING, role: 'contour', fine: true, tier: 1, m: other},
        {d: HULL, role: 'body', tier: 1}, {d: through([...run(0.18, low, 16, s => u(s) * 0.30), ...run(low, 0.18, 16, u)], true), role: 'dusk', tier: 2, o: 0.45},
        {d: through([...run(0.04, end * 0.96, 14, s => -b(s) * 0.93), ...run(end * 0.96, 0.04, 14, s => -b(s) * (0.93 - 0.26 * Math.sin(Math.PI * s / end)))], true), role: 'glint', tier: 3, o: 1.9},
        {d: through([...chin, ...throat], true), role: 'ledge', flat: true, tier: 2}, {d: pleats, role: 'seam', tier: 2}, {d: pleats, role: 'contour', fine: true, hide, tier: 1}, {d: through(chin.slice(0, 10)), role: 'seam', tier: 2}, {d: through(chin), role: 'contour', fine: true, hide, tier: 1},
        {d: [0.05, 0.085, 0.12, 0.155, 0.19].map((s, i) => circle(...at(s, -b(s) * (0.55 - 0.05 * i)), 4.4)).join('') + [0.04, 0.075, 0.11].map(s => circle(...at(s, l(s) + 9), 3.6)).join(''), role: 'seam', tier: 2}, {d: circle(...at(0.215, 8), 5.2, 4.6), role: 'figure', tier: 1},
        ...spots(motion, at, (s, side) => -b(s) * 0.80 + b(s) * 0.86 * side, [0.24, end * 0.92], 1.2),
        {d: WING, role: 'mass', tier: 1, m: near}, {d: 'M-30 -12C-26 34 -4 92 40 142C76 182 122 210 168 222C126 196 96 170 70 136C36 94 14 50 -4 0Z', role: 'shade', flat: true, tier: 2, m: near, o: 0.8}, {d: [[44, 12], [58, 34], [74, 58], [90, 80], [106, 102], [126, 132]].map(([x, y]) => circle(x - 9, y + 2, 3.6)).join(''), role: 'ledge', flat: true, tier: 3, m: near, o: 0.8},
        {d: HULL.slice(0, -1).split('L')[0], role: 'contour', hide, tier: 1}, {d: through(run(low, 0, 22, u)), role: 'contour', hide, tier: 1}, {d: WING, role: 'contour', tier: 1, m: near},
        {d: sheet(290, 150, 11), role: 'ledge', tier: 1}, {d: sheet(290, 150, 11), role: 'contour', fine: true, tier: 1}, {d: sheet(240, 74, 23), role: 'mass', tint: 0.56, tier: 2, o: 0.7}, ...thrown, ...rings(t, sound.score.bpm, x0, 380), ...boat(motion, 392),
      ];
    },
  };

  // The dive. Two flukes as wide as a house stand over the water for a moment that lasts.
  Loom.forms['whale-tail'] = {
    kin: 'whale', about: 'The tail of a diving whale, standing over the water with a rowing boat below it. The tips bend with the bars, and every note runs off the edge as a drop.',
    box: [1060, 640], fill: [0.90, 0.92], at: 0.5, ground: 0,
    shots: [{}, {size: [1.6, 1.45], x: 0.70, sun: {at: 0.28, size: 0.9}}, {size: 0.44, x: [0.32, 0.36], sun: {at: 0.60, size: 1.3}}],
    draw(motion) {
      const {sound, t, kick = 0, lean = 0} = motion, bars = t * sound.score.bpm / 240, tilt = 0.035 * Math.sin(bars * TAU / 4) + 0.02 * lean;
      const curl = side => 0.10 * Math.sin(bars * TAU / 4 + side * 0.7) + 0.03 * kick;
      // One half, from the notch in the middle to the tip and back along the front edge. `side` mirrors it, and the tip curls more than the root.
      const bend = side => (x, y) => { const q = Math.min(1, x / 500), a = curl(side) * q * q * 1.6, u = x * Math.cos(a), v = y - 520 * Math.sin(a) * q; return [side * u * Math.cos(tilt) - (v + 60) * Math.sin(tilt), side * u * Math.sin(tilt) + (v + 60) * Math.cos(tilt) - 60]; };
      const half = side => { const p = bend(side), q = (...c) => c.reduce((s, v, i) => i % 2 ? [...s, join(p(c[i - 1], v))] : s, []).join(' ');
        return {
          rear: `C${q(18, -446, 40, -474, 74, -482)}C${q(150, -498, 214, -478, 280, -500)}C${q(352, -524, 420, -574, 492, -612)}`,
          front: `C${q(500, -560, 474, -484, 420, -430)}C${q(350, -362, 250, -330, 168, -292)}C${q(110, -262, 78, -214, 70, -150)}C${q(64, -96, 72, -40, 96, 14)}`,
          ribs: [[60, -440, 150, -430, 260, -440, 380, -500], [56, -400, 140, -380, 230, -384, 330, -430], [48, -350, 110, -330, 170, -330, 240, -354]].map(([a, b, ...c]) => `M${join(p(a, b))}C${q(...c)}`).join(''),
          shade: `M${join(p(492, -612))}C${q(500, -560, 474, -484, 420, -430)}C${q(350, -362, 250, -330, 168, -292)}C${q(110, -262, 78, -214, 70, -150)}C${q(64, -96, 72, -40, 96, 14)}L${join(p(52, 14))}C${q(36, -60, 34, -150, 62, -220)}C${q(110, -320, 240, -366, 330, -420)}C${q(400, -464, 450, -530, 492, -612)}Z`,
          lip: `M${join(p(74, -482))}C${q(150, -498, 214, -478, 280, -500)}C${q(352, -524, 420, -574, 492, -612)}C${q(420, -556, 356, -498, 282, -476)}C${q(214, -456, 150, -476, 74, -482)}Z`,
          edge: q2 => p(74 + 418 * q2, -482 - 18 * Math.sin(q2 * 3) - 112 * q2 ** 2.4), patch: (x, y) => p(x, y),
        }; };
      const [l, r] = [half(-1), half(1)], notch = join(bend(1)(0, -420)), foot = [join(bend(-1)(96, 14)), join(bend(1)(96, 14))];
      const back = d => { const c = d.split('C').slice(1).map(s => s.split(' ').reduce((a, v, i) => { i % 2 ? a.at(-1).push(v) : a.push([v]); return a; }, [])); let out = ''; for (let i = c.length - 1; i >= 0; i--) out += `C${c[i][1].join(' ')} ${c[i][0].join(' ')} ${i ? c[i - 1][2].join(' ') : '\u0000'}`; return out; };
      const leftUp = back(l.rear + l.front).replace('\u0000', notch), HULL = `M${foot[0]}${leftUp}${r.rear}${r.front}Z`, OPEN = `M${foot[0]}${leftUp}${r.rear}${r.front}`;
      // The white marks by which one whale is told from another, a pair for each part of the song.
      const marks = sound.notes.flatMap((notes, part) => { if (!notes.length) return []; const h = [l, r][part % 2], q = rand(part + 5), level = sound.level(part, t), x = 90 + 300 * q, y = -372 - 74 * q - 60 * rand(part + 11) * (1 - 0.4 * q), [cx, cy] = h.patch(x, y), k = 5 + 9 * rand(part + 17) + 9 * level;
        return [{d: blob([[-1, 0], [-0.4, -0.7], [0.5, -0.5], [1, 0.2], [0.2, 0.7], [-0.6, 0.6]].map(([i, j], n_) => [cx + i * k * (1 + 0.4 * rand(part + n_)), cy + j * k * 0.8])), role: 'accent', flat: true, tint: part / sound.score.parts.length, tier: 2, o: 0.25 + 0.75 * level}]; });
      // Water leaves the rear edge in threads, and a struck note lets go of a heavy drop.
      const threads = [l, r].flatMap((h, i) => Array.from({length: 13}, (_, j) => { const q = (j + 0.5) / 13, [x, y] = h.edge(q), long = 24 + 78 * rand(j * 3 + i) * (0.6 + 0.4 * Math.sin(bars * TAU / 2 + j)); return `M${n(x)} ${n(y + 4)}Q${n(x + 2)} ${n(y + long * 0.5)} ${n(x)} ${n(y + long)}`; }));
      const drops = sound.notes.flatMap((notes, part) => notes.slice(Math.max(0, sound.after(notes, t) - 2), sound.after(notes, t)).flatMap(([start, , , force]) => { const age = t - start, h = [l, r][part % 2], [x, y] = h.edge(0.08 + 0.88 * rand(start * 3.1 + part)), fall = y + 60 + 260 * age * age, k = 2.4 + 4 * force / 127; return age < 1.9 && fall < -4 ? [{d: `M${n(x)} ${n(fall - 3.2 * k)}C${n(x + 0.6 * k)} ${n(fall - 1.4 * k)} ${n(x + k)} ${n(fall - 0.6 * k)} ${n(x + k)} ${n(fall)}A${n(k)} ${n(k)} 0 1 1 ${n(x - k)} ${n(fall)}C${n(x - k)} ${n(fall - 0.6 * k)} ${n(x - 0.6 * k)} ${n(fall - 1.4 * k)} ${n(x)} ${n(fall - 3.2 * k)}Z`, role: 'light', small: true, tint: part / sound.score.parts.length, tier: 1}] : []; }));
      const foam = (wide, high, seed) => blob([[-wide, 14], ...Array.from({length: 11}, (_, i) => [(-1 + i / 5) * wide * 0.96, -high * (i % 2 ? 1 : 0.35) * (0.6 + 0.5 * rand(i + seed)) * (1 - 0.6 * Math.abs(-1 + i / 5) ** 2) * (1 + 0.12 * Math.sin(bars * TAU + i + seed))]), [wide, 14], [0, 26]]);
      return [
        {d: HULL, role: 'body', tier: 1}, {d: l.shade, role: 'dusk', tier: 2, o: 0.30}, {d: r.shade, role: 'dusk', tier: 2, o: 0.55},
        {d: l.lip + r.lip, role: 'ledge', flat: true, tier: 2, o: 0.9}, {d: l.ribs + r.ribs, role: 'seam', tier: 2}, {d: l.ribs + r.ribs, role: 'contour', fine: true, tier: 1}, ...marks, {d: `M${notch}C${join(bend(1)(-4, -330))} ${join(bend(1)(2, -180))} ${join(bend(1)(0, 0))}`, role: 'seam', tier: 2}, {d: OPEN, role: 'contour', tier: 1},
        {d: threads.join(''), role: 'thread', tier: 2, o: 0.6}, ...drops, {d: foam(190, 40, 3), role: 'ledge', tier: 1}, {d: foam(190, 40, 3), role: 'contour', fine: true, tier: 1}, {d: foam(140, 20, 9), role: 'mass', tint: 0.56, tier: 2, o: 0.7},
        ...rings(t, sound.score.bpm, 0, 300), ...boat(motion, -268),
      ];
    },
  };
})();

// ---- figures.js
// Forms and how materials read them.
// A form is drawn by `draw(motion)`, a pure function of the song. It returns paths from back to front,
// {d, role, tier, m?, o?}, and carries no colour and no material.
// Motion: `sound` and `t` in seconds, `bars` since the beginning, `kick` 0-1 and `lean` -1..1 for the simpler forms, and `grown`,
// `full` and `ebb`, all 0-1, for one that changes over the whole song. `story` in loom.js says what they mean.
// Tier: 1 essential, 2 structural, 3 fine. A material asks for as much detail as it can carry.
// Units are the form's own, with the ground at y = `ground`, up negative, and x = 0 at `at`, a share of the frame's width.
// Optional on a path: `m`, a transform as [a, b, c, d, e, f], and `o`, its opacity;
// `tint`, its place on the palette's ring of hues, 0-1, normally the part it belongs to;
// `tube`, the same shape as a glass bender would make it ('' to leave it out);
// `hide`, an outline in front, inside which a pencil line is left out;
// `flat`, a shape lying on another, which never hides it; `small`, too small to be outlined, or to be read if it were painted like a large one; `matte`, an accent that gives no light;
// `fine`, a contour drawn with the thin pen.
// On a form: `box` is width and height above the horizon, `fill` how much of the frame they may take,
// `shots` the ways it can be framed, see `shot` below,
// `floats` when its parts hang on the body instead of standing on the ground, `far(motion)` how it looks as a distant backdrop.
(function () {
  // Every role a path can have. `Loom.painted(look, role)` says what a look makes of it.
  Loom.roles = {
    body: 'The main volume. Every form needs one, because it is what turns into the next form.',
    mass: 'A second volume.', contour: 'What a pencil draws. Without contours the sketch look shows no figure.',
    plane: 'An opening, or glass.', pane: 'An unlit window.', light: 'Something lit.', accent: 'A detail in a colour of its own.',
    dark: 'Something dark and solid.', figure: 'A person, or anything as black as one.', ledge: 'A bright edge that sticks out.',
    limb: 'A thick line, such as a neck or a leg.', limb1: 'The one line that stands for a whole trunk, for the sparest looks.',
    thread: 'A thin free line, such as a string.', line: 'A bright line on a body.', seam: 'A dark line on a body.',
    coat: 'A second colour lying on a body, for a look that paints flat. The others leave it out.',
    dusk: 'Shade lying on a body.', shade: 'Shade lying on a mass.', glint: 'A reflection.',
    tyre: 'A tyre.', rim: 'A wheel rim.', spoke: 'A spoke.', ground: 'The line of the ground.', air: 'Wind, or ripples on water.',
    far: 'A distant shape in a backdrop.', farline: 'The outline of a distant shape, for glass.', lamp: 'A light on a distant shape.',
  };
  const {pen, flatten, apply, plan, between, length, trace, reach} = Loom.lines;
  // Every figure stands on the same horizon, whatever the shape of the screen.
  const HORIZON = 0.735;
  const SUN = -0.95;   // Where its light comes from, for lines that show it.
  const UNIT = {unit: true, ground: 0};
  // A shot says how the figure is framed: `size`, where 1 is as large as its form says, `x`, its place across the frame from 0 to 1,
  // and `sun`, see `sunOf` in loom.js. Two values for `size` or `x` travel from one to the other for as long as the scene lasts.
  // Whatever its size, a figure keeps its feet on the horizon. One that hovers names its `middle`, which stays where it is as it comes closer.
  const framed = ({size = 1, x} = {}, k = 0) => {
    const [a, b = a] = [size].flat(), [from, to = from] = [x].flat();
    return {size: a * (b / a) ** k, x: from === undefined ? from : from + (to - from) * k};
  };
  const matrix = ({unit, glsl, box, fill, at, ground, middle = 0}, width, height, rise = 1, {size = 1, x = at} = {}) => {
    if (unit) return [height / 1000, 0, 0, height / 1000, 0, 0];
    if (glsl) return [height / 1000, 0, 0, height / 1000 * rise, width / 2, HORIZON * height];   // A scene fills the frame, which is 1000 units high.
    const one = Math.min(fill[0] * width / box[0], fill[1] * HORIZON * height / box[1]), k = size * one;
    return [k, 0, 0, k * rise, x * width, HORIZON * height - ground * k * rise + middle * Math.max(0, k - one)];
  };
  const undo = ([a, b, c, d, e, f]) => { const k = a * d - b * c; return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]; };   // The way back from a transform.
  const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

  // Line widths are given for a frame 720 high, and grow finer on a narrow one.
  const weight = (width, height) => Math.min(height / 720, width / 900);

  // Outlines as a texture. `reading` maps a role to [colour, stroke width | 0 for fill, blend, nib] or a list of them, or is a function
  // that gives such a list for a path. A colour may be a function too: it gets the canvas, clipped to the shape,
  // the form, how large a pixel is and the box around the shape, all in the form's units, and fills it.
  function createRaster() {
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'), shapes = new Map();
    const shape = d => {
      if (shapes.size > 600) shapes.clear();
      if (!shapes.has(d)) shapes.set(d, new Path2D(d));
      return shapes.get(d);
    };
    return (poses, width, height, {reading, detail, tubes: glass}) => {
      const w = 1600, h = Math.round(1600 * height / width);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      ctx.lineCap = ctx.lineJoin = 'round';
      for (const {form, paths, rise, frame, like} of poses) {
        const base = matrix(form, w, h, rise, frame), own = like ? matrix(like.form, w, h, 1, like.frame) : base;
        for (const p of paths) {
          const read = typeof reading === 'function' ? reading(p) : (p.matte && reading[p.role + ' matte']) || (p.small && reading[p.role + ' small']) || reading[p.role], d = glass ? p.tube ?? p.d : p.d;
          if (!read || !d || p.tier > detail) continue;
          const m = p.m ? times(base, p.m) : base, scale = Math.hypot(m[0], m[1]) || 1e-6;
          ctx.setTransform(...m);
          for (const [color, gauge, mode = 'lighter', nib] of Array.isArray(read[0]) ? read : [read]) {
            const width = gauge * weight(w, h) / scale;
            if (typeof color === 'function') { ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = p.o ?? 1; ctx.clip(shape(d)); ctx.setTransform(...own); color(ctx, (like || {form}).form, weight(w, h) / Math.hypot(own[0], own[1]), reach(apply(times(undo(own), m), flatten(d)))); ctx.restore(); continue; }
            ctx.globalCompositeOperation = mode;
            ctx.globalAlpha = (p.o ?? 1) * (p.drawn === undefined || nib ? 1 : p.drawn);
            ctx.fillStyle = ctx.strokeStyle = color;
            if (gauge && nib) ctx.fill(shape(pen(d, width, p.drawn)));
            else if (gauge) { ctx.lineWidth = width; ctx.stroke(shape(d)); }
            else ctx.fill(shape(d));
          }
        }
      }
      return canvas;
    };
  }

  // SVG painter. `style(path)` returns a list of attribute sets, one per stroke or fill, or nothing to leave it out.
  // `nib` in place of a stroke width draws with the pen, and `lit` lets the sun decide how heavy the line is. `shift` lays a colour beside its line, in pixels. `dash` is [on, off, offset] along the whole path.
  const NS = 'http://www.w3.org/2000/svg';
  const node = (tag, parent, attrs = {}) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    parent.append(n);
    return n;
  };
  const HIDES = new Set(['body', 'mass', 'tyre', 'dark', 'ledge', 'plane']);
  // `pen` remembers what it drew by its exact width. While a shot travels the width moves in small steps, so most of it is still known.
  const near = px => 2 ** (Math.round(Math.log2(px) * 24) / 24);
  let painters = 0;
  function createPainter(parent) {
    const pool = [], clips = [], paints = [], name = 'under' + painters++;
    const root = node('g', parent, {'stroke-linecap': 'round', 'stroke-linejoin': 'round'});
    const ramps = Object.fromEntries(['ring', 'deep'].map(key => { const g = node('linearGradient', root, {id: name + key}); return [key, Array.from({length: 17}, (_, i) => node('stop', g, {offset: i / 16}))]; }));
    // `ring` and `deep` as a paint run through the ring across the whole frame, in step with the light on the cloth.
    // A gradient lives inside the moving shape, so each one gets the inverse of the shape's own transform.
    function paint(key, m, width, height, used) {
      const g = paints[used] ||= node('linearGradient', root, {id: `${name}p${used}`, gradientUnits: 'userSpaceOnUse', spreadMethod: 'repeat'});
      const [gx, gy] = [0.56 / height, -0.20 / height], k = gx * gx + gy * gy, x = width / 2 - 0.5 * gx / k, y = height / 2 - 0.5 * gy / k, [a, b, c, d, e, f] = m, det = a * d - b * c || 1e-9;
      const next = {href: `#${name}${key}`, x1: x, y1: y, x2: x + gx / k, y2: y + gy / k, gradientTransform: `matrix(${[d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det].map(v => v.toPrecision(7)).join(' ')})`};
      for (const key in next) g.setAttribute(key, next[key]);
      return `url(#${name}p${used})`;
    }
    return ({poses, width, height, detail, veil, style, ramp}) => {
      let used = 0, cut = 0, painted = 0;
      for (const key in ramps) ramps[key].forEach((stop, i) => stop.setAttribute('stop-color', ramp[key][i]));
      for (const {form, paths, rise, frame} of poses) {
        const base = matrix(form, width, height, rise, frame);
        for (const p of paths) {
          const d = veil ? p.tube ?? p.d : p.d, looks = d && p.tier <= detail && style(p);
          if (!looks) continue;
          const m = p.m ? times(base, p.m) : base, scale = Math.hypot(m[0], m[1]) || 1e-6, px = weight(width, height) / scale;
          // Glass cannot pass through glass. A tube in front hides what is behind it; free threads leave a gap where they cross.
          const gap = veil && looks.at(-1)['stroke-width'] * 2.5 + (p.role === 'thread' ? 5 : 0);
          const cover = !veil || p.flat ? [] : HIDES.has(p.role) ? [{fill: veil, 'fill-opacity': 0.88, stroke: veil, 'stroke-width': gap, 'stroke-opacity': 0.94, opacity: p.o ?? 1}] : p.role === 'thread' ? [{stroke: veil, 'stroke-width': gap, opacity: 0.94}] : [];
          let clip = 'none';
          if (p.hide && looks[0].nib) {
            const c = clips[cut] ||= node('path', node('clipPath', root, {id: name + cut}), {'clip-rule': 'evenodd'});
            c.setAttribute('d', 'M-4000 -4000H4000V4000H-4000Z' + p.hide);
            clip = `url(#${name}${cut++})`;
          }
          const mixed = {};
          for (const {nib, lit, dash, shift, ...look} of [...cover, ...looks]) {
            for (const side of ['fill', 'stroke']) if (ramps[look[side]]) look[side] = mixed[look[side]] ||= paint(look[side], m, width, height, painted++);
            const item = pool[used] ||= {n: node('path', root, {pathLength: 1}), last: {}};
            used++;
            const next = {fill: 'none', stroke: 'none', 'stroke-width': 0, 'fill-opacity': 1, 'stroke-opacity': 1, opacity: 1, ...look, d: nib ? pen(d, nib * near(px), p.drawn, lit ? SUN - Math.atan2(m[1], m[0]) : null) : d, transform: `matrix(${(shift ? [...m.slice(0, 4), m[4] + shift[0] * weight(width, height), m[5] + shift[1] * weight(width, height)] : m).map((v, i) => v.toFixed(i < 4 ? 5 : 2)).join(' ')})`, visibility: 'visible', 'clip-path': clip};
            next['stroke-dasharray'] = dash ? `${dash[0]} ${dash[1]}` : p.drawn < 1 && !nib && look.stroke ? `${p.drawn.toFixed(3)} 2` : 'none';
            next['stroke-dashoffset'] = dash ? dash[2].toFixed(3) : 0;
            if (next['stroke-width']) next['stroke-width'] = (next['stroke-width'] * px).toFixed(3);
            next.opacity = next.opacity.toFixed(3);
            for (const key in next) if (item.last[key] !== next[key]) item.n.setAttribute(key, next[key]);
            item.last = next;
          }
        }
      }
      for (let i = used; i < pool.length; i++) if (pool[i].last.visibility !== 'hidden') { pool[i].n.setAttribute('visibility', 'hidden'); pool[i].last = {visibility: 'hidden'}; }
    };
  }

  // What is on screen: an optional backdrop, which is a scene or a form seen from far away, then the figure.
  const distance = (name, motion) => { const scene = Loom.scenes[name], form = scene || Loom.forms[name]; return {form, scene: scene && name, numbers: scene?.numbers?.(motion), paths: form.far?.(motion) || [], far: true}; };
  // `k` is how much of the scene is over, 0-1.
  const pose = ({form, behind, shot}, motion, k = 0) => {
    const frame = framed(shot, k), sun = Loom.sunOf(shot?.sun, motion.aspect), seen = {...motion, sun, frame};
    return [
      ...(behind ? [{...distance(behind, seen), sun}] : []),
      {form: Loom.forms[form], paths: Loom.forms[form].draw(seen), frame, sun},
    ];
  };

  // One scene becoming the next. The outline of the figure bends into the next outline, corner for corner.
  // What was drawn on it folds away first; what belongs to the next one grows, is drawn or lights up in turn.
  const GROWS = new Set(['mass', 'dark', 'ledge', 'plane', 'tyre', 'rim', 'figure', 'glint']), DRAWN = new Set(['seam', 'line', 'thread', 'limb', 'limb1', 'spoke', 'ground']);
  const clamp = x => Math.max(0, Math.min(1, x)), ease = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * k * (k * (k * 6 - 15) + 10); };
  const settle = (a, b, x) => { const k = clamp((x - a) / (b - a)) - 1; return 1 + 2.3 * k * k * k + 1.3 * k * k; };
  function appear(form, p, q, soft) {
    if (GROWS.has(p.role) && (p.m || !form.floats)) return {...p, o: (p.o ?? 1) * clamp(q * 5), m: p.m ? times(p.m, [q, 0, 0, q, 0, 0]) : [1, 0, 0, q, 0, form.ground * (1 - q)]};
    if (DRAWN.has(p.role)) return {...p, drawn: clamp(q) * (p.drawn ?? 1)};
    return {...p, o: (p.o ?? 1) * soft};
  }
  const front = poses => poses.findLast(p => !p.far), behind = poses => poses.filter(p => p.far);
  const drawnAs = (p, glass) => glass ? p.tube ?? p.d : p.d;
  // Volumes split and fuse, as long as the copies of a rich outline such as the tree's stay below this many corners, and the smaller
  // ones then fade. Lines would tangle, so each line becomes one line: the longest find partners,
  // the rest are lifted off the paper and new ones are drawn.
  const CORNERS = 24000;
  const GROUPS = {body: p => p.role === 'body', line: p => p.role === 'contour' && !p.fine, fine: p => p.role === 'contour' && p.fine};
  const groupOf = p => Object.keys(GROUPS).find(key => GROUPS[key](p));
  function become(from, to, aspect, glass) {
    const frame = pose => matrix(pose.form, aspect * 1000, 1000, 1, pose.frame), a = front(from), b = front(to), same = a.form === b.form, parts = {}, lifted = [];
    if (!same) for (const [key, belongs] of Object.entries(GROUPS)) {
      const outlines = pose => pose.paths.filter(p => belongs(p) && drawnAs(p, glass)).map(p => apply(p.m ? times(frame(pose), p.m) : frame(pose), flatten(drawnAs(p, glass))).map(s => Object.assign(s, {o: p.o})));
      const before = outlines(a).flat(), after = outlines(b), flat = after.flat();
      const longest = (list, count) => new Set([...list].sort((p, q) => length(q) - length(p)).slice(0, count)), most = key === 'body' ? Math.max(1, Math.floor(CORNERS / Math.max(1, ...[...before, ...flat].map(s => s.points.length)))) : Math.min(before.length, flat.length);
      const old = longest(before, most), young = longest(flat, most), chosen = flat.filter(s => young.has(s)), pairs = plan(before.filter(s => old.has(s)), chosen);
      for (const s of before) if (!old.has(s)) lifted.push({d: trace(s), role: key === 'body' ? 'body' : 'contour', fine: key === 'fine', tier: 1, o: s.o});
      parts[key] = after.map(subs => ({bends: subs.filter(s => young.has(s)).flatMap(s => pairs[chosen.indexOf(s)]), fresh: subs.filter(s => !young.has(s)).map(trace)}));
    }
    const leaving = a.paths.filter(p => !groupOf(p)), under = new Set(a.paths.slice(0, a.paths.findIndex(p => p.role === 'body')));
    return {from, a, same, parts, lifted, leaving, under, aspect, glass};
  }
  function morph({from, a, same, parts, lifted, leaving, under, aspect, glass}, to, x) {
    const b = front(to), kept = behind(to)[0]?.form, stays = kept && kept === behind(from)[0]?.form;
    // The sun travels to its new place while the figure changes.
    const was = from.find(p => p.sun)?.sun, will = b.sun, sun = was && will ? will.map((v, i) => was[i] + (v - was[i]) * ease(0, 1, x)) : will, across = p => p.frame.x ?? p.form.at;
    const back = stays ? behind(to) : [
      ...behind(from).map(p => ({...p, rise: (p.rise ?? 1) * (1 - ease(0, 0.5, x))})),
      ...behind(to).map(p => ({...p, rise: (p.rise ?? 1) * settle(0.35, 1, x)})),
    ].filter(p => p.rise > 0.004).map(p => ({...p, sun}));
    if (same) return [...back, {...b, sun, frame: b.frame && a.frame && {size: a.frame.size * (b.frame.size / a.frame.size) ** ease(0, 1, x), x: across(a) + (across(b) - across(a)) * ease(0, 1, x)}}];
    const place = pose => { const base = matrix(pose.form, aspect * 1000, 1000, 1, pose.frame); return p => ({...p, m: p.m ? times(base, p.m) : base}); };
    const out = [], away = 1 - ease(0, 0.34, x), old = place(a), live = place(b), gone = p => old(appear(a.form, p, away, away));
    if (away > 0.01) out.push(...leaving.filter(p => under.has(p)).map(gone));
    const seen = {body: 0, line: 0, fine: 0}, details = b.paths.filter(p => !groupOf(p)).length, bend = x => part => between(part, settle(0.2 * part.delay, 0.8 + 0.2 * part.delay, ease(0, 1, x)));
    let i = 0;
    for (const p of b.paths) {
      const key = groupOf(p);
      if (key) {
        if (!drawnAs(p, glass)) continue;
        const {bends, fresh} = parts[key][seen[key]++], mine = {...p, tube: undefined, hide: undefined, m: undefined};
        if (bends.length) out.push({...mine, d: bends.map(bend(x)).join('')});
        if (fresh.length && x > 0.3) out.push({...mine, d: fresh.join(''), drawn: ease(0.3, 0.95, x)});
      } else {
        const start = 0.36 + 0.34 * i++ / details, q = settle(start, start + 0.3, x);
        if (x > start) out.push(live(appear(b.form, p, Math.max(0.001, q), ease(start, start + 0.3, x))));
      }
    }
    if (away > 0.01) out.push(...lifted.map(p => ({...p, drawn: away})), ...leaving.filter(p => !under.has(p)).map(gone));
    return [...back, {form: UNIT, paths: out, sun, like: x < 0.5 ? a.like || a : b}];   // `like` is the figure whose units a colour that fills a shape by itself still counts in.
  }

  // The song's own order of scenes. `motionAt(t)` gives the motion at any time, so a change can aim for where it will end.
  // `over` on a cue is how many seconds the change takes, and 0 is a cut.
  const CROSS = 1.6;
  const cueAt = (cues, t) => Math.max(0, cues.findLastIndex(c => t >= c.at));
  const passed = (cues, i, t, motionAt) => { const {at} = cues[i], end = cues[i + 1]?.at ?? motionAt(t).sound.score.duration; return clamp((t - at) / Math.max(0.1, end - at)); };
  const plans = new WeakMap();
  function cast(cues, t, motionAt, aspect, glass) {
    const i = cueAt(cues, t), now = cues[i], over = now.over ?? CROSS, x = over ? (t - now.at) / over : 1, live = pose(now, motionAt(t), passed(cues, i, t, motionAt));
    if (!i || x >= 1) return live;
    if (plans.get(now)?.aspect !== aspect || plans.get(now).glass !== glass) plans.set(now, become(pose(cues[i - 1], motionAt(now.at), 1), pose(now, motionAt(now.at + over), passed(cues, i, now.at + over, motionAt)), aspect, glass));
    return morph(plans.get(now), live, x);
  }
  // A cue may bring a look, which then stays until another cue brings one. It comes at once, however long the figure takes.
  const lookAt = ({forms = [], look = 'cloth'}, t) => forms.findLast(c => c.look && t >= c.at)?.look ?? look;
  Loom.figures = {HORIZON, pose, cast, cueAt, lookAt, become, morph, matrix, createRaster, createPainter, node};
})();

// ---- materials.js
// Materials. Each says how much of a drawing it wants (`detail`), what the WebGL layer
// needs to know about the outline (`reading`), and how SVG paints what is left (`style`).
(function () {
  const {mix, sample, toLab, toHex, toLinear} = Loom.color;
  const fill = (color, opacity = 1) => [{fill: color, opacity}];
  const line = (color, width, opacity = 1) => [{stroke: color, 'stroke-width': width, opacity}];
  const nib = (color, width, opacity = 1) => [{fill: color, nib: width, opacity}];
  const WHITE = '#ffffff', BLACK = '#000000';
  // The dark of a poster. A warm colour turns to mud when it darkens, so with a ring of hues it comes from the far side of the ring.
  const night = (c, rich) => rich ? mix(c[1], Loom.color.darker(c[4], 0.25, 0.75), rich * 0.85) : c[1];
  // What a material paints with: the six roles as `c`, and `at(x, plain)`, which is the plain colour
  // in a six-colour palette and the hue at `x` in one that carries a ring. `deep(x)` is the drawing ink.
  function inks({colors, ring, rich, sun, rings, ink}, flow = 0) {
    const labs = ring.map(toLab), hue = x => toHex(sample(labs, x)), at = (x, plain) => rich ? mix(plain, hue(x), rich) : plain;
    return {c: colors, flow, rich, sun, rings, at, of: (p, plain) => p.tint === undefined ? plain : at(p.tint, plain), deep: x => mix(ink[0], ink[1], 0.5 - 0.5 * Math.cos(2 * Math.PI * x))};
  }

  // `limb1` is a stem that only the sparest materials draw; the rest show the trunk itself.
  // A role that a material does not name is left out. `under` is the colour beneath the controls.
  Loom.materials = {
    silk: {
      about: 'Shot silk seen through the silhouette, in front of a sunset and above its own reflection. Lit windows and lamps glow.',
      label: 'Silk', gl: 'cut', detail: 3, under: c => c[0],
      reading: {body: ['#f00', 0], limb: ['#f00', 7, 'lighter', true], mass: ['#0f0', 0], tyre: ['#0f0', 0], accent: ['#00f', 0], 'accent matte': ['#0f0', 0], light: ['#00f', 0], dusk: ['#bff', 0, 'multiply'], far: ['#400', 0, 'lighten'], lamp: ['#00f', 0]},
      style: ({c, of, rich}) => p => ({
        mass: fill(mix(c[1], of(p, c[2]), 0.62), p.o), ledge: fill(mix(c[2], c[3], 0.7), p.o), plane: fill(mix(c[0], c[4], 0.22), 0.9 * (p.o ?? 1)), glint: fill(c[3], 0.16 * (p.o ?? 1)), dark: fill(c[0], 0.97 * (p.o ?? 1)), accent: fill(mix(c[3], of(p, c[3]), 0.6), p.o),
        pane: fill(c[0], 0.34 * (p.o ?? 1)), shade: fill(mix(c[0], c[1], 0.3), 0.8 * (p.o ?? 1)), light: fill(mix(c[3], of(p, c[5]), 0.22 + 0.4 * rich), p.o), figure: fill(c[0], 0.94 * (p.o ?? 1)),
        seam: nib(c[0], 2.1, 0.6), thread: nib(mix(of(p, c[2]), c[3], 0.35), 3.2, p.o), line: p.tier === 2 ? nib(c[3], 2.3, 0.66) : nib(c[0], 1.8, 0.55),
        tyre: fill(mix(c[0], BLACK, 0.4), p.o), rim: fill(mix(c[1], c[2], 0.25), p.o), spoke: fill(mix(c[2], c[3], 0.35)), air: nib(c[2], 2.4, 0.6 * (p.o ?? 1)),
      })[p.role],
    },
    neon: {
      about: 'Glass tubes that light the dark cloth behind them. A brighter stretch runs once round the main tube in every bar.',
      label: 'Neon', gl: 'lit', detail: 2, tubes: true, under: c => c[0], veil: c => mix(c[0], BLACK, 0.45),
      reading: {body: ['#f00', 5], mass: ['#00f', 4.4], tyre: ['#f00', 4], limb: ['#0f0', 4], plane: ['#0f0', 3], accent: ['#00f', 4], light: ['#00f', 0], lamp: ['#00f', 0], thread: ['#0f0', 2.4], rim: ['#0f0', 2.4], line: ['#0f0', 2.2], dark: ['#0f0', 2.4], ledge: ['#f00', 1.8], seam: ['#0f0', 1.2], spoke: ['#00f', 2], air: ['#00f', 2.4], ground: ['#f00', 2.2], farline: ['#003', 2]},
      style: ({c, flow, rich, of}) => p => {
        const o = p.o ?? 1;
        if (p.role === 'figure') return fill(mix(c[0], BLACK, 0.45), 0.96 * o);
        if (p.role === 'farline') return line(rich ? 'ring' : c[5], 1.2, 0.42 * o);
        if (p.role === 'lamp') return fill(mix(of(p, c[5]), WHITE, 0.35), 0.75 * o);
        const [plain, w] = {body: [c[2], 4.8], mass: [c[5], 4], tyre: [c[2], 3.8], limb: [c[4], 3.4], plane: [c[4], 2.4], accent: [c[5], 2.6], light: [c[5], 1.8], thread: [c[4], 1.9], rim: [c[4], 1.9], line: [c[4], 1.7], dark: [c[4], 2.1], ledge: [c[2], 1.5], seam: [c[4], 0.9], spoke: [c[5], 2], air: [c[5], 1.8], ground: [c[2], 1.2]}[p.role] || [];
        if (!w) return;
        // The main tube runs through the whole ring; every other tube is one gas, one hue.
        const hue = of(p, plain), gas = p.role === 'body' && rich && p.tint === undefined ? 'ring' : hue;
        if (p.role === 'light') return p.small ? fill(mix(hue, WHITE, 0.45), o) : [{fill: mix(hue, WHITE, 0.25), opacity: 0.72 * o}, ...line(mix(hue, WHITE, 0.6), w, o)];
        // Light spills off the glass in every direction, over whatever the tube hides.
        const k = p.role === 'ground' ? 0.5 * o : o, spill = w > 1 ? [[22, 0.022], [16, 0.03], [11, 0.042], [7, 0.06], [4, 0.09], [2, 0.12]].flatMap(([wider, glow]) => line(gas, w + wider * Math.min(1, w / 3), glow * k)) : [];
        const lit = p.role === 'body' || p.role === 'mass' ? fill(gas, 0.075 * k) : [], tube = [...lit, ...spill, ...line(gas === 'ring' ? gas : mix(hue, WHITE, 0.10), w, k), ...line(mix(hue, WHITE, 0.84), w * 0.4, k)];
        // The current shows: a brighter stretch travels once round the main tube in every bar.
        return p.role === 'body' ? [...tube.slice(0, -1), {stroke: WHITE, 'stroke-width': w * 0.9, opacity: 0.6 * k, dash: [0.09, 0.91, -flow * 4]}, tube.at(-1)] : tube;
      },
    },
    block: {
      about: 'Flat cut colour, as on a travel poster. The sky steps outward from the sun in rings that open on the kick.',
      label: 'Block', gl: 'poster', detail: 2, under: c => c[1],
      numbers: ({c, sun, rich, rings}) => { const deep = night(c, rich); return {uManner: 0, uPlanes: [mix(c[2], mix(rings[5], deep, 0.72), rich), ...Array.from({length: 5}, (_, k) => mix(c[2], mix(rings[k], deep, [0, 0, 0.16, 0.40, 0.58][k]), rich)), rich ? sun[0] : c[3], deep, rich ? sun[0] : c[3]].flatMap(toLinear)}; },
      // Nothing in it needs the outline but a wet street, which mirrors the figure.
      mirror: {body: ['#f00', 0], mass: ['#f00', 0], tyre: ['#f00', 0], dark: ['#f00', 0], figure: ['#f00', 0]},
      // Cut paper lives from many colours side by side. With a ring of hues every role is a sheet of its own, and trim is always the warm one.
      style: ({c, of, at, rich}) => p => {
        const deep = night(c, rich), body = of(p, c[4]), trim = mix(c[4], c[3], 0.45), warm = rich ? mix(at(0.16, trim), c[3], 0.35) : trim, second = p.tint === undefined ? at(0.66, body) : body;
        return ({
          body: fill(body), coat: rich ? fill(of(p, at(0.80, body)), p.o) : undefined, limb: nib(mix(warm, c[3], rich ? 0 : 0.35), 8), mass: fill(mix(rich ? second : body, c[3], rich ? 0.10 : 0.72), p.o), ledge: fill(warm, p.o), plane: fill(deep, p.o), dark: fill(mix(rich ? second : body, deep, rich ? 0.74 : 0.62), p.o), tyre: fill(mix(c[0], BLACK, 0.2), p.o), rim: fill(c[3], p.o), spoke: fill(c[2]), glint: fill(mix(c[4], c[3], 0.6), 0.2 * (p.o ?? 1)), accent: fill(mix(rich ? c[5] : c[3], of(p, rich ? c[5] : c[3]), rich ? 1 : 0.55), p.o),
          dusk: fill(deep, (0.36 - 0.06 * rich) * (p.o ?? 1)), shade: fill(deep, 0.3 * (p.o ?? 1)), light: fill(mix(c[3], of(p, c[3]), 0.2 + 0.25 * rich), p.o), far: fill(mix(c[2], deep, rich ? 0.72 : 0.34)), lamp: fill(mix(c[3], of(p, c[3]), 0.3), p.o), figure: fill(deep, p.o), seam: nib(mix(c[4], deep, 0.5), 3), thread: nib(mix(of(p, c[4]), c[3], 0.25), 5),
          air: nib(c[3], 6, 0.8 * (p.o ?? 1)),
        })[p.role];
      },
    },
    // Windows are left as bare paper; only accents take colour.
    ink: {
      about: 'Wet ink on paper: black with a plain palette, watercolour with a brilliant one. Every struck note throws a drop.',
      label: 'Ink', gl: 'ink', detail: 2, under: c => c[3], bare: '#000',
      reading: {body: ['#f00', 0], mass: [['#000', 0, 'source-over'], ['#00f', 6, 'lighter', true]], ledge: ['#000', 0, 'source-over'], plane: ['#000', 0, 'source-over'], tyre: ['#00f', 0], rim: ['#000', 0, 'source-over'], spoke: ['#00f', 0], dark: ['#00f', 0], accent: ['#0f0', 0], 'accent small': ['#00f', 1.6], light: ['#0f0', 0], 'light small': [['#000', 0, 'source-over'], ['#0f0', 0]], lamp: ['#0f0', 0], figure: [['#000', 0, 'source-over'], ['#00f', 0]],
        limb: ['#00f', 10, 'lighter', true], thread: ['#00f', 5, 'lighter', true], seam: ['#00f', 3, 'lighter', true], line: ['#000', 4, 'source-over', true], ground: ['#00f', 4.5, 'lighter', true], air: ['#00f', 3.6, 'lighter', true], far: ['#400', 0, 'lighten']},
    },
    // As few strokes as will still say what it is: a broad nib for the outline, a fine one for what lies inside it,
    // and flat colour laid a little beside the line.
    sketch: {
      about: 'A pen drawing over a two-plate print on grained paper. The line thins where it faces the sun, and shadows are printed as grain.',
      label: 'Sketch', gl: 'print', detail: 2, numbers: () => ({uManner: 0}), under: c => mix(c[3], WHITE, 0.45), bare: '#f00',
      reading: {body: ['#f00', 0], mass: ['#f00', 0], tyre: [['#f00', 0], ['#0d0', 0]], rim: ['#f00', 0, 'source-over'], spoke: ['#f00', 0, 'source-over'], dark: ['#0a0', 0], plane: ['#0f0', 0], dusk: ['#070', 0], shade: ['#080', 0], far: ['#00f', 0, 'lighten']},
      style: ({c, of, deep}) => p => {
        const o = p.o ?? 1, inside = deep(p.tint ?? 0.3), dab = (color, opacity) => [{fill: color, opacity, shift: [3.2, 2.6]}], main = (width, opacity = 1) => [{fill: 'deep', nib: width, lit: true, opacity: opacity * o}];
        if (p.role === 'contour') return p.fine ? nib(inside, 2.8, 0.9 * o) : main(11.5);
        if (p.role === 'thread') return p.tier === 1 ? nib(inside, 4.2, 0.9) : undefined;
        if (p.role === 'light') return [...dab(of(p, mix(c[2], c[5], 0.5)), (p.small ? 0.95 : 0.8) * o), ...(p.small ? [] : nib(inside, 2.4, o))];
        return ({limb: main(8), limb1: main(10), tyre: main(11), spoke: nib(inside, 2, 0.8 * o), ground: nib(inside, 2.4, 0.85 * o), air: nib(inside, 2.2, 0.55 * o), accent: dab(of(p, mix(c[2], c[5], 0.5)), 0.95 * o), figure: fill('deep', o)})[p.role];
      },
    },
  };

  // Leaded glass. A large shape is cut into pieces, a small one is a single piece, and a line is lead or a rod of glass.
  const LEAD = '#0d0b10';
  // A window is cut along curves a glazier can follow. Each manner gives the outlines of its pieces in the form's own units, over all that the form can fill.
  const CUTS = [
    // A fan that opens from below.
    ({box: [w, h], ground}) => {
      const from = ground + h * 0.42, far = Math.hypot(w * 0.6, h * 1.6), rings = 7, rays = 22, out = [], at = (r, a) => `${(r * Math.cos(a)).toFixed(1)} ${(from + r * Math.sin(a)).toFixed(1)}`;
      for (let k = 0; k < rings; k++) for (let j = 0; j < rays; j++) {
        const [r, q] = [k, k + 1].map(v => far * (0.16 + 0.84 * v / rings)), [a, b] = [j, j + 1].map(v => -Math.PI * (v + 0.5 * (k % 2)) / rays);
        out.push([`M${at(r, a)}A${r.toFixed(1)} ${r.toFixed(1)} 0 0 0 ${at(r, b)}L${at(q, b)}A${q.toFixed(1)} ${q.toFixed(1)} 0 0 1 ${at(q, a)}Z`, (r + q) / 2 * Math.cos((a + b) / 2) / w, k + j * 0.37]);
      }
      return out;
    },
    // Scales, the back row first.
    ({box: [w, h], ground}) => {
      const r = Math.max(w, h) / 11, out = [];
      for (let k = Math.ceil(h * 1.7 / r * 2); k > -4; k--) for (let i = -8; i <= 8; i++) {
        const x = (i + 0.5 * (Math.abs(k) % 2)) * 2 * r, y = ground - k * r * 0.5;
        for (const [s, extra] of [[1, 0], [0.54, 0.6]]) out.push([`M${(x - r * s).toFixed(1)} ${y.toFixed(1)}a${(r * s).toFixed(1)} ${(r * s).toFixed(1)} 0 1 1 ${(2 * r * s).toFixed(1)} 0a${(r * s).toFixed(1)} ${(r * s).toFixed(1)} 0 1 1 ${(-2 * r * s).toFixed(1)} 0Z`, x / w, k * 0.71 + i * 0.37 + extra]);
      }
      return out;
    },
    // A lattice of upright panes.
    ({box: [w, h], ground}) => {
      const {rand} = Loom.pen, out = [], wide = Math.max(w, h) / 13;
      for (let i = -9; i < 9; i++) {
        const [x, u] = [i, i + 1].map(v => (v + 0.36 * (rand(v + 31) - 0.5)) * wide), tall = wide * (1.2 + 1.7 * rand(i + 77));
        for (let y = ground + h * 0.3 + tall * rand(i + 5), k = 0; y > ground - h * 1.7; y -= tall, k++) {
          const four = [[x, y], [u, y], [u, y - tall], [x, y - tall]], cut = rand(i * 7 + k), corner = p => p.map(v => v.map(n => n.toFixed(1)).join(' ')).join('L');
          for (const [j, shape] of (cut > 0.6 ? cut > 0.8 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]] : [[0, 1, 2, 3]]).entries()) out.push([`M${corner(shape.map(n => four[n]))}Z`, (x + u) / 2 / w, i * 0.37 + k * 0.71 + j * 0.3]);
        }
      }
      return out;
    },
  ].map(make => { const made = new WeakMap(); return form => made.get(form) || made.set(form, make(form).map(([d, x, seed]) => [new Path2D(d), x, seed, Loom.lines.reach(Loom.lines.flatten(d))])).get(form); });

  // Another manner of a look: the same colours and the same shader, laid out in another way. `kin` names the look it belongs to.
  const manner = (kin, number, label, about) => { const of = Loom.materials[kin]; return {...of, kin, label, about, numbers: inks => ({...of.numbers(inks), uManner: number})}; };

  const glass = (manner, label, about) => ({
    about, ...(manner && {kin: 'glass'}), label, gl: 'leaded', detail: 2, under: c => c[0], numbers: () => ({uManner: manner}),
    tinted: ({c, of, at, rich}) => {
      const deep = night(c, rich), {rand} = Loom.pen;
      // One piece differs from the next in hue and in how much light it lets through.
      const pieces = (tint, plain, spread) => (ctx, form, px, [left, top, right, bottom]) => {
        ctx.lineWidth = 3 * px; ctx.strokeStyle = LEAD;
        for (const [path, x, seed, [x0, y0, x1, y1]] of CUTS[manner](form)) {
          if (x0 > right || x1 < left || y0 > bottom || y1 < top) continue;
          const r = rand(seed * 13.7 + 1), color = tint === undefined ? at(0.5 + 0.44 * x + 0.10 * (r - 0.5), plain) : at(tint + spread * (r - 0.5), plain), light = rand(seed * 5.1 + 3);
          ctx.fillStyle = light > 0.5 ? mix(color, WHITE, (light - 0.5) * 0.44) : mix(color, deep, (0.5 - light) * 0.66);
          ctx.fill(path); ctx.stroke(path);
        }
      };
      const piece = (color, gauge = 3) => [[color, 0, 'source-over'], [LEAD, gauge, 'source-over']], rod = (color, gauge) => [[LEAD, gauge + 5, 'source-over'], [color, gauge, 'source-over']];
      const milk = mix(c[3], WHITE, 0.4), lamp = p => mix(mix(c[3], WHITE, 0.3), of(p, c[5]), 0.28 + 0.2 * rich), small = p => p.small ? 1.6 : 3;
      return p => ({
        body: () => [[pieces(p.tint, c[2], 0.14), 0], [LEAD, 6, 'source-over']], coat: () => rich ? [[pieces(p.tint ?? 0.8, c[2], 0.10), 0], [LEAD, 4, 'source-over']] : undefined,
        mass: () => piece(mix(p.tint === undefined ? at(0.66, c[4]) : of(p, c[4]), WHITE, 0.10), p.small ? 1.4 : 4), ledge: () => piece(mix(milk, of(p, c[3]), 0.2), small(p)), plane: () => piece(mix(deep, at(0.6, c[4]), 0.42)), pane: () => piece(mix(deep, c[4], 0.12), 2),
        light: () => piece(lamp(p), small(p)), accent: () => piece(p.tint === undefined ? c[5] : of(p, c[5]), p.matte ? 0.8 : small(p)), dark: () => piece(mix(deep, at(0.72, c[1]), 0.35), p.small ? 1 : 3), tyre: () => piece('#17141d', 4), rim: () => piece(milk), spoke: () => [[LEAD, 0, 'source-over']],
        figure: () => [[LEAD, 0, 'source-over']], dusk: () => [[mix('#ffffff', deep, 0.62), 0, 'multiply']], shade: () => [[mix('#ffffff', deep, 0.55), 0, 'multiply']],
        limb: () => rod(mix(of(p, c[2]), WHITE, 0.12), 8), thread: () => rod(mix(of(p, c[3]), WHITE, 0.15), 1.6), contour: () => p.fine ? undefined : [[LEAD, 4, 'source-over']], seam: () => [[LEAD, 2.6, 'source-over']],
        ground: () => [[LEAD, 5, 'source-over']], air: () => rod(milk, 1.6), far: () => piece(mix(mix(deep, at(0.62, c[1]), 0.5), c[2], 0.18), 3), lamp: () => [[lamp(p), 0, 'source-over']],
      })[p.role]?.() || undefined;
    },
  });
  Object.assign(Loom.materials, {
    'block-rays': manner('block', 1, 'Block, rays', 'Flat cut colour with the sky in rays that turn slowly around the sun and widen on the low notes.'),
    'block-stripes': manner('block', 2, 'Block, stripes', 'Flat cut colour with five stripes that come in level and bend down around the sun, as painted on a wall in the seventies.'),
    'sketch-lines': manner('sketch', 1, 'Sketch, engraved', 'The same pen drawing with its shadows and its sky in engraved lines, as on a banknote.'),
    'sketch-dots': manner('sketch', 2, 'Sketch, dots', 'The same pen drawing over the coarse dots of a comic book.'),
    glass: glass(0, 'Glass', 'Leaded glass with the sun behind it. The sky is cut in rays and rings around the sun, every piece belongs to one part of the song, and the kick lets more light in.'),
    'glass-scales': glass(1, 'Glass, scales', 'The same window cut in overlapping scales, as in an art deco hall.'),
    'glass-lattice': glass(2, 'Glass, lattice', 'The same window in tall straight panes, cut across and corner to corner.'),
  });

  Loom.looks = Loom.materials;   // The name everyone outside this file uses.

  // What a look makes of a role: 'filled', 'line', both, 'bare' for a shape that is left as paper, or '' when it leaves it out.
  // `bare` in a material is the colour in `reading` that means paper.
  const grey = {colors: Array(6).fill('#888888'), ring: Array(8).fill('#888888'), rings: Array(6).fill('#888888'), sun: ['#888888', '#888888'], ink: ['#222222', '#222222'], rich: 0};
  Loom.painted = (look, role) => {
    const {style, tinted, reading = {}, bare} = Loom.materials[look], marks = style?.(inks(grey))({role, tier: 1, d: ''}) || [], own = tinted ? tinted(inks({...grey, rich: 1}))({role, tier: 1, d: ''}) : reading[role], read = own ? [own].flat(Array.isArray(own[0]) ? 1 : 0) : [];
    const words = marks.flatMap(m => m.nib || m.stroke && !m.fill ? 'line' : m.fill ? 'filled' : []);
    if (bare || !marks.length) words.push(...read.map(([color, width]) => width ? color === bare ? 'bare line' : 'line' : color === bare ? 'bare' : 'filled'));
    const all = new Set(words);
    if (all.has('filled')) all.delete('bare');
    return [...all].sort().join(', ');
  };

  // The recipe a loom needs to draw a material, or null for one that is all SVG. States written for the song's
  // own cloth carry over where the material shares them; the others start from their first state.
  Loom.recipeFor = (recipe, key) => {
    Loom.scenery.settle();
    const ingredient = Loom.ingredients[Loom.materials[key]?.gl], states = ingredient && Object.keys(ingredient.states);
    return ingredient ? {...recipe, ingredient, timeline: recipe.timeline.every(c => states.includes(c.state)) ? recipe.timeline : [{state: states[0]}]} : null;
  };

  // The figure of one stage: its outline for the WebGL picture, the numbers that picture needs, and SVG detail in front.
  Loom.createFigureLayer = svg => {
    const raster = Loom.figures.createRaster(), paint = Loom.figures.createPainter(svg);
    return {
      raster: (material, poses, w, h, tone, flow = 0) => {
        const reading = material.tinted?.(inks(tone, flow)) || material.reading || poses.some(p => p.form.floor) && material.mirror;
        return reading ? raster(poses, w, h, {...material, reading}) : undefined;
      },
      numbers: (material, {poses, tone, flow = 0}) => ({...Loom.scenery.amounts(poses, {flow}), ...material.numbers?.(inks(tone, flow))}),
      draw(material, {poses, width, height, tone, flow = 0}) {
        const set = inks(tone, flow);
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        paint({poses, width, height, detail: material.detail, veil: material.veil?.(tone.colors), style: material.style ? material.style(set) : () => null,
          ramp: {ring: Array.from({length: 17}, (_, i) => set.at(i / 16, tone.colors[2])), deep: Array.from({length: 17}, (_, i) => set.deep(i / 16))}});
      },
    };
  };
})();

// ---- stage.js
// The whole picture, ready to use. A page gives it a box, a score and a recipe, tells it what to show, and draws it
// at a moment of the song:
//   const {score, recipe} = Loom.study(), stage = Loom.createStage(box, score, recipe);
//   stage.set({look: 'sketch', form: 'whale', behind: 'city', palette: 'tropic'});
//   stage.draw(seconds);
// The stage has no clock and no sound of its own. `follow` gives it a player's.
(function () {
  const TURN = 1.4, TINT = 0.9, FADE = 0.7;   // Seconds a figure, a palette and a material take to change over.
  const NS = 'http://www.w3.org/2000/svg';
  const known = (kind, name, names) => { if (!names.includes(name)) throw new Error(`Unknown ${kind} "${name}". There are: ${names.join(', ')}`); };
  const wearable = name => { if (name !== 'song' && !Loom.palette(name)) known('palette', name, ['song', ...Object.keys(Loom.palettes), 'mix-<number>']); };
  const smooth = k => k * k * (3 - 2 * k);

  Loom.createStage = function (box, score, recipe) {
    const layer = (make, name) => { const n = make(); n.setAttribute('class', name); n.setAttribute('aria-hidden', 'true'); n.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'; box.append(n); return n; };
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    const svg = () => document.createElementNS(NS, 'svg');
    const view = layer(() => document.createElement('canvas'), 'view'), front = layer(svg, 'front'), over = layer(svg, 'strings');
    let loom;
    try { loom = Loom.createLoom(view, score); } catch (e) { for (const n of [view, front, over]) n.remove(); throw e; }
    const {sound} = loom, figures = Loom.createFigureLayer(front), strings = Loom.ingredients.strings.mount(over, sound, recipe);
    const forms = Object.keys(Loom.forms), distances = [...forms.filter(f => Loom.forms[f].far), ...Object.keys(Loom.scenes)], looks = recipe.forms ? ['cloth', ...Object.keys(Loom.materials)] : ['cloth'];

    for (const cue of recipe.forms || []) {
      if (cue.look) known('look', cue.look, looks);
      if (cue.palette) wearable(cue.palette);
    }
    let look, pinned = null, ahead = null, coming = 0, picked = null, palette = 'song', turn = null, tint = null, onScreen = null, last = 0, moving = false, drawn = false, stale = false, shape = 16 / 9;
    view.addEventListener('webglcontextrestored', () => { stale = true; });

    function dress(next, gently) {
      if (!recipe.forms && Loom.materials[next]) throw new Error(`The look "${next}" shows figures, and this recipe has no \`forms\`.`);
      known('look', next, looks);
      if (next === look) return;
      if (drawn && gently) dissolve();
      look = next;
      const material = Loom.materials[look], needs = material ? Loom.recipeFor(recipe, look) : recipe;
      if (needs) loom.use(needs);
      view.style.visibility = needs ? 'visible' : 'hidden';
      front.style.display = material ? 'block' : 'none';
      over.style.display = material ? 'none' : 'block';
    }
    // The last frame stays on top and fades while the new material plays beneath it.
    function dissolve() {
      const ghost = document.createElement('div');
      ghost.className = 'ghost';
      ghost.style.cssText = 'position:absolute;inset:0;pointer-events:none';
      ghost.append(...[view, front, over].filter(n => n.style.display !== 'none' && n.style.visibility !== 'hidden').map(n => {
        if (n !== view) { const copy = n.cloneNode(true); copy.innerHTML = copy.innerHTML.replaceAll('under', 'ghost').replaceAll('string-', 'ghost-'); return copy; }
        const still = document.createElement('canvas');
        still.width = view.width; still.height = view.height; still.style.cssText = view.style.cssText;
        still.getContext('2d').drawImage(view, 0, 0);
        return still;
      }));
      box.querySelector('.ghost')?.remove();
      box.append(ghost);
      ghost.animate([{opacity: 1}, {opacity: 0}], {duration: FADE * 1000, easing: 'cubic-bezier(.4, 0, .3, 1)', fill: 'forwards'}).finished.then(() => ghost.remove(), () => ghost.remove());
    }

    const motionAt = t => Loom.motion(sound, recipe, t, shape);
    const glass = () => !!Loom.materials[look]?.tubes;
    const live = (t, aspect) => picked ? Loom.figures.pose(picked, motionAt(t)) : Loom.figures.cast(recipe.forms, t, motionAt, aspect, glass());
    // The figure on screen turns into the next one from wherever it is, so quick picks never jump, and it works while paused.
    function posesAt(t, aspect) {
      const now = live(t, aspect), x = turn ? (performance.now() - turn.began) / 1000 / TURN : 1;
      if (x >= 1) { turn = null; return onScreen = now; }
      // Aim for where the next figure will be when the change is over.
      turn.plan ||= Loom.figures.become(turn.from, live(t + (moving ? TURN * (1 - x) : 0), aspect), aspect, glass());
      return onScreen = Loom.figures.morph(turn.plan, now, x);
    }
    function toneAt(t) {
      const now = Loom.tone(recipe, palette, t), k = tint ? Math.min(1, (performance.now() - tint.began) / 1000 / TINT) : 1;
      if (k === 1) { tint = null; return now; }
      return Loom.mixTone(Loom.tone(recipe, tint.from, t), now, smooth(k));
    }

    // What the next scene of the song needs is made ready while this one plays.
    function prepare(t) {
      const next = !picked && recipe.forms?.[t < recipe.forms[0].at ? 0 : Loom.figures.cueAt(recipe.forms, t) + 1];
      if (!next || next === ahead) return;
      ready(ahead = next);
    }
    function ready(next) {
      const key = pinned ?? Loom.figures.lookAt(recipe, next.at), needs = Loom.materials[key] ? Loom.recipeFor(recipe, key) : recipe;
      if (needs) loom.prepare(needs, Loom.scenery.amounts(Loom.scenes[next.behind] ? [{scene: next.behind}] : [], {flow: 0}));
    }

    function scene() {
      const {form, behind, shot} = picked || recipe.forms?.[Loom.figures.cueAt(recipe.forms, last)] || {};
      return {look, palette, song: !picked, songLook: !pinned, ...(form && {form, behind}), ...(shot && {shot})};
    }
    // Any of: look, form, behind, shot, palette. `shot` is how the figure is framed, as in a recipe, and stays as long as the form does. `form: null` hands the figures back to the song, `look: null` the look and
    // `palette: 'song'` the colours, and `behind: null` clears the backdrop.
    // Every change is animated unless `instant` is true.
    function set(next, instant = false) {
      stale = true;
      if (instant) drawn = false;
      if ('look' in next) { dress(next.look ?? Loom.figures.lookAt(recipe, last), true); pinned = next.look ?? null; ahead = null; coming = 0; }
      if ('palette' in next && next.palette !== palette) {
        wearable(next.palette);
        tint = instant ? null : {from: palette, began: performance.now()};
        palette = next.palette;
      }
      if ('form' in next || 'behind' in next || 'shot' in next) {
        const now = scene(), form = next.form === undefined ? now.form : next.form, behind = 'behind' in next ? next.behind : 'form' in next ? picked?.behind : now.behind, shot = 'shot' in next ? next.shot : form === now.form ? now.shot : undefined;
        if (form) known('form', form, forms);
        if (behind) known('backdrop', behind, distances);
        picked = form ? {form, behind: behind && behind !== form ? behind : undefined, ...(shot && {shot})} : null;
        turn = instant || !onScreen ? null : {from: onScreen, began: performance.now()};
      }
      return scene();
    }

    // Draw the song at `t` seconds and return the tone it was drawn in. `ratio` is pixels per CSS pixel, by default what the
    // screen has, up to 2560 across. `playing` lets a change aim ahead. `held` (Map of part id to 0-1), `focus` and `focusAt` light single strings on the open cloth.
    function draw(t, {width = box.clientWidth, height = box.clientHeight, ratio = Math.min(devicePixelRatio || 1, 2560 / width), playing = false, held, focus = 0, focusAt = 0} = {}) {
      if (!pinned) dress(Loom.figures.lookAt(recipe, t));
      last = t; moving = playing; drawn = true; stale = false; shape = width / height;
      const w = Math.round(width * ratio), h = Math.round(height * ratio), tone = toneAt(t), material = Loom.materials[look];
      if (material) {
        const poses = posesAt(t, w / h), {flow} = motionAt(t);
        if (material.gl) loom.draw(t, w, h, {tone, figure: figures.raster(material, poses, w, h, tone, flow), ...figures.numbers(material, {poses, tone, flow})});
        figures.draw(material, {poses, width, height, tone, flow});
      } else {
        loom.draw(t, w, h, {tone, uFocus: focus, uFocusAt: focusAt});
        strings.draw(t, width, height, stringsAt(t), tone, held);
      }
      prepare(t);
      return tone;
    }
    // Keep up with a player: anything whose `state()` returns {position, playing}, such as this package's Transport.
    // Draws only when the picture has changed, and at most `fps` times a second. When the machine is too busy for that,
    // it gives up resolution before motion, and takes it back once things are calm. Returns a function that stops it.
    let leave = null;
    function follow(transport, {fps = 30, ...options} = {}) {
      leave?.();
      const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
      let frame = 0, due = 0, shown = null, size = '', quality = 1, ceiling = 1, slow = 0, easy = 0, raised = -1e9, before = 0;
      const step = now => {
        frame = requestAnimationFrame(step);
        if (now < due - 2) return;
        due = Math.max(due + 1000 / fps, now);
        // What the song needs later is made ready one shader at a time, so that a jump is as smooth as a cut.
        if (drawn && !loom.warm() && !picked && coming < (recipe.forms?.length || 0)) ready(recipe.forms[coming++]);
        const {position, playing} = transport.state(), room = `${box.clientWidth}x${box.clientHeight}`;
        if (!box.clientWidth || !box.clientHeight || position === shown && room === size && !stage.changing()) return;
        // For someone who asked for less motion the picture holds still, and moves on when they seek or pause.
        if (calm?.matches && playing && shown !== null && room === size && Math.abs(position - shown) < 8 && !stage.changing()) return;
        size = room;
        draw(shown = position, {ratio: Math.min(devicePixelRatio || 1, 2560 / box.clientWidth) * quality, ...options, playing});
        const late = playing && now - before > 1350 / fps;
        slow = late ? slow + 1 : Math.max(0, slow - 0.25);
        easy = playing && !late ? easy + 1 : 0;
        before = now;
        if (slow > 12 && quality > 0.5) {
          quality -= 0.125;
          slow = easy = 0;
          if (now - raised < 6000) ceiling = quality;   // A step up that fails straight away marks the limit of this machine.
        }
        // A passing hitch must not soften the rest of the song.
        if (easy > 8 * fps && quality < ceiling) { quality += 0.125; raised = now; easy = 0; }
      };
      frame = requestAnimationFrame(step);
      return leave = () => { cancelAnimationFrame(frame); leave = null; };
    }
    // Light only these parts, as when a listener solos a stem. Nothing, or an empty list, brings them all back.
    function solo(ids) {
      const chosen = ids?.length ? new Set(ids.map(sound.row)) : null;
      sound.weight.forEach((_, part) => { sound.weight[part] = !chosen || chosen.has(part) ? 1 : 0; });
      if (drawn) draw(last);
    }
    function destroy() {
      leave?.();
      for (const n of [view, front, over, ...box.querySelectorAll('.ghost')]) n.remove();
      view.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
    }
    const stringsAt = t => Loom.resolve(Loom.ingredients.strings.states, recipe.strings, t);

    dress(Loom.figures.lookAt(recipe, 0));
    const stage = {
      sound, view, looks, forms, distances, set, draw, follow, solo, destroy, scene,
      changing: () => stale || !!(turn || tint),   // True while a paused page still has to draw.
      stringAt: (x, y, t) => strings.pick(x, y, box.clientWidth, box.clientHeight, stringsAt(t)),
    };
    return stage;
  };
})();

// ---- palettes.js
// Colour worlds any song can wear. Each has four chapters; the recipe decides when
// a chapter begins, so changing colour never changes the story.
// Plain palettes give six role colours per chapter: 0 shadow, 1 body and sky, 2 sheen, 3 key light, 4 fill light, 5 lamps and sun.
Object.assign(Loom.palettes, {
  dark: {
    label: 'Dark', about: 'Black and silver, almost without hue.',
    lens: {uExposure: 1.05, uVignette: 0.7, uBloom: 0.14},
    chapters: [
      ['#020203', '#0d0f13', '#7b818c', '#dfe2e8', '#1b1f27', '#8a8f9a'],
      ['#030202', '#160f0f', '#8d7a75', '#ece1da', '#261b1c', '#9a8880'],
      ['#010203', '#0a1114', '#667a83', '#d5e0e5', '#142027', '#7f929b'],
      ['#040303', '#120f0d', '#9c8f84', '#fbf3e8', '#1d1815', '#a8937c'],
    ],
  },
  neon: {
    label: 'Neon', about: 'Hot pink, violet and electric blue on black.',
    lens: {uBloom: 0.3},
    chapters: [
      ['#04010a', '#1c0430', '#ff3fa4', '#ffc4e4', '#2f3bff', '#ff3fa4'],
      ['#0a0106', '#3d0620', '#ff4d5e', '#ffd9c8', '#a21cff', '#ff8a3d'],
      ['#02030d', '#0a0f45', '#4f7bff', '#cfdeff', '#ff2f9e', '#5f8bff'],
      ['#0a0208', '#33070f', '#ff7a35', '#ffe2a8', '#ff1f8a', '#ff9a3d'],
    ],
  },
  pastel: {
    label: 'Pastel', about: 'Powder pink, mint and cream over soft lilac.',
    lens: {uExposure: 0.78, uVignette: 0.12, uBloom: 0.24},
    chapters: [
      ['#6d6a9a', '#7f74aa', '#f3c4da', '#ffeee8', '#8fd0c6', '#ffe3c8'],
      ['#96687e', '#ad7483', '#ffc6b6', '#fff0e0', '#b9a2e0', '#ffd9c0'],
      ['#5f7ba0', '#7192bb', '#c4e0f4', '#f3f9ff', '#ceb4ea', '#dceaf5'],
      ['#9c6f80', '#bd8583', '#ffd9a0', '#fff6d8', '#ee94ae', '#ffd9a8'],
    ],
  },
  cyber: {
    label: 'Cyber', about: 'Mint and violet light on black.',
    lens: {uBloom: 0.24},
    chapters: [
      ['#010406', '#04181c', '#2ff5d0', '#dcfff4', '#5a1cff', '#2ff5d0'],
      ['#03010a', '#150838', '#9a5cff', '#e6d4ff', '#00d5ff', '#b18cff'],
      ['#010503', '#06200f', '#a8f52e', '#f0ffc8', '#0a5bff', '#c8ff5a'],
      ['#02040a', '#070d1a', '#8fbcff', '#f2f8ff', '#00ffae', '#7fd0ff'],
    ],
  },

  // Brilliant palettes: a ring of eight hues, the night behind them, and where each chapter stands on the ring.
  // Every part of the song keeps its own place on it, so one picture holds the whole ring at once.
  aurora: {
    label: 'Aurora', about: 'Green, blue and violet over deep navy.', night: '#04081c', turns: [0, 0.3, 0.55, 0.08],
    ring: ['#3dffa0', '#12e6c8', '#2aa8ff', '#5b5cff', '#a24bff', '#ff4fc3', '#7c5cff', '#18b9e6'],
  },
  tropic: {
    label: 'Tropic', about: 'Hot pink through orange to gold, answered by turquoise.', night: '#1a0524', turns: [0, 0.2, 0.8, 0.12],
    ring: ['#ff2f7d', '#ff6a3d', '#ffb43a', '#ffe27a', '#3fe0c5', '#14b4c8', '#8a4dff', '#ff3fb0'],
  },
  prism: {
    label: 'Prism', about: 'The whole spectrum at full strength.', night: '#07070d', turns: [0.94, 0.6, 0.78, 0.14],
    ring: ['#ff2a3d', '#ff8a1f', '#ffe83b', '#38f06a', '#14e0e0', '#2a7dff', '#7a3cff', '#ff2fc0'],
  },
  nebula: {
    label: 'Nebula', about: 'Violet and blue with warm pink in them.', night: '#07041a', turns: [0.5, 0, 0.62, 0.2],
    ring: ['#ff4fa0', '#ff7a5c', '#ffb86b', '#ff6aa8', '#b04dff', '#5a4dff', '#2aa8ff', '#8a5cff'],
  },
  peacock: {
    label: 'Peacock', about: 'Teal and ultramarine with a flash of gold.', night: '#021018', turns: [0, 0.3, 0.12, 0.86],
    ring: ['#08c7b0', '#0a9fe0', '#2a5cf0', '#6a3fe0', '#2f7be8', '#0fbf9a', '#8fd14a', '#f0b429'],
  },
  peony: {
    label: 'Peony', about: 'Crimson, coral and magenta.', night: '#1c0414', turns: [0, 0.6, 0.25, 0.9],
    ring: ['#ff1f5a', '#ff4d4d', '#ff8a3c', '#ffb0a0', '#ff5fa8', '#d02fd6', '#8a2fe0', '#e01f8f'],
  },
  dunhuang: {
    label: 'Dunhuang', about: 'Mineral pigments from the Mogao caves: cinnabar and ochre, with malachite and azurite.', night: '#17110c', turns: [0.5, 0.58, 0.97, 0.46],
    ring: ['#2fa58c', '#2f8fb8', '#3a5fb0', '#7a5a9a', '#c9525a', '#de4a2b', '#e39a34', '#9fb56a'],
  },
  opal: {
    label: 'Opal', about: 'Pearly pastels in full daylight.', night: '#8f86b8', light: true, turns: [0, 0.55, 0.3, 0.12], lens: {uExposure: 0.9, uVignette: 0.06, uBloom: 0.22, uVivid: 0.4},
    ring: ['#ffb3dd', '#ffd0a8', '#fff09a', '#b4f5c8', '#9cebf5', '#a8c4ff', '#cdb0ff', '#f5abee'],
  },
});

// ---- score.js
// What the pictures know about a song, made from its notes, and a short piece of our own to try them with.
(function () {
  const RATE = 31.25;   // Level frames in a second.
  // How loud a part is, guessed from its notes: struck at once, sinking while held, gone soon after.
  function levelsOf(notes, frames, rate) {
    const out = new Float32Array(frames);
    for (const [start, length, , velocity] of notes) {
      const end = start + length, last = Math.min(frames, Math.ceil((end + 0.6) * rate));
      for (let i = Math.max(0, Math.ceil(start * rate)); i < last; i++) {
        const t = i / rate, held = 0.45 + 0.55 * Math.exp(-(Math.min(t, end) - start) * 2.2);
        out[i] = Math.max(out[i], velocity / 127 * held * (t > end ? Math.exp(-(t - end) * 9) : 1));
      }
    }
    return out;
  }

  // When a part was struck, guessed from its level: at every quick rise, until it falls silent or is struck again.
  // The pitch is unknown, so every note gets the same one.
  function notesOf(levels, rate) {
    const notes = [], back = Math.max(1, Math.round(rate * 0.1)), apart = 0.12, sounding = 0.06;
    let open = null;
    const close = i => { if (open) notes.push([open.at, Math.max(0.05, i / rate - open.at), 60, Math.max(1, Math.round(127 * Math.min(1, open.top)))]); open = null; };
    for (let i = 0; i < levels.length; i++) {
      const v = levels[i];
      let before = v;
      for (let k = Math.max(0, i - back); k < i; k++) before = Math.min(before, levels[k]);
      if (open && v < sounding / 2) close(i);
      if (v >= sounding && (!open || v - before > 0.12 && i / rate - open.at > apart)) { close(i); open = {at: i / rate, top: v}; }
      if (open) open.top = Math.max(open.top, v);
    }
    close(levels.length);
    return notes;
  }

  // The moves of one controller as a line through few points, [second, value, second, value, ...]. A value holds until the next
  // one, but moves that follow each other closely are one turn of the hand and glide. What a straight line says already, give or take one step of 127, is left out.
  function lineOf(moves) {
    const all = [], out = [];
    for (const [t, v] of [...moves].sort((a, b) => a[0] - b[0])) {
      const last = all.at(-1);
      if (last && t <= last[0]) { last[1] = v; continue; }
      if (last && t - last[0] > 0.25 && v !== last[1]) all.push([t - 0.03, last[1]]);
      all.push([t, v]);
    }
    let from = all[0], low = -Infinity, high = Infinity;
    all.forEach(([t, v], i) => {
      if (i) {
        const slope = (v - from[1]) / (t - from[0]);
        if (slope < low || slope > high) { from = all[i - 1]; out.push(from); low = -Infinity; high = Infinity; }
        low = Math.max(low, (v - 1 - from[1]) / (t - from[0])); high = Math.min(high, (v + 1 - from[1]) / (t - from[0]));
      } else out.push(from);
    });
    if (all.length > 1) out.push(all.at(-1));
    return out.flatMap(([t, v]) => [Math.round(t * 100) / 100, v]);
  }

  // `notes` are [start in seconds, length in seconds, MIDI pitch, velocity 1-127]. `levels` are 0-1, `rate` of them a
  // second, measured from the part's own recording. They show how it was played, so give them when there are stems.
  // Either one is enough, and the other is then guessed from it. `controls` are the moves of its MIDI controllers by number,
  // each [second, 0-127], and `words` what it sings, each [second, text]. A part with only these is heard in the others, as a
  // hand on the whole desk is. It is no part of the picture, but `sound.control` and `sound.words` know it.
  Loom.makeScore = function ({title = '', bpm, duration, rate = RATE, parts: given}) {
    if (!(bpm > 0)) throw new Error('A score needs `bpm`, the tempo in quarter notes a minute.');
    if (!Array.isArray(given) || !given.length) throw new Error('A score needs `parts`, a list of {id, name, notes}.');
    const known = given.map((p, i) => ({...p, id: p.id ?? i + 1})), parts = known.filter(p => p.notes?.length || p.levels || !(p.controls || p.words));
    if (!parts.length) throw new Error('A score needs at least one part with `notes` or `levels`.');
    const ids = parts.map(p => p.id), named = i => `Part "${parts[i].name ?? ids[i]}"`;
    known.forEach(({id}, i) => { if (known.findIndex(p => p.id === id) !== i) throw new Error(`Two parts have the id ${JSON.stringify(id)}.`); });
    parts.forEach(({notes = [], levels}, i) => {
      if (!notes.length && !levels) throw new Error(`${named(i)} has neither \`notes\` nor \`levels\`.`);
      const bad = notes.find(note => !(Array.isArray(note) && note.length >= 4 && note.slice(0, 4).every(Number.isFinite) && note[0] >= 0 && note[1] >= 0));
      if (bad) throw new Error(`${named(i)} has a note that is not [start, length, pitch, velocity]: ${JSON.stringify(bad)}`);
    });
    const long = duration ?? parts.reduce((most, {notes = [], levels}) => notes.reduce((m, [a, b]) => Math.max(m, a + b), Math.max(most, levels ? levels.length / rate : 0)), 0);
    if (!(long > 0)) throw new Error('A score needs a `duration` in seconds.');
    const frames = Math.max(2, Math.ceil(long * rate)), bytes = new Uint8Array(parts.length * frames);
    parts.forEach(({notes = [], levels}, i) => {
      const row = levels || levelsOf(notes, frames, rate);
      for (let k = 0; k < frames; k++) bytes[i * frames + k] = Math.round(255 * Math.max(0, Math.min(1, row[k] || 0)));
    });
    const played = parts.map(({notes = [], levels}) => notes.length ? notes : notesOf(levels, rate));
    let energy = '';
    for (let i = 0; i < bytes.length; i += 8192) energy += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return {
      title, bpm, rate, duration: long, frames, energy: btoa(energy),
      parts: parts.map(({name, group = '', role = ''}, i) => ({id: ids[i], name: name ?? String(ids[i]), group, role})),
      notes: played.flatMap((notes, i) => notes.map(([a, b, c, d]) => [a, b, c, d, i])).sort((a, b) => a[0] - b[0]),
      ...(known.some(p => p.controls) && {controls: Object.fromEntries(known.filter(p => p.controls).map(p => [p.id, Object.fromEntries(Object.entries(p.controls).filter(([, moves]) => moves.length).map(([number, moves]) => [number, lineOf(moves)]))]))}),
      ...(known.some(p => p.words) && {words: known.flatMap(p => (p.words || []).map(([t, word]) => [t, word, p.id])).sort((a, b) => a[0] - b[0])}),
    };
  };

  // Forty bars in D minor for sixteen parts, with a scene every four bars. Nothing here is a recording.
  Loom.study = function () {
    const BPM = 112, beat = 60 / BPM, BARS = 40, parts = [], chords = [[50, 57, 60, 65], [46, 53, 57, 62], [53, 57, 60, 64], [48, 55, 58, 64]];
    const chance = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    // `when` lists the bars a part plays in, as [from, to), and `write(bar)` its notes as [beat, beats, pitch, velocity].
    const part = (name, group, when, write) => parts.push({name, group, notes: Array.from({length: BARS}, (_, bar) => bar).filter(bar => when.some(([a, b]) => bar >= a && bar < b)).flatMap(bar => write(bar, chords[bar >> 1 & 3]).map(([at, long, pitch, velocity]) => [(bar * 4 + at) * beat, long * beat, pitch, velocity])).filter(n => n[0] >= 0)});
    const every = (step, make) => Array.from({length: Math.round(4 / step)}, (_, i) => make(i * step, i)).filter(Boolean);
    part('Kick', 'Drums', [[4, 36], [38, 40]], () => every(1, at => [at, 0.2, 36, 118]));
    part('Clap', 'Drums', [[8, 24], [28, 36]], () => [[1, 0.15, 39, 92], [3, 0.15, 39, 98]]);
    part('Hat', 'Drums', [[6, 36]], bar => every(0.5, (at, i) => i % 2 && [at, 0.1, 42, 66 + 30 * chance(bar * 8 + i)]));
    part('Shaker', 'Drums', [[12, 24], [28, 36]], bar => every(0.25, (at, i) => [at, 0.08, 70, 40 + 36 * chance(bar * 16 + i + 7)]));
    part('Bass', 'Low', [[4, 24], [26, 38]], (bar, c) => every(0.5, (at, i) => i !== 0 && i !== 4 && [at, 0.4, c[0] - 12 + (i === 7 ? 7 : 0), 84 + 20 * chance(bar + i)]));
    part('Sub', 'Low', [[8, 24], [28, 36]], (bar, c) => [[0.5, 3.3, c[0] - 24, 88]]);
    part('Piano', 'Keys', [[0, 12], [16, 32], [36, 40]], (bar, c) => c.flatMap((p, i) => [[0.02 * i, 1.6, p + 12, 74], [2.5 + 0.02 * i, 1, p + 12, 62]]));
    part('Marimba', 'Keys', [[8, 24], [28, 36]], (bar, c) => every(0.5, (at, i) => chance(bar * 5 + i) > 0.35 && [at, 0.25, c[(i * 3 + bar) % 4] + 24, 70 + 40 * chance(i + bar * 3)]));
    part('Vibraphone', 'Keys', [[24, 40]], (bar, c) => [[0, 2, c[3] + 12, 72], [1.5, 2, c[1] + 24, 66], [3, 1.5, c[2] + 24, 70]]);
    part('Pad', 'Air', [[0, 40]], (bar, c) => bar % 2 ? [] : c.map(p => [0, 7.6, p + 12, 58]));
    part('Bells', 'Air', [[0, 8], [12, 16], [24, 40]], (bar, c) => [[1, 2, c[2] + 36, 60], [3.5, 2, c[bar % 4] + 36, 54]].filter((_, i) => bar % 2 || !i));
    const line = [[0, 1.5, 0], [1.5, 0.5, 2], [2, 2, 3], [4, 1, 5], [5, 1, 3], [6, 2, 2]], scale = [62, 64, 65, 67, 69, 72, 74];
    const sing = (up, soft) => bar => line.filter(([at]) => (at >= 4) === (bar % 2 === 1)).map(([at, long, i]) => [at % 4, long * 0.94, scale[(i + (bar >> 2) % 3) % 7] + up, soft + 14 * chance(bar + at)]);
    part('Horn', 'Lead', [[12, 20], [32, 36]], sing(-5, 92));
    part('Viola', 'Lead', [[4, 8], [20, 28], [36, 40]], sing(0, 84));
    part('Voice', 'Lead', [[16, 24], [28, 36]], sing(7, 88));
    part('Clarinet', 'Lead', [[10, 14], [24, 28]], sing(12, 74));
    part('Cello', 'Lead', [[0, 4], [22, 30], [36, 40]], (bar, c) => [[0, 3.8, c[0], 80]]);
    const scene = (bar, form, behind, way = 1) => ({at: bar * 4 * beat, form, behind, shot: Loom.forms[form].shots[way - 1]}), id = name => parts.findIndex(p => p.name === name) + 1;
    return {
      score: Loom.makeScore({title: 'Study', bpm: BPM, duration: BARS * 4 * beat + 2, parts}),
      recipe: Loom.addSong('study', {
        groups: {low: {parts: ['Kick', 'Bass', 'Sub'].map(id)}, voice: {parts: ['Horn', 'Viola', 'Voice', 'Clarinet'].map(id)}, air: {parts: ['Pad', 'Bells'].map(id), window: 0.4}},
        palette: 'tropic', chapters: [0, 12, 24, 32].map(bar => ({at: bar * 4 * beat, over: 4})),
        forms: [scene(0, 'palms', undefined, 3), scene(4, 'coupe', 'street'), scene(8, 'hotel', undefined, 2), scene(12, 'city'), scene(16, 'rooms', 'stars', 3), scene(20, 'flamingo', 'palms', 2), scene(24, 'jellyfish'), scene(28, 'piano', 'stars', 2), scene(32, 'whale', 'city'), scene(36, 'tree', 'mountains', 3)],
      }),
    };
  };
})();

// ---- song.js
// From a finished song to a first picture: read its MIDI, find where the music changes, and draft a recipe to work on.
(function () {
  // The notes of a MIDI file as `makeScore` wants them, one part for each track that plays. A track may use several channels to
  // bend its notes one by one. Only a file with a single track is taken apart by channel, because it holds the whole band.
  // `data` is what `readFile` or `arrayBuffer()` gives. Tempo changes are followed, and `bpm` is the tempo that lasts longest.
  // A part also brings the controllers that move in it, such as a filter, and the words that are sung. A track that has only
  // those comes last, with no notes.
  Loom.readMidi = function (data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const said = (from, to) => new TextDecoder().decode(bytes.subarray(from, to)).replaceAll('\0', ''), text = (from, to) => said(from, to).trim();
    if (bytes.length < 14 || text(0, 4) !== 'MThd') throw new Error('This is not a MIDI file.');
    const division = view.getUint16(12), tempos = [], tracks = [], others = [];
    if (division & 0x8000) throw new Error('This MIDI file counts in film frames. Export it again with bars and beats.');
    let title = '', last = 0;
    for (let at = 8 + view.getUint32(4); at + 8 <= bytes.length;) {
      const kind = text(at, at + 4), end = Math.min(bytes.length, at + 8 + view.getUint32(at + 4));
      let i = at + 8, tick = 0, status = 0, name = '';
      at = end;
      if (kind !== 'MTrk') continue;
      const channels = new Map(), open = new Map(), moves = new Map(), words = [], long = () => { let v = 0, b; do { b = bytes[i++]; v = v * 128 + (b & 127); } while (b & 128 && i < end); return v; };
      while (i < end) {
        tick += long();
        const lead = bytes[i] & 128 ? bytes[i++] : status;
        if (lead === 0xff) {
          const type = bytes[i++], size = long();
          if (type === 0x51 && size === 3) tempos.push([tick, (bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2]) / 1e6]);
          if (type === 0x03 && !name) name = text(i, i + size);
          if (type === 0x05 && said(i, i + size)) words.push([tick, said(i, i + size)]);
          i += size;
        } else if (lead >= 0xf0) i += long();
        else {
          status = lead;
          const what = lead >> 4, channel = lead & 15, pitch = bytes[i++], force = what === 0xc || what === 0xd ? 0 : bytes[i++], key = channel * 128 + pitch;
          if (what === 0xb && pitch < 120) {   // Above 119 a controller is an order, such as all notes off.
            const key = `${channel} ${pitch}`;
            if (!moves.has(key)) moves.set(key, []);
            moves.get(key).push([tick, force]);
          }
          if (what !== 0x9 && what !== 0x8) continue;
          if (what === 0x9 && force) {
            const note = [tick, null, pitch, force];
            if (!channels.has(channel)) channels.set(channel, []);
            channels.get(channel).push(note);
            open.set(key, [...open.get(key) || [], note]);
          } else { const note = open.get(key)?.shift(); if (note) note[1] = tick; }
        }
      }
      for (const notes of open.values()) for (const note of notes) note[1] = tick;   // A note that is never let go lasts as long as its track.
      last = Math.max(last, tick);
      if (!channels.size) title ||= name;   // The first track without notes carries the name of the piece.
      if (channels.size) tracks.push({name, channels, moves, words}); else if (moves.size || words.length) others.push({name, moves, words});
    }
    if (!tracks.length) throw new Error('This MIDI file has no notes.');
    // The controllers of one channel, or of a whole track, where the first channel that moves one speaks for the others.
    const turned = (moves, only) => { const all = {}; for (const [key, points] of moves) { const [channel, number] = key.split(' '); if (only === undefined || +channel === only) all[number] ??= points; } return all; };
    const drums = channels => channels.every(c => c === 9) ? 'Drums' : '', called = (name, channel) => name || `Channel ${channel + 1}`;
    const parts = tracks.length > 1 ? tracks.map(({name, channels, moves, words}) => ({name: called(name, [...channels.keys()][0]), group: drums([...channels.keys()]), notes: [...channels.values()].flat().sort((a, b) => a[0] - b[0]), controls: turned(moves), words}))
      : [...tracks[0].channels].map(([channel, notes], i, all) => ({name: all.length > 1 ? `${tracks[0].name} Channel ${channel + 1}`.trim() : called(tracks[0].name, channel), group: drums([channel]), notes, controls: turned(tracks[0].moves, channel), words: i ? [] : tracks[0].words}));
    others.forEach(({name, moves, words}, i) => parts.push({name: name || `Track without notes ${i + 1}`, group: '', notes: [], controls: turned(moves), words}));
    // Seconds at each change of tempo. Until the first one a quarter note lasts half a second.
    const beats = [[0, 0.5, 0]], held = new Map();
    for (const [tick, beat] of tempos.sort((a, b) => a[0] - b[0])) { const [from, was, at] = beats.at(-1); beats.push([tick, beat, at + (tick - from) * was / division]); }
    beats.forEach(([from, beat, at], i) => { const [, , to] = beats[i + 1] || [0, 0, at + Math.max(0, last - from) * beat / division]; held.set(beat, (held.get(beat) || 0) + to - at); });
    const seconds = tick => { const [from, beat, at] = beats.findLast(b => b[0] <= tick); return Math.round((at + (tick - from) * beat / division) * 1e4) / 1e4; };
    const [beat] = [...held].reduce((most, one) => one[1] > most[1] ? one : most);
    return {
      title, bpm: Math.round(6e4 / beat) / 1000,
      parts: parts.map(({name, group, notes, controls, words}) => ({
        name, group, notes: notes.map(([on, off, pitch, force]) => [seconds(on), Math.round((seconds(off) - seconds(on)) * 1e4) / 1e4, pitch, force]),
        ...(Object.keys(controls).length && {controls: Object.fromEntries(Object.entries(controls).map(([number, moves]) => [number, moves.map(([tick, value]) => [seconds(tick), value])]))}),
        ...(words.length && {words: words.map(([tick, word]) => [seconds(tick), word])}),
      })),
    };
  };

  // A song may be written in several files. Its `song.js` names the others, and they run right after it, in this order:
  // SetloomVisuals.include('room.js', 'film.js'). Every page that loads `song.js` then has them too, also one opened from disk.
  Loom.include = function (...files) {
    const from = globalThis.document?.currentScript?.src;
    if (!from) throw new Error('`include` belongs in the first lines of a script that a page loads with <script src>. A module imports its files instead.');
    for (const file of files) document.write(`<script src="${new URL(file, from).href}"><\/script>`);
  };

  // Where the music changes. Every fourth bar line is compared with what sounds in the four bars on either side of it.
  // `size` says how much changes there, and the first entry is how the song opens.
  Loom.changes = function (score) {
    const sound = Loom.createSound(score), bar = 240 / score.bpm;
    const heard = (part, from) => { let sum = 0; for (let k = 0; k < 32; k++) sum += sound.measured(part, from + (k + 0.5) * bar / 8); return sum / 32; };
    const blocks = Array.from({length: Math.max(1, Math.floor(score.duration / bar / 4))}, (_, i) => score.parts.map((_, p) => heard(p, i * 4 * bar)));
    return blocks.map((now, i) => {
      const before = blocks[i - 1] || now.map(() => 0), names = keep => score.parts.filter((_, p) => keep(now[p], before[p])).map(p => p.name);
      return {bar: i * 4 + 1, at: +(i * 4 * bar).toFixed(2), enter: names((a, b) => a > 0.08 && b < 0.03), leave: names((a, b) => a < 0.03 && b > 0.08), size: +now.reduce((sum, a, p) => sum + Math.abs(a - before[p]), 0).toFixed(2)};
    });
  };

  // Another cast for every scene, by chance: figure, how it is framed, backdrop, look and colours, each unlike the one before it. The same number
  // always deals the same. Where the music drops the picture cuts, and elsewhere one figure turns into the next.
  function shuffled(score, number) {
    let state = Math.imul(number + 1, 0x9E3779B1);
    const chance = () => { state = state + 0x6D2B79F5 | 0; let x = Math.imul(state ^ state >>> 15, 1 | state); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 2 ** 32; };
    const mixed = all => all.map(x => [chance(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
    // Everything is dealt once before anything comes again. Relatives share one card and take turns on it, so a whale of any kind is as rare as a tree.
    const dealer = (names, of = {}) => {
      const kin = x => of[x]?.kin || x, families = new Map(), waiting = new Map();
      for (const x of names) families.set(kin(x), [...(families.get(kin(x)) || []), x]);
      let deck = [], last;
      return not => {
        const free = k => k !== last && k !== kin(not);
        if (!deck.some(free)) deck.push(...mixed([...families.keys()]));
        [last] = deck.splice(deck.findIndex(free), 1);
        if (!waiting.get(last)?.length) waiting.set(last, mixed(families.get(last)));
        return waiting.get(last).shift();
      };
    };
    const far = Object.keys(Loom.forms).filter(f => Loom.forms[f].far), form = dealer(Object.keys(Loom.forms), Loom.forms), behind = dealer([...Object.keys(Loom.scenes), ...far], Loom.forms), look = dealer(Object.keys(Loom.looks), Loom.looks), named = dealer(Object.keys(Loom.palettes).filter(p => Loom.palettes[p].ring));
    let way = -1;
    const framing = figure => { const {shots = [{}]} = Loom.forms[figure], left = shots.map((_, i) => i).filter(i => i !== way || shots.length < 2); way = left[Math.floor(chance() * left.length)]; return shots[way]; };
    const scene = (at, over) => { const figure = form(); return {at, form: figure, behind: behind(figure), shot: framing(figure), look: look(), palette: chance() < 0.35 ? `mix-${Math.floor(chance() * 1e4)}` : named(), ...over}; };
    const all = Loom.changes(score).slice(1), chosen = [], count = Math.max(2, Math.min(12, Math.round(score.duration / 28)));
    for (const change of [...all].sort((a, b) => b.size - a.size)) if (chosen.length < count - 1 && change.at > 10 && change.at < score.duration - 10 && chosen.every(c => Math.abs(c.at - change.at) > 12)) chosen.push(change);
    chosen.sort((a, b) => a.at - b.at);
    // No scene stays longer than about forty seconds, so a long one is parted where most changes in it.
    for (let i = 0; i <= chosen.length; i++) {
      const from = i ? chosen[i - 1].at : 0, to = chosen[i]?.at ?? score.duration, [most] = to - from > 44 ? all.filter(c => c.at > from + 12 && c.at < to - 12).sort((a, b) => b.size - a.size) : [];
      if (most) { chosen.splice(i, 0, most); i--; }
    }
    // A drop is where the bar after the line is much fuller than the bar before it.
    const sound = Loom.createSound(score), bar = 240 / score.bpm, sum = from => { let all = 0; for (let k = 0; k < 16; k++) for (let p = 0; p < score.parts.length; p++) all += sound.measured(p, from + (k + 0.5) * bar / 16); return all; };
    return [scene(0), ...chosen.map(({at}) => scene(at, sum(at) > 1.25 * sum(at - bar) && {over: 0}))];
  }

  // A recipe to begin with, for `addSong`. It guesses who leads from the names of the parts and from what they play, and
  // puts a new scene where the music changes most. Taste is not in it, so go through it once you have seen the picture.
  // With a number as `shuffle` it changes figure, look and colours with every scene, by chance.
  Loom.draftRecipe = function (score, {shuffle} = {}) {
    const sound = Loom.createSound(score), parts = score.parts.map(({id, name, group, role}, i) => {
      const notes = sound.notes[i], pitches = notes.map(n => n[2]).sort((a, b) => a - b), held = notes.reduce((sum, n) => sum + Math.min(2, n[1]), 0);   // A note longer than two seconds is a pad and sings no more for it.
      const alone = notes.filter((n, k) => !k || n[0] >= notes[k - 1][0] + notes[k - 1][1] * 0.7).length;
      return {id, words: `${name} ${group} ${role}`, count: notes.length, kinds: new Set(pitches).size, middle: pitches[pitches.length >> 1] ?? 60, held, line: alone / Math.max(1, notes.length)};
    }).filter(p => p.count);
    const named = words => parts.filter(p => words.test(p.words)), first = (...lists) => lists.find(list => list.length) || [], ids = (list, most) => list.slice(0, most).map(p => p.id);
    const beat = parts.filter(p => /\bkick|bass ?drum|\bbd\b|\b808\b/i.test(p.words) || p.kinds <= 2 && p.middle <= 36).sort((a, b) => b.count - a.count);
    const tune = parts.filter(p => !/sweep|riser|noise|wind|revers|backward|\bfx\b|impact/i.test(p.words) && p.kinds > 3 && p.middle >= 52 && p.line > 0.8).map(p => ({...p, sung: p.held * Math.sqrt(p.held / p.count)})).sort((a, b) => b.sung - a.sung);   // Long notes sing, quick ones only run.
    const air = named(/\bpads?\b|\bair\b|choir|strings|atmos|ambien|drone|wash/i);
    // As many scenes as the song has minutes, none shorter than twenty seconds.
    const cuts = [], count = Math.max(1, Math.min(5, Math.round(score.duration / 60)));
    for (const {at} of Loom.changes(score).slice(1).sort((a, b) => b.size - a.size)) if (cuts.length < count && at > 20 && at < score.duration - 20 && cuts.every(c => Math.abs(c - at) > 20)) cuts.push(at);
    const middle = [['piano', 'stars'], ['whale', 'sea'], ['jellyfish', 'stars'], ['city', 'mountains']];
    // The tree grows with the whole song, so it opens the piece and comes back at the end as another tree.
    const scenes = cuts.sort((a, b) => a - b).map((at, i) => { const home = i && i === cuts.length - 1, [form, behind] = home ? ['tree', 'sea'] : middle[i % middle.length]; return {at, form, behind, shot: Loom.forms[form].shots?.[home ? 0 : (i + 1) % 3]}; });
    return {
      look: 'silk', palette: 'tropic',
      groups: {
        low: {parts: ids(first(beat, named(/bass|sub/i), [...parts].filter(p => p.kinds > 1).sort((a, b) => a.middle - b.middle).slice(0, 1)), 3)},
        voice: {parts: ids(first(named(/lead|voice|vocal|\bvox\b|sing|melod|solo/i).filter(p => p.kinds > 1), tune), 3)},
        ...(air.length && {air: {parts: ids(air, 4), window: 0.4}}),
      },
      forms: shuffle === undefined ? [{at: 0, form: 'tree', behind: 'mountains', shot: Loom.forms.tree.shots[2]}, ...scenes] : shuffled(score, shuffle),
      chapters: [{at: 0}, ...cuts.map(at => ({at, over: 8}))],
    };
  };
})();

return Loom;
})();
