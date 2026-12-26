# The page of document-SKILLs

`public/` is served as written at https://appautomaton.com/document-SKILLs/ .

The page is a stack of coloured card, one colour for each kind of document. Orange paper is
always the agent: what it changed, wrote or filled in. Day and night are two editions with
the colours of the homepage poster.

## The example files

`public/assets/files/` holds a contract, a workbook, a form and a slide. The skills made or
edited all four. The page repeats what the scripts really did with them: the same tracked
changes, the same recalculation report, the same message when the form refuses an answer.
When one of the files changes, change the page with it.

## The photographs

`make/` puts paper on the table of the homepage poster, hangs the camera above it and takes a
picture with a clear background. Serve a folder in which `make` is this one and `home` is
`sites/home/site/assets`, then open `make/index.html?p=contract&scale=540`. Add `&night` for
the other edition. `make/pack.py` compresses the results. `set.*.webp` is the homepage poster
itself at 1920 by 1080 pixels, and `fibre.webp` is its table without the lamp.

`assets/sheet.js` is the live spreadsheet. It uses the method of the poster and draws only when
a number changes, at most 60 times a second.

## Type

Savate by Max Esnée, Noto Serif SC and Source Serif 4 are under the SIL Open Font License. The
licences are next to the fonts. The two serif files hold only the letters of the contract, so
new words in the contract need new files.

The headings of the Chinese edition are in Dela Gothic One, under the same license.
`title-zh.woff2` holds only the characters of those headings, so a new heading needs a new
file. The font is Japanese and lacks some simplified characters, 查 and 给 among them. Check a
heading before you settle on it.

## The two editions

`public/index.html` is English and `public/zh/index.html` is Chinese. They have the same
sections and share everything in `assets/`. The Chinese was written for its readers and is not
a translation, so when a fact changes, write it anew in both. `assets/page.js` keeps the few
sentences the script says at the top of the file. What the skills print stays in English.

The main address picks the edition. A browser set to Chinese goes to `zh/` and is offered
English. Every other browser stays in English and is not shown that another language exists.
The choice is kept in `aa-language`, which all pages and the homepage share. `zh/` itself never
sends anyone away, because people share that address and search engines need to read it.
