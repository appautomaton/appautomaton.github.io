# The files of the mlx-speech page

`index.html` has all the content. Without scripts it shows a still picture, the player of the
browser, the whole transcript, all models and all examples.

- `assets/scene.js` draws the print with WebGL 2. It builds the Mac, reads the megaphone, and turns
  the measured voices into balloons.
- `assets/app.js` connects the picture to the recording. The picture depends only on the place in the
  recording, so it can be paused and moved. Nothing is drawn while nothing moves.
- `assets/talk.json` holds the four voices as numbers: loudness and pitch a hundred times a second,
  every syllable, and when each word is heard.
- `assets/megaphone.bin` is [Megaphone_01](https://polyhaven.com/a/Megaphone_01) from Poly Haven
  (CC0), cut down to 5000 triangles for the homepage poster.
- `assets/still-day.webp` and `assets/still-night.webp` stand in where WebGL or scripts are missing.
- `favicon.svg` and the drawing in the header are the same. `assets/touch-icon.png` is a picture of
  it without the round corners. Change them together.

The page follows the choices for night and motion that are made on the homepage (`aa-mode` and
`aa-motion` in local storage).

## The recording

`assets/audio/vibevoice-conversation.mp3` is a copy of
[`examples/audio/vibevoice_4speaker_convo.wav`](https://github.com/appautomaton/mlx-speech/tree/main/examples/audio)
in the library: four speakers, made with VibeVoice on a Mac in one pass. It is 43 seconds long, 24 kHz
mono at 96 kb/s. Playing it does not run a model in the browser.

The transcript was made on a Mac with the `qwen3-asr-1.7b` model of the library. One comma was moved
by hand: the model wrote "Good tacos, it is", and the voice pauses after "Good".

To measure the voices again, for example after a new recording:

```bash
ffmpeg -i public/assets/audio/vibevoice-conversation.mp3 -ac 1 -ar 24000 /tmp/talk.wav
uv run --no-project --with numpy --with scipy python make/voices.py /tmp/talk.wav public/assets/talk.json > /tmp/paths.txt
```

`paths.txt` then has the strokes of the waveform and the four edges of the model sheets, ready for
`index.html`. The words and the pauses between them are written at the top of `make/voices.py`.

## The images

`assets/og.png` is the first screen at 1200 by 630 pixels, without the navigation, the introduction and
the player. The still pictures are the stage of the first screen at 1440 by 900 and pixel ratio 2, with
4 percent more on the left, 8 on the right, 3 above and 12 below. `style.css` places them with the same
numbers.
