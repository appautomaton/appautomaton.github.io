/* SPDX-License-Identifier: AGPL-3.0-only
 *
 * The page is one song. Scrolling moves along it, playing moves along it by itself, and the cloth, the pads
 * and the picture all show the same moment. Nothing makes a sound until somebody asks for it.
 */
import {ENDS, PARTS, PICKS, YARN, answerLast, noteName, readNotes, weave} from './weave.js';
import {FRINGE, HEM, Loom} from './loom.js';
import {BASE, Band, PITCH, drawMark, piece} from './mark.js';
import {drawRow} from './figures.js';
import {Song} from './song.js';

const $ = (query, from = document) => from.querySelector(query), $$ = (query, from = document) => [...from.querySelectorAll(query)];
const clamp = (x, low, high) => Math.max(low, Math.min(high, x)), mix = (a, b, t) => a + (b - a) * t, soft = t => t * t * t * (t * (t * 6 - 15) + 10);
const clockTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const SOUND = 'https://altum.setloom.pages.dev/audio/', SECONDS = 340.645, PICK = 60 / 124 / 4;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, small = matchMedia('(max-width: 860px)');
const RETURNS = [['Ripple', 'fx_ripple', 'stereo echo on the high notes and the mallets'], ['Channel', 'fx_channel', 'echo that alternates between left and right'], ['Drum plate', 'fx_plate', 'short, bright reverb on the backbeat'], ['Stone room', 'fx_hull', 'low room reverb on the drums and the bass'], ['Deep hall', 'fx_vault', 'long, dark reverb on the melody'], ['Blue hour', 'fx_blue', 'church reverb on the strings']];
const ROLES = ['the kick', 'a soft thump in the quiet section', 'a wooden click', 'two claps, a few milliseconds apart', 'a short roll before the next phrase', 'a short tick, slightly late', 'an open hi-hat between the beats', 'a quiet shaker in sixteenth notes', 'low hits across the bar line', 'two tuned notes between the beats', 'a short cymbal', 'the lowest bass notes', 'a bass line that jumps an octave', 'long low notes in the break', 'a synth that sounds like slow bowed strings', 'a short pattern that keeps repeating', 'chords whose notes start one after another', 'a high, breathy synth', 'the synth horn that answers the bell', 'the melody in the quiet section', 'short, bright notes', 'a short reply, lower down', 'the bell', 'high splashes at irregular times', 'noise that rises into the downbeat', 'noise that falls after the downbeat', 'fast pairs of notes above the horn', 'a French horn on long notes', 'long, low notes', 'plays along with the bell', 'follows the bell, an octave lower', 'holds one D while the bass changes'];
const LETTERS = [
  {bar: 3, side: 'left', text: 'ALTUM - G MINOR - 124 BPM - 176 BARS'}, ...[33, 49, 65, 81, 97, 113, 129, 145, 161].map(bar => ({bar, side: 'left', text: `BAR ${bar}`})),
  {bar: 57, side: 'right', text: '1;48 THE HORN ANSWERS'}, {bar: 89, side: 'right', text: '2;50 THE DRUMS STEP BACK'}, {bar: 121, side: 'right', text: '3;52 THE BASS MOVES UNDER THE SAME NOTE'},
  {bar: 171, side: 'left', text: 'MADE BY EAR'}, {bar: 171, side: 'right', text: 'SETLOOM 2026'},
];

const canvas = $('#loom'), song = new Song(`${SOUND}mix.mp3`, SECONDS);
const KEYS = ['middle', 'width', 'light', 'folds', 'gathered', 'quiet'];
const view = {width: 0, height: 0, scroll: scrollY, speed: 0, slots: [], rows: [], end: 0, ratio: 1, best: 1, slower: 1, late: 1, beat: 34};
const look = {clock: 0, fell: -HEM, seen: -HEM, drawn: 0, intro: null, lamp: [-.45, -.5, .8], touch: [0, 0, 0, 0], sway: 0, dim: 0, alone: null, pluck: [null, null, null], lit: [0, 0, 0]};
let loom, cloth, mark, line, ready = false, asked = 0, before = 0, drew = 0, moved = false, rest = 0;
let lead = song, next = null, lined = false;     // The recording we hear, the one that is about to take over from it, and whether they are in step.

// ------------------------------------------------------------------------------------------ where the cloth hangs

function layout() {
  view.width = document.documentElement.clientWidth; view.height = canvas.clientHeight || innerHeight; view.scroll = scrollY;
  const top = scrollY, box = el => { const r = el.getBoundingClientRect(); return {top: r.top + top, bottom: r.bottom + top, left: r.left, width: r.width, middle: r.left + r.width / 2}; };
  const hung = $$('.hang').filter(el => el.offsetParent).map(el => ({...box(el), el, from: (el.dataset.from - 1) * 16, to: (el.dataset.to - 1) * 16, light: +(el.dataset.light || 1), folds: +(el.dataset.folds || 1), gathered: +(el.dataset.gather || 0), quiet: +(el.dataset.quiet || 0)}));
  const gutter = parseFloat(getComputedStyle($('.scene')).paddingLeft);
  // On a small screen the cloth runs down the edge as a ribbon wherever there are words.
  const beside = !small.matches ? [] : $$('.scene:not(.ada, .end) .words, .asks, .list, .rail').map(el => ({...box(el), middle: view.width - gutter * .62, width: 15, light: 1, folds: 1.2, gathered: 1, quiet: 0}));
  view.slots = [...hung, ...beside].sort((a, b) => a.top - b.top); view.gutter = gutter; followed = null;

  // The song is pinned to the page at the top and the foot of every place where the cloth hangs open.
  const pins = []; for (const s of hung) { if (!pins.length || s.top > pins.at(-1)[0] + 1) pins.push([s.top, s.from]); pins.push([s.bottom, s.to]); }
  const slope = pins.slice(1).map((p, i) => (p[1] - pins[i][1]) / (p[0] - pins[i][0])), lean = pins.map((_, i) => !i ? slope[0] : i === pins.length - 1 ? slope.at(-1) : slope[i - 1] * slope[i] <= 0 ? 0 : 2 / (1 / slope[i - 1] + 1 / slope[i]));
  view.pins = pins; view.lean = lean;
  const last = hung.at(-1); view.end = last.bottom + FRINGE / slope.at(-1); view.top = hung[0].top;

  hangMark(box, hung[0], slope[0]); hangLine(box, last, slope.at(-1)); hangRows(box); placeGlass(hung, box); picture.box = box($('.stage'));
  view.best = Math.min(devicePixelRatio || 1, view.width * view.height > 2.2e6 ? 1.5 : 2); sharpen(view.slower);
}

