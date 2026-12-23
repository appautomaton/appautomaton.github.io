# Setloom website

Public address: `https://appautomaton.com/setloom/`. The page is static and lives in `public/`. Code, tools and
technical documentation stay in the [Setloom repository](https://github.com/appautomaton/setloom).

## What the page is

The page is one song. It is ALTUM, 176 bars long, woven from its own MIDI into a cloth that runs from the top of the
page to the bottom. Three threads spell the name, run down out of the last letter and become the first call of the
song's bell, which plays three notes. The last call has only two. Its third thread leaves the cloth at the foot of
the page, and the visitor pulls it to play the note that is missing.

- **Layout.** `.hang` boxes in `index.html` say where the cloth hangs and which bars it shows there
  (`data-from`, `data-to`). `page.js` joins them up, so moving a box in the CSS is enough to move the cloth.
- **Cloth.** `weave.js` turns the notes into stitches: 192 threads across, one sixteenth note to a row, high notes in
  the middle. `loom.js` draws them with WebGL 2. Nothing is drawn while nothing moves. While the song plays, thirty
  pictures a second are enough, and a graphics card that can't keep up gets fewer pixels until things stand still.
- **Threads.** `mark.js` draws the name and `figures.js` the six pictures of the tools. A thread rings when the
  pointer passes over it.
- **Sound.** Nothing plays until somebody asks. The song and its 38 parts stream from the
  [ALTUM page](https://altum.setloom.pages.dev/), and the page keeps no copy. The eight endings in `assets/ending/` are
  new renders of the last bars with ALTUM's own instruments, one for each note the visitor can choose.
- **Without WebGL** the cloth is painted flat from the same stitches. **With reduced motion** everything is shown
  finished. **Without scripts** the words, the name and the links are all there.

## Where things come from

- **Typefaces.** AppAutomaton Serif and AppAutomaton Sans belong to App Automaton, and neither of the licences below
  covers them. The files here hold only the characters the page uses. The flat and the sharp are drawn in
  `making/fonts.py`.
- **The words of 1843.** Ada Lovelace's notes in *Scientific Memoirs*, volume 3, London 1843, pages 694 and 696, from
  the scan at the [Internet Archive](https://archive.org/details/india.history.resource.53369). The letters are the
  original printing. An ink blot over one word was replaced with the same word from the next line, a second blot with
  a letter from the same line, and a spot was removed. See `making/ada.py`.
- **The six song pictures** are pieces of cloth drawn by the same `loom.js`, each from its own song's notes and by its
  own rule (`making/swatch.html`).
- **The picture in "Give a song its own web page."** is a Show, drawn by the
  [`@appautomaton/setloom`](https://www.npmjs.com/package/@appautomaton/setloom) package. `assets/setloom-visuals.js` is
  its browser build, version 0.2.9, AGPL-3.0-only. It loads only when somebody comes near it.
- **The share card** is the page's own first screen, photographed by `making/card.sh`.

## Changing it

The numbers on the page come from the score, so check them there. ALTUM has 7,891 notes in 32 parts. The bell calls
50 times: 42 calls end on B flat, 4 on C, 1 on A, and bars 73, 75 and 173 are left open. `node making/calls.mjs` counts
them again.

`making/` holds what made the assets and is not published. After a change to `mark.js`, run
`node making/inline.mjs public/index.html` so the name in the HTML matches. `making/tour.mjs` walks through the page in an
invisible Chrome with the sound off and photographs it, and `making/perf.mjs` measures what the page costs while it
loads, rests, scrolls and plays.

Every fact on the page also appears in its JSON-LD or in `llms.txt`. Change them together.

The page no longer matches the first import recorded in `registry/baselines.json`, which is kept as provenance. The code
is under the [AGPL-3.0](LICENSE) and the words are CC BY-SA 4.0.
