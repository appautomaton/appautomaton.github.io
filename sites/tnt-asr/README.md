# The page of tnt-asr

`public/` is served as written at https://appautomaton.com/tnt-asr/ .

The page is short on purpose. The first screen shows what the app does, and one more screen has
what somebody needs to know before installing it. Say a thing once, and add nothing that the
terminal on the first screen already shows.

An orange wire stands for the voice. It is wound into a coil that is as wide as the voice is loud,
and it runs into a picture of the app in a terminal. A word appears when its sound has arrived.
`assets/wire.js` draws the wire with WebGL 2 and no library. `assets/app.js` runs the take, and the
page presses its own key once. Nothing is drawn while nothing moves. Without WebGL the page is
complete and has no wire.

The page never uses the microphone. The sentence is always "Run the tests, then push it to main."
`make/speak.swift` writes it to a file with a voice of macOS and prints where each word starts.
`make/voice.py` turns the sound into `LOUD` in `app.js`, and its first lines have the commands. The
sound itself is not published. With another sentence, `LENGTH` and `LAST` in `app.js` and the words
in `index.html` change too. The second that the voice needs to run through the wire is the delay of
R2T2, which works through 640 ms of sound at a time and holds back the last two tokens.

Everything people read is in Switzer, and the terminal and the commands are in JetBrains Mono. Both
come from the Fontshare service, like the fonts of the mlx-atomistic page.

`assets/mark.svg` is a voice that turns into a cursor. Its edges lie on whole pixels at 16 pixels.
The header has the same drawing, and `assets/touch-icon.png` is a picture of it. Change them
together. `assets/social.jpg` is the first screen at 1200 by 630 pixels.
