# Production assets

## Type and marks

Uncut Sans Regular and Medium by Kasper Nordkvist is self-hosted from
https://github.com/kaspernordkvist/uncut_sans, revision
`b3b42467781e3bd98c68f2d70eba325196e7d9c5`. Its SIL Open Font License is retained
in `fonts/UncutSans-LICENSE.txt`.

The names on the six lead posters load from [Fontshare](https://www.fontshare.com/) under
its [free font license](https://www.fontshare.com/licenses/itf-ffl). The font files are not
stored here. No Google Fonts request is used.

The rounded-square outline and circular core are App Automaton's own mark. Interface
drawings are authored in `scripts/interface.mjs`.

## Public models

`posters/objects/*.bin.gz` are simplified meshes of public models from
[Poly Haven](https://polyhaven.com/models), free for any use under
[CC0](https://polyhaven.com/license). `site/artwork.json` records the title, the artists and
the original page of each. `scripts/pack-objects.py` downloads and packs them. The media in
`posters/media.js` are original. The colophon credits every model on the page.

## Lead posters

The six modules in `posters/` are original. They draw from the projects themselves.

- `atomistic`: a protein in water from an MLX Atomistic simulation, the same file as on that
  project's page.
- `setloom`: the notes of ALTUM, a song made with Setloom.
- `mlx-speech`: syllables, loudness and pitch measured in the four-voice conversation on the MLX
  Speech page by `mlx-speech.make.py`. The megaphone is [Megaphone 01](https://polyhaven.com/a/Megaphone_01) by Ethan
  Simon-Law, CC0.
- `delineate`: plants from Delineate's own drawing code, made by `delineate.make.ts`.
- `latex-arxiv`: letters and positions from a review paper in the examples of latex-arxiv-SKILL,
  packed by `latex-arxiv.make.py`.
- `documents`: shapes cut and folded in code, without outside data.

The share image is a picture of the wall.
