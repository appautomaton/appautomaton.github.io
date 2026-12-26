# A wall of posters

App Automaton makes very different things, from molecular dynamics to club music. The
homepage says so at first sight. It is a white wall with one poster for each project, and
no two posters look alike.

## The page stays quiet

All colour and all character belong to the posters. The page itself is white by day and
black by night, set in Uncut Sans, without cards, borders, shadows or labels. One sentence
at the top says what the workshop does. It starts where the second poster starts.

## Six posters lead

The first screen holds six posters from edge to edge. Each is made from something its
project produced, in a medium that suits it: a simulated protein as polished beads, a
finished song as knitted wool, four voices as a risograph print, a garden in ink and
watercolour, a verified paper in letterpress, office documents cut from paper. Each name is
set in its own typeface.

The poster that the visitor looks at takes room from the others and comes alive. The canvas
has the grown size from the start, so growing only uncovers more of the picture and nothing
is drawn again for it.

When a visitor opens a poster, it grows into the page of its project and shrinks back on the
way home. A page takes part when it has `@view-transition{navigation:auto}` and gives its first
screen the name `poster` for that moment. The document-SKILLs page shows how.

## The others are made automatically

Below them, every other project shows a public model in one of seventeen media, such as
engraving, neon, stained glass, linocut, mosaic or gouache. `site/artwork.json` assigns them. A new
project gets a spare model and the medium that is used least, and keeps both. Pale, bright
and deep posters take turns on the wall. A few posters are twice as wide, just enough to
fill the last row for any number of projects.

Then a plain catalog lists every project by field, with its description and its source.

## Drawing costs nothing at rest

A poster is drawn once, when it comes near the screen. After that it is drawn again only while
it moves. A moving poster gets thirty pictures a second on any screen, while the page around it moves
and scrolls at the full rate of the screen. A poster out of sight waits. The six lead posters settle in after the page opens. On a touch screen, the poster
in the middle of the screen moves for a few seconds. The small posters share one WebGL
context. A canvas never holds more than 2.8 million pixels.

Colours vary a little with each visit. Day and night are two editions with their own
palettes, not an inversion. The page follows the device until the visitor chooses.

The motion control and the reduced-motion setting keep every poster still. The six lead
posters have a still picture in the HTML, under the canvas. It shows until the browser can
draw, it stays where WebGL is missing, and search engines can find it. The other posters are
then a field of their own colour with their name and their link.

`site/assets/social.jpg` is the wall at 1200 by 630 pixels, without the header. Take it again when
a lead poster changes.

## Review

Look at phone, tablet, laptop and wide layouts in both editions. Hover over each lead poster,
and reach each with the keyboard. In all three crops the name has to stay clear of the
picture. Check that nothing is drawn while nothing moves. Measure the public deployment
as well, not only the local preview.
