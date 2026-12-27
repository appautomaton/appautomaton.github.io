# The page of mlx-speech

`public/` is served as written at https://appautomaton.com/mlx-speech/ . There is no build step and
no package. [DESIGN.md](DESIGN.md) says what the page should look like and why.

The library itself, its model guides and its examples are in
[appautomaton/mlx-speech](https://github.com/appautomaton/mlx-speech). When the library changes, the
fifteen models, their links and the three examples in `public/index.html` have to follow.
`tooling/model-catalog.test.mjs` checks the models.

[The notes on the files](public/README.md) explain the recording, the picture and how to make the
images again.