/** How many pixels the cloth gets: 1 is all of them. */
function sharpen(share) { view.ratio = view.best * share; loom?.resize(view.width, view.height, view.ratio); }

/** The pick that lies at a height on the page, and the other way round. */
function pickAt(y) {
  const {pins, lean} = view; let i = 0; if (y <= pins[0][0]) return pins[0][1] + (y - pins[0][0]) * lean[0];
  while (i < pins.length - 2 && y > pins[i + 1][0]) i++;
  const [y0, p0] = pins[i], [y1, p1] = pins[i + 1], h = y1 - y0, t = (y - y0) / h; if (t > 1) return p1 + (y - y1) * lean[i + 1];
  const u = 1 - t; return p0 * (1 + 2 * t) * u * u + h * lean[i] * t * u * u + p1 * t * t * (3 - 2 * t) + h * lean[i + 1] * t * t * (t - 1);
}
function heightOf(pick) { let a = view.top - 400, b = view.end + 400; for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (pickAt(m) < pick) a = m; else b = m; } return (a + b) / 2; }

const row = {};
function hangs(y) {
  const page = y + view.scroll, {slots} = view; let i = 0; while (i < slots.length - 1 && slots[i + 1].top <= page) i++;
  const a = slots[i], b = slots[i + 1], t = page <= a.bottom || !b ? 0 : soft(clamp((page - a.bottom) / Math.max(1, b.top - a.bottom), 0, 1));
  for (const k of KEYS) row[k] = t ? mix(a[k], b[k], t) : a[k];
  row.pick = pickAt(page); row.page = page; return row;
}

// ------------------------------------------------------------------------------------------ the threads

function hangMark(box, first, perPixel) {
  const m = box($('.mark')), probe = 2065, k = m.width / probe, y = m.top - (-34) * k, leg = 2022 * k + m.left, aim = (first.top + HEM / perPixel - y) / k - BASE, across = (leg - first.middle) / k;
  const tail = b => { if (Math.abs(across) < 4) return b.go(aim); const r = Math.min(130, across / 2), foot = 60 / k + HEM / perPixel / k; return b.go(aim - foot - 2 * r).right(r).go(across - 2 * r).left(r).go(foot); };
  const key = [k, m.left, aim, across, perPixel].map(x => x.toFixed(3)).join(' '); if (mark?.key === key && mark.loom === loom) { mark.y = y; return; }
  mark = {...drawMark({lead: m.left / k + 60, tail, shade: HEM / perPixel / k}), key, loom, k, x: m.left, y, lead: m.left / k + 60, pluck: look.pluck, above: 80, below: 500};
  loom?.string('mark', mark.pieces);
}

/** Where a pointer can touch the threads of a drawing. Only a mouse ever asks. */
const nearby = s => s.near ||= (s.pieces || []).filter(p => !p.cover).flatMap(p => p.points.map(q => [q[0], q[1], p.thread, q[4]]));
/** The threads of a row are made when somebody comes near it. */
function spin(r) { r.near = null; r.pieces = drawRow(r.end, r.places); r.long = Math.max(...r.pieces.map(p => p.end)); loom?.string(r.set, r.pieces); }

/** The threads that cross the page from its left edge into the cloth: the rod the songs hang from, and a figure for every tool. */
function hangRows(box) {
  const k = clamp(view.width / 3500, .26, .5), rail = box($('.rail')), rows = [{y: rail.top + 10, k: .23, places: []}];
  for (const el of $$('.figure')) { const b = box(el), y = (b.top + b.bottom) / 2, row = Math.abs(rows.at(-1).y - y) < 2 ? rows.at(-1) : rows[rows.push({y, k, places: []}) - 1]; row.places.push({name: el.dataset.figure, from: b.left / k, to: (b.left + b.width) / k}); }
  view.rows = rows.map((r, i) => {
    const h = hangs(r.y - view.scroll), end = (h.middle - h.width / 2 + Math.min(14, h.width / 2)) / r.k, key = JSON.stringify([end, r.k, r.places]), old = view.rows[i];
    if (old?.key === key && old.loom === loom) return Object.assign(old, {y: r.y}); return {...r, set: `row${i}`, end, key, loom, x: 0, pieces: null, t: old?.t ?? 0, pluck: [null, null, null], above: 200, below: 200};
  });
}

