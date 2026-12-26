# Posters

The homepage is a wall of posters, one for each project. Six lead the wall. Each of
those is a work of its own: its own medium, its own palette, its own typeface, made from
something the project really produced. The other posters come from `media.js`, which
draws a CC0 model in one of its media.

No two posters may look alike. That is the point of the wall.

## A lead poster is one module

`site/assets/posters/<name>.js`, with its data next to it as `<name>.<something>`.
No packages, no build step, no requests to other hosts.

```js
// How the page sets the name of the project over the picture.
export const type = {
  family: 'Gambarino',           // a family from fontshare.com
  weight: 400,
  size: 1,                       // times the normal size of a name on the wall
  spacing: '-0.02em',
  ink: {day: '#0b1240', night: '#ffffff'},
}

export async function poster({canvas, base, seed}) {
  // canvas: yours alone. Use WebGL 2 or a 2D context.
  // base:   URL of this folder. Load data with new URL('name.bin', base).
  // seed:   0 to 1, drawn once for each visit. Use it to vary the colours a little.
  return {
    size(width, height, density) {},  // CSS pixels and device pixels per CSS pixel
    draw({time, near, x, y, night}) {},
  }
}
```

- `time` counts seconds, only while the poster is alive. It stands still at rest.
- `near` moves from 0 to 1 while the pointer or the keyboard focus is on the poster.
- `x` and `y` follow the pointer from -1 to 1, already smoothed. They are 0 at rest. `y`
  is -1 at the top, as on the screen.
- `night` is `false` for the light page and `true` for the dark one. Each has its own
  palette. They are two editions of one poster, not an inversion.

`draw` with `time` 0 and `near` 0 is the poster as most people see it, so that frame has
to be finished and beautiful. The page calls `draw` again only while something moves.
Everything has to follow from the arguments: no clocks, no frames of your own, no
listeners.

## Room

A poster at rest is about 480 by 390 CSS pixels on a laptop. When the pointer comes near
it grows to about 720 by 470. The canvas has the grown size from the start and is cropped
around its centre. While another poster is grown, only its middle 360 by 310 shows. Put
the subject there. Let the scene run on to all four edges.

On a phone the poster is about 390 by 340 and is not cropped.

The page writes the name and one line of text in the lower left corner, 24 pixels from
the visible edges, about 90 pixels high. Keep that corner calm. Text in the picture must
be part of the artwork, not a caption or a label.

## Limits

- One frame takes less than 4 ms on an Apple laptop at 1640 by 960 pixels.
- The module and its data stay under 120 KB together, compressed.
- Nothing in the first frame waits for a click, a sound or a font.

## Look at it

```sh
python3 -m http.server 8799 --directory sites/home/site/assets
# http://127.0.0.1:8799/posters/view.html?p=<name>
```

`view.html` shows a poster at rest, grown, and on a phone, by day and by night. Add
`&near=1&t=4` to see it alive, `&x=-1&y=.5` to move the pointer and `&seed=.7` for
another visit.

## The still pictures

Next to each module are `<name>.day.webp` and `<name>.night.webp`, 960 by 626 pixels. They
are ordinary images in the HTML, under the canvas. A visitor sees them before the browser can
draw and keeps them where WebGL is missing, and search engines can find them. Click a grown
poster in `view.html` to save its still. Save both again when the poster changes, and describe
the picture under `alt` in `site/artwork.json`.

A script that makes the data of a poster is called `<name>.make.<something>`. It stays in the
repository and is not published.
