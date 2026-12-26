"""Turn one spoken sentence into the numbers of the sculpture.

    swift make/speak.swift "Run the tests, then push it to main." voice.caf Samantha 0.46
    afconvert -f WAVE -d LEI16 voice.caf voice.wav
    uv run --no-project --with numpy python make/voice.py voice.wav public/assets/voice.bin

speak.swift writes the sentence to a file with a voice of macOS and prints where each word starts,
in bytes of the sound. Four bytes are one sample. The sound itself is not published.

voice.bin holds one byte for each tone of each moment, moment after moment. The tones are spaced
like the ear hears them, from 70 to 9500 Hz.
"""

import sys
import wave

import numpy as np

SHEETS, TONES = 128, 56
WINDOW = 0.036  # seconds
RANGE = 46  # decibels between the thinnest and the widest outline


def mel(hertz):
    return 2595 * np.log10(1 + hertz / 700)


def blur(values, size, axis):
    reach = int(3 * size + 1)
    kernel = np.exp(-(np.arange(-reach, reach + 1) ** 2) / 2 / size**2)
    kernel /= kernel.sum()
    return np.apply_along_axis(lambda line: np.convolve(np.pad(line, reach, mode="edge"), kernel, "valid"), axis, values)


def main(source, output):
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
    for time in np.linspace(0, length, SHEETS):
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
    level = blur(blur(level, 0.85, 0), 1.7, 1)
    level /= level.max()
    with open(output, "wb") as file:
        file.write((level * 255).round().astype("u1").tobytes())
    print(f"{length:.3f} seconds, {SHEETS} moments, {TONES} tones")


main(*sys.argv[1:])
