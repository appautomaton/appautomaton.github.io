"""Play the last bars of ALTUM again, once for every note the reader can answer the bell with.

    SETLOOM=<a Setloom checkout> ALTUM_WORK=<a work folder> python making/ending.py <out folder> <first bar> [pitch ...]

The same line of the score code writes the note, `bell(173, 6, <pitch>, 94)`, and the same instruments, rooms and
effects perform it. Without a pitch the song ends as it was written, which gives us the level to match.
"""
import sys, os, shutil
from pathlib import Path

ROOT = Path(os.environ['SETLOOM'])
sys.path[:0] = [str(ROOT / 'music/altum/source/code'), str(ROOT / 'src')]
import mido, numpy as np, soundfile as sf


def with_answer(folder: Path, out: Path, pitch: int | None) -> Path:
    """bell(b, s, p, v) in score.py: the ping at v, the vibraphone at v - 7 and the marimba an octave lower at v - 14."""
    shutil.rmtree(out, ignore_errors=True); shutil.copytree(folder, out)
    if pitch is None:
        return out
    for part, shift, length, v, lag in ((23, 0, 1.77, 94, 0), (30, 0, 2.7, 87, 8), (31, -12, 1.42, 80, 16)):
        path = next(out.glob(f'{part}_*.mid')); midi = mido.MidiFile(path); track = midi.tracks[0]
        start = round((172 * 16 + 6) * 240 + lag); stop = start + round(length * 240); now, rows = 0, []
        channel = next(m.channel for m in track if m.type == 'note_on')
        for m in track:
            now += m.time; rows.append((now, 1, m))
        rows += [(start, 2, mido.Message('note_on', note=pitch + shift, velocity=v, channel=channel)), (stop, 0, mido.Message('note_off', note=pitch + shift, velocity=0, channel=channel))]
        rows.sort(key=lambda r: (r[0], r[1])); track.clear(); last = 0
        for t, _, m in rows:
            track.append(m.copy(time=t - last)); last = t
        midi.save(path)
    return out


if __name__ == '__main__':
    from room import perform_window
    from session import SCORE_DIR, SR
    out, first = Path(sys.argv[1]), int(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[3:] or ['written']:
        pitch = None if name == 'written' else int(name)
        parts = with_answer(SCORE_DIR, SCORE_DIR.parent / f'answered-{name}' / 'score', pitch)
        y = perform_window(first, 177, folder=parts)
        x = sum(y.values()); sf.write(out / f'{name}.wav', x, SR, subtype='FLOAT'); print(name, x.shape, float(abs(x).max()), flush=True)
