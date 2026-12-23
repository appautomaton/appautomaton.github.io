"""For swatch.html, every part of a multi-track MIDI file as JSON: {"Part name": [[start in sixteenths, length, pitch, velocity 0-1], ...]}"""
import json, sys, mido
src, out = sys.argv[1:3]; m = mido.MidiFile(src); parts = {}
for i, track in enumerate(m.tracks):
    t, held, notes = 0, {}, []
    for e in track:
        t += e.time
        if e.type == 'note_on' and e.velocity: held.setdefault(e.note, []).append((t, e.velocity))
        elif e.type in ('note_off', 'note_on') and held.get(e.note):
            s, v = held[e.note].pop(0); k = m.ticks_per_beat / 4; notes.append([round(s / k, 2), round((t - s) / k, 2), e.note, round(v / 127, 2)])
    if notes: parts[track.name or f'track {i}'] = sorted(notes)
json.dump(parts, open(out, 'w'), separators=(',', ':')); print(out, {k: len(v) for k, v in parts.items()} and sum(len(v) for v in parts.values()))