/** The third thread of the last call leaves the cloth, goes round and runs back to the edge it came in from. */
function hangLine(box, last, perPixel) {
  const el = $('.string'); if (!el.offsetParent) return; const s = box(el), k = small.matches ? .36 : clamp(view.width / 2600, .46, .7);
  const x = last.middle / k, y = -4 / perPixel / k, aim = (s.top + (small.matches ? 46 : 50) - last.bottom) / k, r = Math.min(small.matches ? 90 : 100, (view.width - view.gutter - last.middle) / k / 3), right = (view.width - view.gutter * .8) / k;
  const a = (view.end - last.bottom + 16) / k, b = right - (x - PITCH) - 2 * r, c = aim - y - a - 3 * r;
  const key = [k, x, y, aim, r, right, a].map(v => v.toFixed(3)).join(' '), place = {y: last.bottom + aim * k, foot: s.bottom, top: last.bottom}; if (line?.key === key && line.loom === loom) { Object.assign(line, place); return; }
  const path = new Band(x - PITCH, y, 90).go(a).left(r).go(b).right(r).go(c).right(r).go(right - r + 80 / k), begin = a + b + c + r * Math.PI * 1.5;
  const short = (at, n) => new Band(x + at, y, 90).go(n).points(0), long = path.points(0, 4);
  line = {...line, ...place, key, loom, k, begin, right: right - r};
  loom?.string('line', [piece(short(0, a * .52), 1), piece(short(PITCH, a * .66), 0), piece(long, 2)]);
}

function placeGlass(hung, box) {
  const glass = $('.glass'), at = (glass.dataset.bar - 1) * 16, slot = hung.find(h => h.el.contains(glass)); if (!slot) return;
  glass.style.top = `${heightOf(at) - slot.top}px`; const size = glass.offsetWidth, scale = size / 40, out = small.matches ? 11.5 : 12.5;
  const notes = $('.notes', glass), line = 3 * scale; notes.style.setProperty('--line', `${line}px`); notes.style.top = `${size / 2 + (896 + out - at) * scale - line / 2}px`; notes.style.setProperty('--reach', `${notes.offsetLeft - size / 2 - out * scale - 4}px`);
  const b = box(glass); view.glass = {pick: at, size, x: b.left, y: b.top};
}

// ------------------------------------------------------------------------------------------ one picture after another

const wake = () => { if (ready) asked ||= requestAnimationFrame(frame); };
const present = () => (ending ? 2752 * PICK + ending.audio.currentTime : lead.time) / PICK;
const going = () => lead.wanted || !!ending;
/** The moment everything shows: the one we hear, or the one in the middle of the window while it is quiet. */
const moment = () => going() ? present() : clamp(pickAt(view.scroll + view.height * .5), 0, PICKS - 1);

function frame(ms) {
  asked = 0; const dt = Math.min(.05, (ms - before) / 1000 || .016), scrolled = scrollY - view.scroll;
  // Music needs thirty pictures a second. A moving hand gets more, and so does a page that moves for another reason.
  if (going() && (!scrolled || view.along) && !hand.fresh && !look.intro && ms - drew < 30) return wake();
  if (view.slower < 1) { clearTimeout(rest); sharpen(view.slower); }
  before = ms; view.scroll = scrollY; hand.fresh = false; const more = step(dt, scrolled); draw(); if (view.width > 0 && more) wake();
  // A graphics card that can't keep up gets fewer pixels to paint while things move, and all of them once they stand still.
  // Some screens never show more than thirty pictures a second. So we compare with the best this one has done.
  const took = ms - drew, slow = going() && (!scrolled || view.along); if (moved && took < 250) { view.beat = clamp(took, 17, view.beat); view.late = mix(view.late, Math.min(3, took / (slow ? 34 : view.beat)), .05); }
  if (view.late > 1.4 && view.ratio * .8 > .75) { view.slower *= .8; view.late = 1; }
  if (!more && view.slower < 1) rest = setTimeout(() => { if (!asked) { sharpen(1); draw(); } }, 160);
  drew = ms; moved = more;
}

function step(dt, scrolled) {
  look.clock += dt; let more = going(); const pick = present();
  if (look.intro) {
    const t = look.intro.t += dt; look.drawn = mix(mark.lead * .4, mark.end + 60, soft(clamp(t / 2.1, 0, 1)) * .5 + clamp(t / 2.1, 0, 1) * .5);
    if (t > 1.75) look.seen = Math.max(look.seen, pickAt(view.scroll + view.height * .93)); if (t > 2.2) { look.intro = null; look.drawn = 1e9; document.documentElement.classList.add('drawn'); } more = true;
  } else look.seen = Math.max(look.seen, pickAt(view.scroll + view.height * .93));

  // While the song plays, the cloth is woven up to the note we hear. While it is quiet, up to where somebody has read.
  if (still) look.fell = 1e9; else {
    const goal = lead.wanted ? pick : look.seen, gap = goal - look.fell;
    if (lead.wanted && Math.abs(gap) < 1.5) look.fell = goal; else if (Math.abs(gap) > .02) { look.fell += gap * (1 - Math.exp(-dt * (gap > 0 ? 5.5 : 8))); if (gap > 0) look.fell = Math.min(goal, look.fell + 30 * dt); more = true; }
  }
  const beat = lead.playing ? Math.exp(-(pick - lastOf(kicks, pick)) * PICK * 6) : 0;
  view.speed = mix(view.speed, scrolled / dt, .2); const wind = still ? 0 : clamp(Math.abs(view.speed) / 3200, 0, .55) + beat * .16; look.sway = wind > look.sway ? mix(look.sway, wind, .35) : look.sway * Math.exp(-dt * 2.6);
  if (look.sway > .004) more = true; else look.sway = 0; if (Math.abs(view.speed) > 2) more = true;

  // The bell rings in the threads of the name as well.
  for (let i = 0; i < 3; i++) {
    const t = lastOf(rung[i], pick), since = (pick - t) * PICK; look.lit[i] = going() && !ending ? Math.exp(-since * 1.5) : look.lit[i] * Math.exp(-dt * 3); if (look.lit[i] < .005) look.lit[i] = 0; else more = true;
    if (lead.playing && since < .06 && rang[i] !== t && !still) { rang[i] = t; look.pluck[i] = {along: mark.end * (.25 + .25 * i), by: 7, since: look.clock, wide: 1.6}; }
    if (look.pluck[i]) { if (look.clock - look.pluck[i].since > 2.4) look.pluck[i] = null; else more = true; }
  }
  // A row of threads runs across the page once somebody comes near it.
  for (const r of view.rows) {
    if (r.t < 1 && (r.t || view.scroll + view.height * .86 > r.y)) { r.t = still ? 1 : Math.min(1, r.t + dt / 1.9); more = true; }
    if (r.t && !r.pieces) spin(r);
    r.pluck.forEach((p, i) => { if (p) { if (look.clock - p.since > 2.4) r.pluck[i] = null; else more = true; } });
  }
  if (line?.pluck) { if (look.clock - line.pluck.since > 2.6) line.pluck = null; else more = true; } if (line?.hold) more = true;
  look.dim = mix(look.dim, look.alone ? 1 : 0, 1 - Math.exp(-dt * 7)); if (look.alone ? look.dim < .995 : look.dim > .005) more = true; else look.dim = look.alone ? 1 : 0;
  if (stepHand(dt)) more = true; if (ending) stepEnding(); follow(); show(); return more;
}

