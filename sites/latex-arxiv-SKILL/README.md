# The page of latex-arxiv-SKILL

`public/` is served as written at https://appautomaton.com/latex-arxiv-SKILL/ . The Chinese
edition is in `public/zh/`. It was written for its readers and shares everything in `assets/`.
The README of document-SKILLs explains who sees which edition.

The project shows that an agent can write a complete review paper. So the page shows the paper:
visitors turn its pages, check its references and put their name in the author line, which the
agent left open as "Author Name(s) TBD". The highlighter marks what is open or has changed, and
nothing else is yellow. The rest is ballpoint blue, white paper and black print.

## Where the facts come from

- Both papers, their plans and their to-do lists are in `example/` of the project. The page
  repeats them word for word. The times are `created_at` in the plan and the date in the PDF.
- The first paper lists 53 papers and cites 49 of them. The second lists 81 sources and cites 80.
  70 of the 81 are on arXiv and 11 are web pages. Together that is 118 different arXiv papers.
- On 26 December 2026 all 118 were looked up through the arXiv API. Every first author
  matched. Four papers have a new title now. Compare titles letter by letter, because one of them
  changed only its first word. The page shows both
  titles. One of the 11 web pages was gone. When you check again, change the date on the page.
- Reference 22 of the first paper is the wrong source. The key in `ref.bib` is `chen2020imagegpt`,
  but the entry is a paper about code completion. The page says so on purpose.

## The pictures and the type

`make/pages.py` turns the PDFs into pictures. `assets/sheets.js` turns a page around the staple.
It draws only while a page moves.

`make/layers.py` draws the paper that comes apart. Its text, its citation map, its figures and its
lines of type are taken from the files of the first paper.

`assets/space.js` draws the 118 sources on a spiral, in the order of their dates, and the lines from
a paper to the papers it cites. The links come from Semantic Scholar and OpenAlex, December 2026.
`make/space.py` works out the places and writes `papers.json` and `abstracts.json`. The scene moves
once when it is seen, and after that only while somebody turns it or points at a paper.
`space.day.webp` and `space.night.webp` stand in for it in browsers without WebGL.

`make/mark.py` draws `mark.svg`, the sheet with its corner rolled up.

`assets/opening.js` draws the opening, in which the paper falls onto the desk. It runs once, for a
second and a half, and then removes itself. It does not run for a visitor who has motion switched
off, who comes from the homepage, who follows a link to a section or who goes back in the history.
`stamp` in the same file draws what the page puts on the first sheet: the staple, the name and the
line that leads to it.

The headlines and the name of the author are in Bodoni Moda by Owen Earl. Computer Modern, the
typeface of LaTeX, comes from the same family of modern faces. The two files are cut from the
variable fonts at https://github.com/google/fonts/tree/main/ofl/bodonimoda with fonttools. The
upright one holds the Latin letters of the headlines at weight 430 and keeps the optical size, so
the thin strokes can be set by hand with `font-variation-settings`. The italic one holds Latin-1 and
Latin Extended-A at weight 400 and optical size 28, because visitors write their names with it. Cut
the letters first and fix the axes after that, or fonttools stops with an error.

Words that people have to read are in Uncut Sans, the text font of the homepage, and in the Chinese
font of the system. Code is in the monospaced font of the system, and what comes from a paper is set
in Times like the paper. The Chinese headlines are in Zhuque Fangsong, and `zhuque-headlines.woff2`
holds only their characters, so a new headline needs a new file. All are under the SIL Open Font
License. The licences are next to the fonts.
