// Counts how the calls of ALTUM's bell end.   node making/calls.mjs
import {readFileSync} from 'node:fs'; import {gunzipSync} from 'node:zlib'; import {readNotes, weave, PARTS, noteName} from '../public/assets/weave.js';
const b = gunzipSync(readFileSync(new URL('../public/assets/altum.notes.gz', import.meta.url))), notes = readNotes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), c = weave(notes); const tally = {};
c.calls.forEach(call => { const n = call[2].note < 0 ? null : notes[call[2].note], key = n ? `${noteName(n.pitch)} by ${PARTS[n.part].name}` : 'none'; (tally[key] ||= []).push(call[0].pick / 16 + 1); }); console.log(c.calls.length, notes.length); for (const [k, v] of Object.entries(tally)) console.log(k, v.length, v.join(' '));
