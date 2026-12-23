/* SPDX-License-Identifier: AGPL-3.0-only
 *
 * Turns the score of a song into a cloth.
 *
 * Time runs down the cloth, one sixteenth to a pick. The high notes sit in the middle and the low ones
 * towards the edges, and both halves mirror each other, as they do on a rug. The drums make the borders,
 * and every kick is a cord laid across the full width.
 *
 * ALTUM is built on a bell that calls with three notes, D, A and B flat. Each of them starts a line that
 * runs outwards from the middle, so a call leaves three parallel lines, which is also our mark.
 */

export const BARS = 176, PICKS = BARS * 16, HALF = 96, ENDS = HALF * 2;
export const PARTS = [
  ['Keel', 'drum'], ['Muffled Kick', 'drum'], ['Rim', 'drum'], ['Clap', 'drum'], ['Snare', 'drum'], ['Closed Hat', 'drum'],
  ['Loose Hat', 'drum'], ['Sand', 'drum'], ['Floor Tom', 'drum'], ['Hand Drum', 'drum'], ['Wash', 'drum'], ['Sub', 'bass'],
  ['Engine', 'bass'], ['Pressure', 'bass'], ['Bow Synth', 'harmony'], ['Latch', 'harmony'], ['Night Chord', 'harmony'],
  ['Surface', 'harmony'], ['Copper Line', 'answer'], ['Lantern', 'answer'], ['Enamel', 'lead'], ['Low Answer', 'lead'],
  ['Ping', 'bell'], ['Droplets', 'air'], ['Inhale', 'noise'], ['Foam', 'noise'], ['Surface Current', 'current'], ['Horn', 'acoustic'],
  ['Cello', 'acoustic'], ['Vibraphone', 'bell'], ['Marimba', 'acoustic'], ['Viola Section', 'acoustic'],
].map(([name, group], index) => ({name, group, index}));

// The yarns. The first three after the bone are the threads of the Setloom mark.
export const YARN = ['#000000', '#efe8f7', '#5fe3ff', '#a58bff', '#ff4fa3', '#3f5bff', '#8076d8', '#7fc4e8', '#f0b45c', '#ffffff'];
const COLOUR = {drum: 1, lead: 1, bell: 9, answer: 4, bass: 5, harmony: 6, current: 7, acoustic: 8, air: 9};
// The ground follows the root of the harmony, so the cloth changes shade when the chord does.
const GROUND = {7: '#10183a', 3: '#241238', 5: '#0b2436', 0: '#0f1d4c', 2: '#1b1546', 10: '#261331', 9: '#0c2b33', 8: '#28122c'};
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const DEGREE = {7: 0, 8: .5, 9: 1, 10: 2, 11: 2.5, 0: 3, 1: 3.5, 2: 4, 3: 5, 4: 5.5, 5: 6, 6: 6.5};   // The scale of G minor.

export const linear = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
export const noteName = pitch => NAMES[pitch % 12] + (Math.floor(pitch / 12) - 1);

export function readNotes(buffer) {
  const n = new DataView(buffer).getUint32(0, true);
  const words = (at, size) => new Uint16Array(buffer.slice(at, at + 2 * size));
  const start = words(4, n), length = words(4 + 2 * n, n), bytes = k => new Uint8Array(buffer, 4 + 4 * n + k * n, n);
  const part = bytes(0), pitch = bytes(1), velocity = bytes(2);
  return Array.from({length: n}, (_, i) => ({part: part[i], at: start[i] / 8, length: length[i] / 8, pitch: pitch[i], velocity: velocity[i] / 127}));
}

// A call runs this far outwards and grows fainter on the way, as a bell does.
export const REACH = 88, callLight = d => .3 + .7 * Math.exp(-d / 46);

/** How far from the middle a pitch is woven. */
const column = pitch => Math.round(2 + (41.5 - (7 * Math.floor((pitch - 19) / 12) + DEGREE[pitch % 12])) * 2);

/** Every time the bell calls: the pick on which each of the three notes comes, or -1 for one that never does. */
export function findCalls(notes) {
  const bell = notes.filter(n => PARTS[n.part].group === 'bell'), answers = notes.filter(n => PARTS[n.part].name === 'Copper Line'), calls = [];
  const at = (t, low, high) => bell.find(n => Math.abs(n.at - t) < .5 && n.pitch >= low && n.pitch <= high);
  for (let bar = 0; bar < BARS; bar++) {
    const t = bar * 16;
    if (!at(t, 74, 77) || !at(t + 3, 69, 72)) continue;
    const own = at(t + 6, 70, 73), other = answers.find(n => n.at > t + 4.5 && n.at < t + 12);
    calls.push([t, t + 3, own ? t + 6 : other ? Math.round(other.at) : -1].map((pick, i) => ({pick, note: pick < 0 ? -1 : notes.indexOf(i === 2 && !own ? other : at(pick, i ? 69 : 74, i ? 73 : 77))})));
  }
  return calls;
}