function draw() {
  if (!loom) return; const {scroll, height} = view, over = [], threads = [];
  if (mark.y - scroll + 480 * mark.k + 900 > 0 && mark.y - 80 * mark.k - scroll < height && view.top - scroll > -160) threads.push({set: 'mark', x: mark.x, y: mark.y - scroll, scale: mark.k, drawn: look.drawn, ends: mark.end, lit: look.lit, pluck: look.pluck});
  for (const r of view.rows) if (r.t && r.y + 90 > scroll && r.y - 90 < scroll + height) threads.push({set: r.set, x: 0, y: r.y - scroll, scale: r.k, drawn: r.t < 1 ? r.long * (r.t + soft(r.t)) / 2 : 1e9, ends: 'own', lit: look.lit, pluck: r.pluck});
  if (line && line.foot - scroll > -60 && line.top - 60 - scroll < height && look.fell > PICKS) threads.push({set: 'line', x: 0, y: line.top - scroll, scale: line.k, lit: [0, 0, line.glow || 0], pluck: [null, null, line.pluck], hold: [null, null, line.hold]});
  const g = view.glass, top = g ? g.y - scroll : 0; if (g?.size && top > -g.size && top < height && look.fell > g.pick - 30) over.push({x: g.x, y: top, width: g.size, height: g.size, end: ENDS / 2, pick: g.pick, ends: 40, picks: 40});
  if (hand.size > 1 && hand.on) over.push({x: hand.x - hand.size, y: hand.y - hand.size, width: hand.size * 2, height: hand.size * 2, end: hand.end, pick: hand.pick, ends: 30, picks: 30});
  loom.draw({reach: [Math.max(0, view.top - scroll), Math.min(height, view.end - scroll)], hangs, over, threads, now: look.clock, lamp: look.lamp, fell: look.fell, play: going() ? present() : -1, sway: look.sway, touch: look.touch, alone: look.alone, dim: look.dim});
}

// ------------------------------------------------------------------------------------------ the hand on the cloth

const hand = {x: 0, y: 0, vx: 0, on: false, size: 0, end: 0, pick: 0, fresh: false, tag: $('.tag')};

function stepHand(dt) {
  const goal = hand.on ? 88 : 0; hand.size += (goal - hand.size) * (1 - Math.exp(-dt * 13)); const t = look.touch;
  t[0] = hand.x; t[1] = hand.y; t[2] = mix(t[2], still ? 0 : clamp(hand.vx * .02, -15, 15), 1 - Math.exp(-dt * 9)); t[3] = mix(t[3], hand.on ? 1 : 0, 1 - Math.exp(-dt * 9)); hand.vx *= Math.exp(-dt * 8);
  const lamp = [-.45 + .5 * (hand.x / view.width - .35), -.5 + .3 * (hand.y / view.height - .5)]; let far = 0; if (hand.moved && !still) for (const i of [0, 1]) { const d = lamp[i] - look.lamp[i]; look.lamp[i] += d * (1 - Math.exp(-dt * 5)); far = Math.max(far, Math.abs(d)); }
  if (hand.on && hand.over !== view.scroll) { hand.over = view.scroll; if (!open_(document.elementFromPoint(hand.x, hand.y))) { hand.on = false; hand.tag.hidden = true; } }
  if (hand.on) readHand(); return Math.abs(goal - hand.size) > .4 || Math.abs(t[2]) > .05 || far > .004;
}

/** What lies under the hand: the stitch, the note it stands for and the part that plays it. */
function readHand() {
  const h = hangs(hand.y); hand.pick = h.pick; hand.end = (hand.x - h.middle + h.width / 2) / h.width * ENDS; let found = -1, best = 9;
  for (let dp = -3; dp <= 3; dp++) for (let de = -3; de <= 3; de++) { const p = Math.floor(hand.pick) + dp, e = Math.floor(hand.end) + de, d = Math.hypot(dp, de); if (p < 0 || p >= PICKS || e < 0 || e >= ENDS || d >= best) continue; const o = cloth.owner[p * ENDS + e]; if (o >= 0) { found = o; best = d; } }
  const {tag} = hand, n = cloth.notes[found], bar = `${clockTime(clamp(hand.pick, 0, PICKS) * PICK)}, bar ${clamp(Math.floor(hand.pick / 16) + 1, 1, 176)}`;
  tag.hidden = hand.size < 40; $('b', tag).textContent = n ? PARTS[n.part].name : 'A rest'; $('span', tag).textContent = n ? ROLES[n.part] : ''; $('small', tag).textContent = n && PARTS[n.part].group !== 'drum' && PARTS[n.part].group !== 'noise' ? `${noteName(n.pitch)} at ${bar}` : bar;
  const w = tag.offsetWidth, right = hand.x + 104 + w < view.width - 8; tag.style.transform = `translate(${Math.round(right ? hand.x + 100 : hand.x - 100 - w)}px, ${Math.round(hand.y - 36)}px)`;
}

