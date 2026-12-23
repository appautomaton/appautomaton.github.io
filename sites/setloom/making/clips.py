"""Cut the eight endings out of their renders, as loud as the published master, and encode them.

    python making/clips.py <folder with the renders and mix.mp3> <out folder>
"""
import subprocess, sys
from pathlib import Path
import numpy as np, soundfile as sf

src, out = Path(sys.argv[1]), Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
SR, BAR = 48000, 240 / 124
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(src / 'mix.mp3'), '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'], stdout=subprocess.PIPE, check=True).stdout
master = np.frombuffer(raw, dtype='<f4').reshape(-1, 2)
written = sf.read(src / 'written.wav', dtype='float32')[0]
first = round(166 * BAR * SR)                                # The renders start at bar 167.
a, b = round(172 * BAR * SR), round(175.6 * BAR * SR)
rms = lambda x: float(np.sqrt(np.mean(x ** 2)))
gain = rms(master[a:b]) / rms(written[a - first:b - first])
# How well they agree: the envelope of the published ending against the envelope of ours.
env = lambda x: np.sqrt(np.convolve((x ** 2).mean(1), np.ones(2400) / 2400, 'same'))[::480]
m, w = env(master[a:b]), env(written[a - first:b - first] * gain)
print('gain', round(20 * np.log10(gain), 2), 'dB, envelopes agree to', round(float(np.corrcoef(m, w)[0, 1]), 4), 'and', round(20 * np.log10(np.abs(w - m).mean() / m.mean()), 1), 'dB')
for path in sorted(src.glob('[0-9][0-9].wav')):
    x = sf.read(path, dtype='float32')[0][a - first:] * gain
    x[:96] *= np.linspace(0, 1, 96)[:, None]; x[-9600:] *= np.linspace(1, 0, 9600)[:, None]
    peak = 20 * np.log10(np.abs(x).max())
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', '-c:a', 'libmp3lame', '-q:a', '4', '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0', str(out / f'ending-{path.stem}.mp3')], input=x.astype('<f4').tobytes(), check=True)
    print(path.stem, round(len(x) / SR, 2), 's peak', round(float(peak), 1), 'dB', (out / f'ending-{path.stem}.mp3').stat().st_size)