// Capitals and figures on a grid of five by seven, for the words along the edges. Each number is one row.
const FONT = Object.fromEntries(`A:14,17,17,31,17,17,17 B:30,17,17,30,17,17,30 C:14,17,16,16,16,17,14 D:30,17,17,17,17,17,30 E:31,16,16,30,16,16,31
F:31,16,16,30,16,16,16 G:14,17,16,23,17,17,14 H:17,17,17,31,17,17,17 I:14,4,4,4,4,4,14 J:1,1,1,1,17,17,14 K:17,18,20,24,20,18,17 L:16,16,16,16,16,16,31
M:17,27,21,21,17,17,17 N:17,25,21,19,17,17,17 O:14,17,17,17,17,17,14 P:30,17,17,30,16,16,16 Q:14,17,17,17,21,18,13 R:30,17,17,30,20,18,17 S:15,16,16,14,1,1,30
T:31,4,4,4,4,4,4 U:17,17,17,17,17,17,14 V:17,17,17,17,17,10,4 W:17,17,17,21,21,27,17 X:17,17,10,4,10,17,17 Y:17,17,10,4,4,4,4 Z:31,1,2,4,8,16,31
0:14,17,19,21,25,17,14 1:4,12,4,4,4,4,14 2:14,17,1,6,8,16,31 3:31,2,4,2,1,17,14 4:2,6,10,18,31,2,2 5:31,16,30,1,1,17,14 6:6,8,16,30,17,17,14 7:31,1,2,4,8,8,8
8:14,17,17,14,17,17,14 9:14,17,17,15,1,2,12 ,:0,0,0,0,4,4,8 .:0,0,0,0,0,12,12 -:0,0,0,14,0,0,0 ;:0,12,12,0,12,12,0`.split(/\s+/).map(s => [s[0], s.slice(2).split(',').map(Number)]));

/**
 * @param notes  from readNotes
 * @param words  [{bar, side: 'left' | 'right', text}] woven into the edges, a colon written as a semicolon
 */
