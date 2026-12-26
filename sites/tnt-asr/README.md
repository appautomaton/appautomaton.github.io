# The page of tnt-asr

`public/` is served as written at https://appautomaton.com/tnt-asr/ .

The sculpture on the first screen is one spoken sentence, "Run the tests, then push it to main."
It has 128 clear sheets in order of time. The outline of each sheet is the spectrum of the voice at
that moment, with low tones at the foot and high tones at the top, mirrored so that the sheet can
stand. `assets/scene.js` draws it with WebGL 2 and no library. `assets/app.js` runs the take: the
sheets lie down, and each one stands up when its moment is heard. The page presses its own key once,
when the first screen is in view. Nothing is drawn while nothing moves. A mouse turns the sculpture
a little.

The page never uses the microphone. When each word appears is an illustration, estimated from
two settings on the master branch: R2T2 works through 640 ms of sound at a time and holds back
the last two tokens. When those settings change in the project, change `data-w` on the words of
the sentence and the drawing of the two models. `data-w` holds the start and the end of the word in
the voice and the moment it is written, in seconds after the start of the recording.

`make/speak.swift` writes the sentence to a file with a voice of macOS and prints where each word
starts. `make/voice.py` turns the sound into `assets/voice.bin`, and its first lines have the
commands. The sound itself is not published. With another sentence, `LENGTH` and `LAST` in `app.js`,
the words in `index.html` and the two upright line drawings of the voice there change too.

`assets/still.day.webp` and `assets/still.night.webp` take the place of the sculpture in browsers
without WebGL. They and `assets/social.jpg` are pictures of `make/stage.html`.

Ranade is for headings, General Sans for reading and JetBrains Mono for terminals and key names.
The three come from the Fontshare service, like the fonts of the mlx-atomistic page.

`assets/mark.svg` is three moments of a voice. The page carries the same drawing in the header, so
that it can move, and `assets/touch-icon.png` is a picture of it on mint. Change all three together.