const open_ = el => !!el?.matches?.('.hang') && !el.matches('.hang-edge, .hang-ada');

function touchCloth() {
  addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return; const t = performance.now(); hand.vx = mix(hand.vx, (e.clientX - hand.x) / Math.max(4, t - (hand.t || 0)) * 1000, .5); hand.t = t; hand.x = e.clientX; hand.y = e.clientY; hand.moved = hand.fresh = true;
    hand.on = open_(e.target); hand.over = scrollY; if (!hand.on) hand.tag.hidden = true; brush(e); wake();
  }, {passive: true});
  document.documentElement.addEventListener('pointerleave', () => { hand.on = false; hand.tag.hidden = true; wake(); });
  for (const el of $$('.hang')) if (open_(el)) el.addEventListener('click', e => { const h = hangs(e.clientY); start(clamp(h.pick, 0, PICKS - 8) * PICK); });
}

/** Passing over the threads plucks them, in the name and everywhere else. */
function brush(e) {
  if (still) return; const at = e.clientY + view.scroll;
  for (const s of [mark, ...view.rows]) {
    const x = (e.clientX - s.x) / s.k, y = (at - s.y) / s.k, near = [null, null, null]; if (y < -s.above || y > s.below) { s.on = null; continue; }
    for (const q of nearby(s)) { const dx = q[0] - x, dy = q[1] - y; if (Math.abs(dx) < 30 && Math.abs(dy) < 30) { const d = Math.hypot(dx, dy); if (d < 17 && d < (near[q[2]]?.d ?? 99)) near[q[2]] = {d, along: q[3]}; } }
    near.forEach((n, i) => { if (n && !s.on?.[i]) s.pluck[i] = {along: n.along, by: clamp(Math.hypot(hand.vx, 300) * .011, 4, 13), since: look.clock, wide: 1}; }); s.on = near.map(Boolean);
  }
}

// ------------------------------------------------------------------------------------------ playing

const player = $('.player'), range = $('input', player), back = $('.back', player), time = $('.time', player); let following = false, followed = null, dragging = false, lineSeen = false, alone = -1, ending = null;
let kicks = [], rung = [[], [], []]; const rang = [-1, -1, -1];
/** How many numbers of a rising list come before a moment, and the last of them. */
const passed = (list, pick) => { let a = 0, b = list.length; while (a < b) { const m = (a + b) >> 1; if (list[m] <= pick) a = m + 1; else b = m; } return a; };
const lastOf = (list, pick) => list[passed(list, pick) - 1] ?? -1e4;

function start(at) {
  stopEnding(); following = !still; followed = null; if (at === undefined && lead.time > SECONDS - 1) at = 0;
  if (next) { at ??= lead.time; handOver(); } lead.play(at); player.hidden = false; wake();
}
function stop() { const at = lead.time, swapped = !!next; if (next) handOver(); lead.pause(); if (swapped) lead.seek(at); calm(); wake(); }

/** Let another recording take over, at `at` or wherever the music has got to. The one we hear goes on until the new one is ready. */
function take(which, at) {
  if (next && next !== which) next === song ? next.pause() : next.close();
  lined = at !== undefined; next = which === lead ? null : which;
  if (!next) { if (at !== undefined) lead.play(at); }
  else if (lead.playing) { next.audio.muted = true; next.play(at ?? lead.time); }
  else { const from = at ?? lead.time, go = lead.wanted || at !== undefined; handOver(); if (go) lead.play(from); else lead.seek(from); }
  wake();
}
function handOver() { const old = lead; lead = next; next = null; lead.audio.muted = false; old === song ? old.pause() : old.close(); }

/** Everything a recording has to say comes here, whether it is the whole song or one part of it. */
function heard(which) {
  if (which === lead && next && !which.wanted && !which.failed) { stop(); return; }     // Somebody has pulled the headphones out.
  if (which === next && which.failed) {
    if (which === song) handOver();                                                      // Then the player says so.
    else { next = null; choose(-1); calm(); $('.screen span').textContent = 'that part didn’t load, so you hear everything'; if (lead !== song) take(song); }
  }
  else if (which === next && which.playing) {
    if (!lined && Math.abs(which.time - lead.time) > .03) { lined = true; which.jump(lead.time + .03); return; }
    handOver();
  }
  if (which !== lead) return; if (!next && (which.playing || which.failed)) calm();
  player.classList.toggle('on', which.wanted); player.classList.toggle('failed', which.failed); player.classList.toggle('away', lineSeen && !which.wanted); $('.toggle', player).setAttribute('aria-label', which.wanted ? 'Pause' : 'Play'); wake();
}
song.addEventListener('change', () => heard(song));

/** Keep the note we hear in sight, until somebody moves the page. */
function follow() {
  view.along = false; if (!lead.playing || !following) return; if (followed !== null && Math.abs(scrollY - followed) > .6) { following = false; return; }
  const goal = clamp(heightOf(present()) - view.height * .56, 0, document.documentElement.scrollHeight - view.height), gap = goal - view.scroll;
  view.along = Math.abs(gap) < 60; if (Math.abs(gap) > .4) { scrollTo({top: Math.abs(gap) < 3 ? goal : view.scroll + gap * .09, behavior: 'instant'}); followed = scrollY; }
}