export function weave(notes, words = []) {
  const cells = new Uint8Array(ENDS * PICKS * 4);      // Yarn, brightness, place in the float, kind and part.
  const root = new Uint8Array(PICKS), owner = new Int16Array(ENDS * PICKS).fill(-1);
  const put = (end, pick, yarn, light, from, to, kind, note = -1) => {
    if (end < 0 || end >= ENDS || pick < 0 || pick >= PICKS) return;
    const i = pick * ENDS + end;
    cells[i * 4] = yarn; cells[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(light * 255))); cells[i * 4 + 2] = Math.min(15, from) << 4 | Math.min(15, to); cells[i * 4 + 3] = kind | (note < 0 ? 0 : notes[note].part) << 3;
    owner[i] = note;
  };
  const both = (d, pick, yarn, light, from, to, kind, note) => { put(HALF - 1 - d, pick, yarn, light, from, to, kind, note); put(HALF + d, pick, yarn, light, from, to, kind, note); };
  const float = (d, note, index, yarn, first, last) => {
    const from = Math.round(note.at), length = Math.max(1, Math.round(note.length)), to = Math.min(PICKS, from + length);
    for (let p = from; p < to; p++) both(d, p, yarn, first + (last - first) * (p - from) / Math.max(1, length - 1), p - from, to - 1 - p, 1, index);
  };

  // The ground takes its shade from the lowest note that is held.
  const lowest = new Uint8Array(PICKS).fill(255);
  for (const n of notes) {
    if (!['Pressure', 'Cello', 'Bow Synth', 'Sub'].includes(PARTS[n.part].name)) continue;
    for (let p = Math.floor(n.at); p < Math.min(PICKS, n.at + n.length); p++) lowest[p] = Math.min(lowest[p], n.pitch);
  }
  for (let p = 0, last = 7; p < PICKS; p++) root[p] = last = lowest[p] < 255 ? lowest[p] % 12 : last;

  const calls = findCalls(notes), layers = [[], [], []];
  notes.forEach((n, i) => {
    const {group, index} = PARTS[n.part];
    if (index < 2) for (let e = 8; e < ENDS - 8; e++) put(e, Math.round(n.at), 6, .10 + .16 * n.velocity, 0, 0, 3, i);
    layers[group === 'harmony' || group === 'bass' || group === 'acoustic' ? 0 : group === 'drum' ? 2 : 1].push([n, i]);
  });
  const lay = ([n, i]) => {
    const {group, index} = PARTS[n.part], v = n.velocity;
    if (group === 'noise') { float(76 + (PARTS[n.part].name === 'Foam'), n, i, 9, .10 + .2 * v, PARTS[n.part].name === 'Foam' ? .05 : .30 + .3 * v); return; }
    if (group === 'drum') { if (index > 1) float(78 + index - 2, n, i, 1, .30 + .5 * v, .3); else float(87, n, i, 6, .5 + .4 * v, .5); return; }
    const c = column(n.pitch), quiet = group === 'harmony' || group === 'bass' || group === 'acoustic';
    for (const w of [0, 1]) float(c + w, n, i, COLOUR[group], .42 + .58 * v, quiet ? .34 : .6);
  };
  layers[0].forEach(lay);
  for (const call of calls) call.forEach(({pick, note}, which) => {
    if (pick < 0) return;
    for (let d = 0; d < REACH; d++) for (const o of [0, 1]) both(d, pick + d + o, 2 + which, callLight(d), o, 1 - o, 2, note);
  });
  layers[1].forEach(lay);
  layers[2].forEach(lay);

  // The words are woven along the edges and read from top to bottom.
  for (const {bar, side, text} of words) {
    let p = Math.round((bar - 1) * 16);
    for (const letter of text.toUpperCase()) {
      const rows = FONT[letter];
      if (rows) rows.forEach((bits, r) => { for (let x = 0; x < 5; x++) if (bits >> (4 - x) & 1) { const e = (side === 'left' ? 6 : ENDS - 1) - r; put(e, p + x, 8, .55, 0, 0, 4); } });
      p += letter === ' ' ? 4 : 6;
    }
  }

  // What a cell looks like from too far away to see the threads. Stored as square roots to keep the dark shades apart.
  const yarn = YARN.map(linear), shade = Object.fromEntries(Object.entries(GROUND).map(([k, v]) => [k, linear(v)])), root255 = x => Math.round(255 * Math.sqrt(Math.min(1, x)));
  const average = new Uint8Array(ENDS * PICKS * 4), ground = new Uint8Array(PICKS * 4);
  for (let p = 0; p < PICKS; p++) {
    // A shade passes into the next over two beats.
    const g = [0, 0, 0]; for (let k = -4; k <= 4; k++) (shade[root[Math.max(0, Math.min(PICKS - 1, p + k))]] || shade[7]).forEach((x, j) => { g[j] += x / 9; });
    const bare = g.map(root255); for (let k = 0; k < 3; k++) ground[p * 4 + k] = bare[k];
    ground[p * 4 + 3] = 255;
    for (let e = 0; e < ENDS; e++) {
      const i = (p * ENDS + e) * 4, kind = cells[i + 3] & 7, light = cells[i + 1] / 255, dye = yarn[kind === 3 ? 6 : cells[i]];
      for (let k = 0; k < 3; k++) average[i + k] = kind === 0 ? bare[k] : root255(kind === 3 ? (g[k] + dye[k] * light) * .5 : dye[k] * light);
      average[i + 3] = 255;
    }
  }
  return {cells, average, ground, owner, calls, notes};
}

/**
 * Weave the third line into the last call, which the song leaves open.
 * @returns the picks that changed, or null when there was nothing left to do
 */
export function answerLast(cloth, from, to) {
  const last = cloth.calls.at(-1), start = last[1].pick + 3, dye = linear(YARN[4]), part = cloth.notes[last[1].note].part; let touched = null;
  for (let d = Math.max(0, from); d < Math.min(REACH, to); d++) for (const o of [0, 1]) for (const end of [HALF - 1 - d, HALF + d]) {
    const pick = start + d + o, i = (pick * ENDS + end) * 4; if (pick >= PICKS) continue;
    cloth.cells.set([4, Math.round(callLight(d) * 255), o << 4 | 1 - o, 2 | part << 3], i);
    dye.forEach((x, k) => { cloth.average[i + k] = Math.round(255 * Math.sqrt(x * callLight(d))); });
    touched = [Math.min(touched?.[0] ?? pick, pick), Math.max(touched?.[1] ?? 0, pick + 1)];
  }
  return touched;
}
