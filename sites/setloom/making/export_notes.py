"""Pack a song's MIDI parts into the small file the page weaves its cloth from.

    python making/export_notes.py <folder of .mid files> public/assets/altum.notes.gz

Every note is seven bytes, stored as five columns so that it compresses well:
part (u8), start (u16, eighths of a sixteenth), length (u16, same unit), pitch (u8), velocity (u8).
"""
import glob, gzip, io, os, struct, sys
import mido

src, out = sys.argv[1], sys.argv[2]
rows = []
files = sorted(glob.glob(os.path.join(src, '[0-9]*.mid')))
for index, path in enumerate(files):
    midi, held = mido.MidiFile(path), {}
    unit = midi.ticks_per_beat / 32
    for track in midi.tracks:
        now = 0
        for message in track:
            now += message.time
            if message.type == 'note_on' and message.velocity:
                held.setdefault(message.note, []).append((now, message.velocity))
            elif message.type in ('note_off', 'note_on') and held.get(message.note):
                start, velocity = held[message.note].pop(0)
                rows.append((round(start / unit), index, max(1, round((now - start) / unit)), message.note, velocity))
rows.sort()
n = len(rows)
with io.BytesIO() as f:
    f.write(struct.pack('<I', n))
    f.write(struct.pack(f'<{n}H', *(r[0] for r in rows)))
    f.write(struct.pack(f'<{n}H', *(min(65535, r[2]) for r in rows)))
    f.write(bytes(r[1] for r in rows)); f.write(bytes(r[3] for r in rows)); f.write(bytes(r[4] for r in rows))
    open(out, 'wb').write(gzip.compress(f.getvalue(), 9, mtime=0))
print(n, 'notes', len(files), 'parts', os.path.getsize(out), 'bytes', 'last', max(r[0] + r[2] for r in rows) / 128, 'bars')