function show() {
  if (!lead.waiting) show.since = undefined; const now = lead.time, whole = Math.floor(now), late = lead.waiting && look.clock - (show.since ??= look.clock) > .5;     // The recording is still on its way.
  const says = lead.failed ? 'can’t load' : late ? 'loading' : `${clockTime(now)} of 5:41`; back.hidden = !lead.playing || following || still;
  if (!dragging && (show.at !== whole || show.says !== says)) { show.at = whole; show.says = says; time.textContent = says; range.value = whole; range.setAttribute('aria-valuetext', `${clockTime(now)} of 5:41`); player.style.setProperty('--at', now / SECONDS); }
  lightPads(); drawStage();
}

function listen() {
  $$('[data-play]').forEach(b => b.addEventListener('click', () => { if (alone >= 0) pick(alone); start(+b.dataset.play); }));
  $('.toggle', player).addEventListener('click', () => lead.wanted ? stop() : start());
  back.addEventListener('click', () => { following = true; followed = null; wake(); });
  range.addEventListener('input', () => { dragging = true; player.style.setProperty('--at', range.value / SECONDS); time.textContent = `${clockTime(+range.value)} of 5:41`; });
  range.addEventListener('change', () => { const to = +range.value; dragging = false; if (lead.wanted) start(to); else { lead.seek(to); wake(); } });
  for (const name of ['pointerup', 'pointercancel']) range.addEventListener(name, () => setTimeout(() => { dragging = false; wake(); }, 80));
  // Following the music stops as soon as somebody goes somewhere else. The page notices most of that by itself.
  for (const name of ['wheel', 'touchmove']) addEventListener(name, () => { following = false; }, {passive: true});
  addEventListener('click', e => { if (e.target.closest?.('a[href^="#"]')) following = false; });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && going()) { stopEnding(); stop(); }
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key) && !e.target.closest?.('button, input, summary')) following = false;
  });
  new IntersectionObserver(([e]) => { if (!lead.opened) player.hidden = e.isIntersecting || scrollY < 200; }).observe($('.hero .play'));
}

// ------------------------------------------------------------------------------------------ the pads

const pads = []; let deskSeen = false;
const calm = () => pads.forEach(p => p.b.classList.remove('wait'));
function buildPads() {
  const box = $('.pads'), sounds = [...PARTS.map((p, i) => ({name: p.name, role: ROLES[i], dye: YARN[{drum: 1, bass: 5, harmony: 7, lead: 1, bell: 9, air: 9, noise: 9, answer: 4, current: 2, acoustic: 8}[p.group]], file: `${String(i + 1).padStart(2, '0')}_${p.name.toLowerCase().replace('surface current', 'current').replaceAll(' ', '_')}`})), ...RETURNS.map(([name, file, role]) => ({name, role, file, dye: YARN[3]}))];
  sounds.forEach((s, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pad'; b.style.setProperty('--dye', s.dye); b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', `${i + 1}, ${s.name}, ${s.role}`); b.innerHTML = `<i></i><span aria-hidden="true">${i + 1}</span>`;
    b.addEventListener('click', () => pick(i)); for (const n of ['pointerenter', 'focus']) b.addEventListener(n, () => name(i)); b.addEventListener('pointerleave', () => name(alone)); box.append(b);
    const notes = i < 32 ? cloth.notes.filter(n => n.part === i) : null; pads.push({...s, b, glow: b.firstChild, on: 0, notes, starts: notes?.map(n => n.at)});
  });
  name(-1); new IntersectionObserver(([e]) => { deskSeen = e.isIntersecting; wake(); }).observe(box);
}
function name(i) { const s = pads[i]; $('.screen b').textContent = s ? s.name : 'Everything together'; $('.screen span').textContent = s ? s.role : 'press a pad to hear it alone'; }
function choose(i) { alone = i; look.alone = i < 0 ? null : [i < 32 ? i : 99]; $('.pads').classList.toggle('one', i >= 0); pads.forEach((p, k) => p.b.setAttribute('aria-pressed', String(k === i))); name(i); }

/** A part alone comes from its own recording, which takes over from the full mix and hands back to it. */
function pick(i) {
  choose(alone === i ? -1 : i); calm(); if (alone < 0) { take(song); return; }
  // Start where this part has something to play.
  const p = pads[i], from = lead.wanted ? lead.time : 232.2, now = from / PICK; let at = lead.wanted ? undefined : from;
  if (p.notes) { const n = p.notes.find(n => n.at + n.length > now) || p.notes[0]; if (n.at - now > 24 || n.at + n.length < now) at = Math.max(0, n.at * PICK - .3); }
  stopEnding(); if (at !== undefined) following = false; player.hidden = false; p.b.classList.add('wait');
  const part = new Song(`${SOUND}stems/${p.file}.mp3`, SECONDS); part.addEventListener('change', () => heard(part)); take(part, at);
}
function lightPads() {
  if (!deskSeen) return; const now = moment();
  for (const p of pads) {
    let on = 0; if (p.notes) { const i = passed(p.starts, now) - 1; if (i >= 0) { const n = p.notes[i], age = (now - n.at) * PICK, left = (now - n.at - n.length) * PICK; on = left > 0 ? .8 * n.velocity * Math.exp(-left * 9) : n.velocity * (.55 + .45 * Math.exp(-age * 7)); } } else on = .12;
    if (Math.abs(on - p.on) > .02) { p.on = on; p.glow.style.opacity = on.toFixed(2); p.b.classList.toggle('bright', on > .5); }
  }
}

// ------------------------------------------------------------------------------------------ the picture

