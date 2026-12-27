"""Measure the conversation for the picture, the timeline and the words on the page.

    ffmpeg -i ../public/assets/audio/vibevoice-conversation.mp3 -ar 24000 -ac 1 talk.wav
    uv run --no-project --with numpy --with scipy python voices.py talk.wav ../public/assets/talk.json

The turns were found by ear and by timbre. Each voice gets a tape: loudness, pitch and syllables
with the long silences cut out. `cuts` says where each piece of a tape lies in the recording. The
words share the time between two pauses by their syllables, so they are right to about a fifth of
a second. The script also prints two kinds of paths for index.html: the strokes of each voice on
the timeline, and the upper edges of the four coloured fields, which are the syllables of a voice.
"""
import json
import sys

import numpy as np
from scipy.io import wavfile
from scipy.ndimage import gaussian_filter1d as blur, median_filter
from scipy.signal import find_peaks

RATE = 100  # measurements in one second
TURNS = [(0, 1.02, 3.43), (1, 4.22, 9.93), (2, 12.6, 15.73), (3, 18.93, 22.48),
         (0, 24.09, 26.35), (1, 27.69, 32.45), (2, 33.76, 37.36), (3, 38.56, 42.93)]
# The words as Qwen3-ASR wrote them down, with the number of syllables in each. A bar is a pause.
LINES = [
    'We1 need1 to1 set1 a1 lunch1 before2 the1 next1 meeting2 starts.1',
    'I1 want1 | ramen,2 | but1 only2 if1 | the1 line1 is1 short1 today.2',
    'Tacos2 are1 faster,2 | and1 the1 truck1 | is1 already3 parked1 outside.2',
    'I1 brought1 salad,2 | so1 I1 am1 mainly2 here1 to1 judge1 the1 debate.2',
    'The1 ramen2 place1 was1 packed1 yesterday3 around2 noon.1',
    'Then1 tacos2 sound1 safer,2 | and1 I1 can1 still1 get1 something2 spicy.2',
    'Good,1 | tacos2 it1 is,1 | and1 I1 am1 ordering3 extra2 chips1 for1 the1 table.2',
    'Perfect.2 | I1 will1 walk1 with1 you1 and1 keep1 eating2 my1 extremely3 responsible4 salad.2',
]

rate, sound = wavfile.read(sys.argv[1])
sound = sound / 32768.
hop, frames = rate // RATE, len(sound) // (rate // RATE)
power = np.array([np.sqrt(np.mean(sound[max(0, i * hop - 240):i * hop + 480] ** 2)) for i in range(frames)])
decibels = 20 * np.log10(power + 1e-6)


def tone(i):
    """The pitch at one moment, from the strongest repetition of the wave."""
    part = sound[max(0, i * hop - 480):i * hop + 720]
    if len(part) < 1200:
        return 0
    part = part * np.hanning(len(part))
    again = np.correlate(part, part, 'full')[len(part) - 1:]
    if again[0] < 1e-3:
        return 0
    low, high = int(rate / 330), int(rate / 70)
    k = low + np.argmax(again[low:high])
    return rate / k if again[k] / again[0] > .5 else 0


pitch_at = np.array([tone(i) for i in range(frames)])

# The tapes. A pause keeps a breath of three frames on each side.
tapes, turns = [[] for _ in range(4)], []
for voice, a, b in TURNS:
    where = np.arange(int(a * RATE), int(b * RATE))
    quiet, keep, i = decibels[where] < -38, np.ones(len(where), bool), 0
    while i < len(where):
        j = i
        while j < len(where) and quiet[j]:
            j += 1
        if j - i > 6:
            keep[i + 3:j - 3] = False
        i = max(j, i + 1)
    where, start = where[keep], len(tapes[voice])
    edges = np.flatnonzero(np.diff(where) > 1) + 1
    cuts = [[int(p[0]), start + int(np.searchsorted(where, p[0])), len(p)] for p in np.split(where, edges)]
    tapes[voice] += list(where)
    turns.append([voice, start, len(tapes[voice]), cuts])

voices = []
for tape in tapes:
    q = np.array(tape)
    loud = blur(power[q] ** .7, 2.2, mode='wrap')
    loud /= np.percentile(loud, 99)
    height = np.log2(np.maximum(pitch_at[q], 1))
    known = pitch_at[q] > 0
    known &= abs(height - np.median(height[known])) < .75
    height = np.interp(np.arange(len(q)), np.flatnonzero(known), height[known])
    height = blur(median_filter(height, 9, mode='wrap'), 7, mode='wrap')
    low, high = np.percentile(height, [2, 98])
    height = np.clip((height - low) / (high - low), 0, 1)
    peaks, _ = find_peaks(np.r_[loud, loud, loud], prominence=.07, distance=9)
    peaks = peaks[(peaks >= len(loud)) & (peaks < 2 * len(loud))] - len(loud)
    low_points = []
    for a, b in zip(peaks, np.r_[peaks[1:], peaks[0] + len(loud)]):
        span = np.arange(a, b) % len(loud)
        low_points.append(a + int(np.argmin(loud[span])))
    syllables = []
    for i, c in enumerate(peaks):
        a = low_points[i - 1] if i else low_points[-1] - len(loud)
        a, b = max(a, c - 22), min(low_points[i], c + 24)
        span = np.arange(a, b) % len(loud)
        syllables.append([int(a), int(b), int(c), int(round(99 * min(1, loud[c]))), int(round(99 * height[span].mean()))])
    soft = blur(loud, 5, mode='wrap')
    voices.append(dict(length=len(q), syllables=syllables,
                       loud=[int(round(99 * min(1, a))) for a in soft[::2]], pitch=[int(round(99 * a)) for a in height[::2]]))

