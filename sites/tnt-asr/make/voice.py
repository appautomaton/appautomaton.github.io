"""Measure how loud one spoken sentence is, moment by moment. The page winds its wire after it.

    swift make/speak.swift "Run the tests, then push it to main." voice.caf Samantha 0.46
    afconvert -f WAVE -d LEI16 voice.caf voice.wav
    uv run --no-project --with numpy python make/voice.py voice.wav

speak.swift writes the sentence to a file with a voice of macOS and prints where each word starts,
in bytes of the sound. Four bytes are one sample. The sound itself is not published.

This script prints 128 steps as two hexadecimal digits each. They are LOUD in app.js. The ends of
the words, in seconds, are the data-w of the words in index.html.
"""

import sys
import wave

import numpy as np

STEPS, TONES = 128, 56
WINDOW = 0.036  # seconds
RANGE = 46  # decibels between a straight wire and the widest coil


def mel(hertz):
    return 2595 * np.log10(1 + hertz / 700)


def blur(values, size, axis):
    reach = int(3 * size + 1)
    kernel = np.exp(-(np.arange(-reach, reach + 1) ** 2) / 2 / size**2)
    kernel /= kernel.sum()
    return np.apply_along_axis(lambda line: np.convolve(np.pad(line, reach, mode="edge"), kernel, "valid"), axis, values)


def main(source):
    with wave.open(source) as sound:
        rate = sound.getframerate()
        samples = np.frombuffer(sound.readframes(sound.getnframes()), "<i2") / 32768
    # The voice ends with silence. It is cut 40 ms after the last sound.
    samples = samples[: np.flatnonzero(np.abs(samples) > 0.004)[-1] + int(0.04 * rate)]
    length = len(samples) / rate
    size = int(WINDOW * rate) // 2 * 2
    points = 2048
    hertz = np.fft.rfftfreq(points, 1 / rate)
    edges = np.linspace(mel(70), mel(9500), TONES + 2)
    rise = (mel(hertz)[None] - edges[:-2, None]) / np.diff(edges)[:-1, None]
    fall = (edges[2:, None] - mel(hertz)[None]) / np.diff(edges)[1:, None]
    bands = np.maximum(0, np.minimum(rise, fall))
    bands /= np.maximum(bands.sum(1, keepdims=True), 1e-9)

    moments = []
    for time in np.linspace(0, length, STEPS):
        power = 0
        for offset in (-0.006, 0, 0.006):
            start = int((time + offset) * rate) - size // 2
            piece = np.zeros(size)
            low, high = max(0, start), min(len(samples), start + size)
            if high > low:
                piece[low - start : high - start] = samples[low:high]
            power = power + np.abs(np.fft.rfft(piece * np.hanning(size), points)) ** 2
        moments.append(bands @ power / 3)

    # High tones carry less energy in speech, so they get up to 16 decibels more.
    level = 10 * np.log10(np.array(moments) + 1e-9) + np.linspace(0, 16, TONES)
    level = np.clip((level - np.percentile(level, 99.7) + RANGE) / RANGE, 0, 1)
    loud = blur(blur(level, 0.85, 0), 1.7, 1).mean(1)
    for _ in range(2):
        loud[1:-1] = (loud[:-2] + 2 * loud[1:-1] + loud[2:]) / 4
    print("".join(f"{round(step):02x}" for step in loud / loud.max() * 255))
    print(f"{length:.3f} seconds", file=sys.stderr)


main(sys.argv[1])