const FORMS = [['whale-leap', 'Whale'], ['city', 'City'], ['piano', 'Piano'], ['peacock', 'Peacock'], ['tree', 'Plum tree'], ['crane', 'Cranes'], ['cinema', 'Cinema']], LOOKS = [['silk', 'Silk'], ['block-stripes', 'Stripes'], ['neon', 'Neon'], ['glass', 'Glass'], ['ink', 'Ink']];
const picture = {stage: null, seen: false, at: -1, drew: 0, form: 'whale-leap', look: 'silk'};
function buildStage() {
  const box = $('.stage'), offer = (where, list, key) => list.forEach(([id, label]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', String(picture[key] === id)); b.addEventListener('click', () => { picture[key] = id; $$('button', where).forEach(x => x.setAttribute('aria-pressed', String(x === b))); picture.stage?.set({[key]: id}); picture.changing = look.clock; const called = (all, id) => all.find(x => x[0] === id)[1]; box.setAttribute('aria-label', `${called(FORMS, picture.form)}, drawn by the notes of ALTUM. The look is called ${called(LOOKS, picture.look)}.`); wake(); }); where.append(b); });
  offer($('.forms'), FORMS, 'form'); offer($('.looks'), LOOKS, 'look');
  new IntersectionObserver(([e]) => { picture.seen = e.isIntersecting; if (picture.seen) { openStage(box); wake(); } }, {rootMargin: '500px 0px'}).observe(box);
}
async function openStage(box) {
  if (picture.asked) return; picture.asked = true;
  try {
    await new Promise((done, bad) => { const s = document.createElement('script'); s.src = new URL('setloom-visuals.js', import.meta.url); s.onload = done; s.onerror = bad; document.head.append(s); });
    const V = globalThis.SetloomVisuals, score = V.makeScore({title: 'ALTUM', bpm: 124, duration: SECONDS, parts: PARTS.map((p, i) => ({name: p.name, notes: cloth.notes.filter(n => n.part === i).map(n => [n.at * PICK, n.length * PICK, n.pitch, Math.max(1, Math.round(n.velocity * 127))])}))});
    const recipe = V.addSong('altum', {groups: {low: {parts: [1]}, voice: {parts: [19, 20, 22]}, air: {parts: [15, 17, 18]}}, forms: [{at: 0, form: picture.form}], look: picture.look, palette: 'nebula'});
    picture.stage = V.createStage(box, score, recipe); picture.stage.set({form: picture.form, look: picture.look}, true); picture.at = -1; wake();
  } catch (error) { console.warn('The picture stays still.', error); $('.cast').hidden = true; }
}
function drawStage() {
  const p = picture; if (!p.stage || !p.seen || p.box.bottom < view.scroll || p.box.top > view.scroll + view.height) return;
  const at = moment() * PICK, turning = p.changing !== undefined && look.clock - p.changing < 2; if (turning) wake(); if (Math.abs(at - p.at) < .004 && !turning && !p.stage.changing?.() || performance.now() - p.drew < 30) return;
  p.at = at; p.drew = performance.now(); p.stage.draw(at, {playing: lead.playing, ratio: Math.min(1.5, view.ratio)});
}

// ------------------------------------------------------------------------------------------ the last note

const NOTES = [[67, 'G', 'You played G, the home note. None of the 50 calls ends on it.'], [69, 'A', 'You played A. One of the 50 calls ends on it, in bar 135.'], [70, 'B♭', 'You played B♭, the usual ending. 42 of the 50 calls end on it.'], [72, 'C', 'You played C. Four of the 50 calls end on it.'], [74, 'D', 'You played D, the note each call starts with. None of the 50 calls ends on it.'], [75, 'E♭', 'You played E♭. None of the 50 calls ends on it.'], [77, 'F', 'You played F. None of the 50 calls ends on it.'], [79, 'G', 'You played the high G. None of the 50 calls ends on it.']];
const clips = new Map(); let sewn = 0;
const clip = pitch => { if (!clips.has(pitch)) { const a = new Audio(new URL(`ending/ending-${pitch}.mp3`, import.meta.url)); a.preload = 'auto'; clips.set(pitch, a); } return clips.get(pitch); };

function buildLine() {
  const box = $('.string'), buttons = NOTES.map(([pitch, letter], i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = letter; b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', `End on ${letter.replace('♭', ' flat')}${pitch === 79 ? ', the high one' : ''}`); b.addEventListener('click', e => { if (!e.detail) { line.pluck = {along: alongAt((i + .5) / NOTES.length * view.width), by: 26 / line.k, since: look.clock, wide: 1.4}; answer(i); } }); box.append(b); return b; });
  const alongAt = x => line.begin + line.right - x / line.k, zone = x => clamp(Math.floor(x / view.width * NOTES.length), 0, NOTES.length - 1); let held = false;
  const pull = e => { line.hold = {along: alongAt(e.clientX), by: clamp(e.clientY + scrollY - line.y, -84, 84) / line.k, from: line.begin - 30, to: line.begin + line.right + 60 / line.k}; buttons.forEach((b, i) => b.classList.toggle('near', i === zone(e.clientX))); wake(); };
  let down = 0, over = 0; const beyond = e => e.clientY - down - clamp(e.clientY - down, -84, 84);
  box.addEventListener('pointerdown', e => { if (e.button) return; held = true; down = e.clientY; over = 0; box.setPointerCapture(e.pointerId); clip(NOTES[zone(e.clientX)][0]); pull(e); });
  // A finger that pulls the thread further than it goes pulls the page along, and then it plays nothing.
  box.addEventListener('pointermove', e => { if (!held) return; if (e.pointerType === 'touch') { scrollBy({top: over - beyond(e), behavior: 'instant'}); over = beyond(e); } pull(e); });
  const let_ = e => { if (!held) return; held = false; const {along, by} = line.hold; line.hold = null; buttons.forEach(b => b.classList.remove('near')); line.pluck = {along, by: Math.abs(by) < 14 / line.k ? 22 / line.k : -by, since: look.clock, wide: 1.4}; if (e.type === 'pointerup' && Math.abs(over) < 36) answer(zone(e.clientX)); wake(); };
  box.addEventListener('pointerup', let_); box.addEventListener('pointercancel', let_); buildLine.buttons = buttons;
  new IntersectionObserver(([e]) => { lineSeen = e.isIntersecting; player.classList.toggle('away', lineSeen && !lead.wanted); if (lineSeen) NOTES.forEach(n => clip(n[0])); }).observe(box);
}

/** Plays the bell’s D and A again, followed by the note the visitor chose. */
function answer(i) {
  const [pitch, , said] = NOTES[i]; stop(); if (alone >= 0) pick(alone); stopEnding(); const audio = clip(pitch), mine = ending = {audio}, over = () => { if (ending === mine) stopEnding(); };
  audio.currentTime = 0; audio.play().catch(over); audio.onended = over; if (still) sew(200); buildLine.buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  $('.turn').classList.add('on'); $('.reply').inert = false; $('.asked').setAttribute('aria-hidden', 'true'); $('.said').textContent = said; $('.reply .command code').textContent = `bell(173, 6, ${pitch}, 94)`; wake();
}
function sew(to) { const changed = answerLast(cloth, sewn, to); if (changed) { if (loom) loom.mend(...changed); else flat.at(-1)?.(); sewn = to; } }
function stepEnding() {
  const t = ending.audio.currentTime / PICK - 6; if (t > 0) { sew(Math.ceil(t)); if (!ending.rang) { ending.rang = true; if (line && !still) line.pluck = {along: line.pluck?.along ?? line.begin + line.right / 2, by: 12 / line.k, since: look.clock, wide: 2}; } }
  if (line) line.glow = t > 0 ? Math.exp(-t * PICK * 1.1) : 0;
}
function stopEnding() { if (!ending) return; ending.audio.pause(); ending = null; if (line) line.glow = 0; wake(); }

// ------------------------------------------------------------------------------------------ begin

/** Without WebGL the cloth is a flat picture of its stitches, one pixel each. */
const flat = [];
function paintFlat() {
  document.documentElement.classList.add('still');
  for (const el of $$('.hang')) {
    const from = Math.max(0, Math.round((el.dataset.from - 1) * 16)), rows = Math.min(PICKS, Math.round((el.dataset.to - 1) * 16)) - from, c = document.createElement('canvas'), g = c.getContext('2d'); c.width = ENDS; c.height = rows;
    const image = g.createImageData(ENDS, rows), paint = () => { image.data.set(cloth.average.subarray(from * ENDS * 4, (from + rows) * ENDS * 4)); g.putImageData(image, 0, 0); };
    paint(); flat.push(paint); el.append(c);
  }
}

$$('.copy').forEach(b => b.addEventListener('click', async () => { const text = $('code', b.parentElement).textContent; try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { getSelection().selectAllChildren($('code', b.parentElement)); b.textContent = 'Press ⌘C'; } setTimeout(() => { b.textContent = 'Copy'; }, 1800); }));

/** Between two heavy steps the browser gets a moment to answer the visitor. The words come first of all. */
const breathe = () => new Promise(r => setTimeout(r)), painted = () => new Promise(r => { requestAnimationFrame(() => setTimeout(r)); setTimeout(r, 1200); });

listen();
try {
  const coming = fetch(new URL('altum.notes.gz', import.meta.url)); coming.catch(() => {}); await painted();
  try { loom = new Loom(canvas); } catch (error) { console.warn('The cloth is painted flat.', error); }
  const answered = await coming; if (!answered.ok) throw new Error('The score did not load.');
  // Some servers unpack the file for us.
  let score = await answered.arrayBuffer(); if (new Uint8Array(score)[0] === 0x1f && new Uint8Array(score)[1] === 0x8b) score = await new Response(new Blob([score]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  await breathe(); cloth = weave(readNotes(score), LETTERS); await breathe();
  kicks = cloth.notes.filter(n => n.part < 2).map(n => n.at); cloth.calls.forEach(call => call.forEach(({pick}, i) => { if (pick >= 0) rung[i].push(pick); }));
  if (loom) try { await loom.ready(); loom.fill(cloth); } catch (error) { console.warn('The cloth is painted flat.', error); loom = null; }
  if (!loom) paintFlat(); await breathe();
  layout(); buildPads(); buildStage(); buildLine(); touchCloth(); ready = true;
  if (loom) {
    document.documentElement.classList.add('live'); if (still || scrollY > 300) { document.documentElement.classList.add('drawn'); look.drawn = 1e9; look.seen = look.fell = still ? 1e9 : pickAt(scrollY + view.height); } else look.intro = {t: 0};
    canvas.addEventListener('webglcontextlost', () => { loom = null; document.documentElement.classList.remove('live'); paintFlat(); });
  }
  let size = ''; const fit = () => { const now = [document.documentElement.clientWidth, document.documentElement.scrollHeight, canvas.clientHeight, devicePixelRatio].join(' '); if (now !== size) { size = now; layout(); wake(); } };
  new ResizeObserver(fit).observe(document.body); addEventListener('resize', fit); addEventListener('scroll', wake, {passive: true}); wake();
} catch (error) { console.error(error); song.close(); document.documentElement.classList.add('still', 'bare'); }

if (new URLSearchParams(location.search).has('inspect')) globalThis.page = {view, look, song, pickAt, heightOf, wake, frame, hand, get cloth() { return cloth; }, get loom() { return loom; }, get line() { return line; }, get lead() { return lead; }, get next() { return next; }, get following() { return following; }, start, stop, pick, answer};