# The words. Between two pauses they share the time by their number of syllables.
lines = []
for (_, _, _, cuts), text in zip(turns, LINES):
    parts = []
    for at, _, long in cuts:
        if parts and at - parts[-1][1] < 14:
            parts[-1][1] = at + long
        else:
            parts.append([at, at + long])
    pieces = [[(w[:-1], int(w[-1])) for w in piece.split()] for piece in text.split('|')]
    assert len(pieces) == len(parts), (text, parts)
    row = []
    for (a, b), words in zip(parts, pieces):
        steps = np.r_[0, np.cumsum([beats for _, beats in words])]
        row += [[word, int(round(a + (b - a) * steps[i] / steps[-1])), int(round(a + (b - a) * steps[i + 1] / steps[-1]))] for i, (word, _) in enumerate(words)]
    lines.append(row)

json.dump(dict(seconds=round(len(sound) / rate, 3), voices=voices, turns=turns, lines=lines), open(sys.argv[2], 'w'), separators=(',', ':'), ensure_ascii=False)

# The timeline: one upright stroke for each fifth of a second, as high as the sound is loud.
STEP, top = 20, np.percentile(power, 99.5)
paths = [''] * 4
for i in range(0, frames - STEP // 2, STEP):
    level = np.sqrt(np.mean(power[i:i + STEP] ** 2)) / top
    voice = next((v for v, a, b in TURNS if a * RATE - STEP < i + STEP / 2 < b * RATE + STEP), None)
    if voice is None or level < .02:
        continue
    half = max(1.5, min(1, level) * 48)
    paths[voice] += f'M{i / STEP * 5 + 2.5:g} {50 - half:.1f}V{50 + half:.1f}'
for voice, path in enumerate(paths):
    print(voice, path)
print('width', frames / STEP * 5)


# The edges, 1200 wide and 100 high. The field hangs below the line at 100.
def edge(voice, repeat=1):
    v = voices[voice]
    wide = 1200 / v['length'] / repeat
    beats = [(a * wide + n * 1200 / repeat, b * wide + n * 1200 / repeat, c * wide + n * 1200 / repeat, l / 99)
             for n in range(repeat) for a, b, c, l, _ in v['syllables']]
    if voice == 0:    # the meeting: slabs
        return ''.join(f'M{a + 1.5:.0f} 100V{100 - 92 * l * l:.0f}H{b - 1.5:.0f}V100Z' for a, b, _, l in beats)
    if voice == 2:    # the tacos: spikes
        return 'M-20 100' + ''.join(f'L{a:.0f} 100L{c:.0f} {100 - 96 * l:.0f}L{b:.0f} 100' for a, b, c, l in beats) + 'H1220Z'
    if voice == 3:    # the salad: lobes
        path = 'M-20 101'
        for a, b, _, l in beats:
            r = (b - a) / 2 * .82
            path += f'L{(a + b) / 2 - r:.0f} 101V{100 - 70 * l * l:.0f}a{r:.0f} {min(r, 26):.0f} 0 0 1 {2 * r:.0f} 0V101'
        return path + 'H1220Z'
    # the ramen: strands that follow the pitch and are as thick as the voice is loud
    step, points = 8, []
    for i in range(0, len(v['pitch']) + step, step):
        k = i % len(v['pitch'])
        points.append((i / len(v['pitch']) * 1200, v['pitch'][k] / 99, v['loud'][k] / 99))
    def curve(line):
        return ''.join(f'Q{a[0]:.0f} {a[1]:.0f} {(a[0] + b[0]) / 2:.0f} {(a[1] + b[1]) / 2:.0f}' for a, b in zip(line, line[1:]))
    path = ''
    for strand in range(3):
        top = [(x, 84 - strand * 22 - 30 * h - 7 * l) for x, h, l in points]
        low = [(x, 101 if strand == 0 else 84 - strand * 22 - 30 * h + 5 * l) for x, h, l in points]
        path += f'M-5 {top[0][1]:.0f}' + curve(top) + f'L1210 {top[-1][1]:.0f}L1210 {low[-1][1]:.0f}' + curve(low[::-1]) + 'Z'
    return path


for voice in range(4):
    print('edge', voice, edge(voice))
