# The page of tnt-asr

`public/` is served as written at https://appautomaton.com/tnt-asr/ .

The colours are the ones TNT uses for its own states: mint when it is ready, orange while it
records, ochre while it writes. The first screen is plain text and works without scripts.
`assets/app.js` adds the take. It draws 30 pictures a second while a take runs and nothing at
rest. The page presses its own key once, 1.5 seconds after it opens.

The page never uses the microphone. When each word appears is an illustration, estimated from
two settings on the master branch: R2T2 works through 640 ms of sound at a time and holds back
the last two tokens. When those settings change in the project, change `data-w` on the words of
the sentence and the drawing of the two models. The waveform is drawn too, not recorded.

`assets/mark.svg` is three moments of a voice, in the shape they have in the waveform. The page
carries the same drawing in the header, so that it can move, and `assets/touch-icon.png` is a picture
of it on mint. Change all three together.

`make/fonts.py` builds the three fonts from Geist Pixel Circle and Geist Mono and prints the
drawn waveforms for the style sheet. The four Chinese characters are drawn by hand in that file.
Both families are under the SIL Open Font License, which is next to the fonts.
