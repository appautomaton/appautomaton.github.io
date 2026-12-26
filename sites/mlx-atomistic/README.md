# MLX Atomistic website

Public address: `https://appautomaton.com/mlx-atomistic/`. GitHub builds this
site. Nobody needs to install packages or build it on their own machine.

## Who owns what

| Change | Where |
| --- | --- |
| Code, docstrings, guides and benchmark reports | [`appautomaton/mlx-atomistic`](https://github.com/appautomaton/mlx-atomistic) |
| Homepage, layout, navigation, styles and page routes | This folder |

| Path | Purpose |
| --- | --- |
| `site/public/index.html`, `site/public/home/` | The homepage. Plain HTML, CSS and JavaScript |
| `site/` | Astro and Starlight template for the guides and the API reference |
| `making/` | Script that takes the shapes on the homepage from finished calculations |
| `scripts/` | Render the guides and docstrings, and check the finished build |
| `source.json` | Project, the first commit to build, and which build to publish |
| `public/` | Files used before the first release, and by a local build |

## Refresh the published site

GitHub refreshes the site on a schedule, on odd days of the month after 05:17 UTC.
It often starts such a run several hours late.
After a month that ends on an odd day, the next run follows one day later. To
refresh now, run this from any folder:

```sh
gh workflow run mlx-atomistic.yml --repo appautomaton/appautomaton.github.io --ref main -f mode=refresh
```

The [`Build MLX Atomistic`](../../.github/workflows/mlx-atomistic.yml) workflow then:

1. Takes the newest project commit on `main` whose own CI passed after a push. It
   never goes back to an older commit than the published one. Add
   `-f commit=<full SHA>` to ask for one, under the same conditions.
2. Renders the guides and docstrings. When neither they nor the template changed,
   it stops here and installs no packages. A template change alone is enough for a
   new build.
3. Builds the site, and checks it together with every other site. A page that the
   published site has can leave only when a redirect replaces it.
4. Saves the build as a prerelease of this repository, then deploys the website.

A refresh publishes without a review, so every check above has to pass. When one
fails, the published site stays as it is. The scheduled run still deploys the
other sites and the catalog with the last released build, and shows as failed.

When a build was released but its deployment failed, run the `Deploy to GitHub
Pages` workflow. Every deployment uses the newest release.

After publication, `.well-known/publisher.json` on the site names the project
commit under `source.commit`.

## Go back or pause

Set `release` in `source.json` to the tag of an earlier build and merge that
change. The deployment that follows publishes that build. It stays until the value
is `newest` again, and nothing is deleted. `none` publishes the files in `public/`.

The schedule makes no new build while one is held. A refresh by hand does, and that
build goes live once the value is `newest` again.

## Change the homepage

Serve the folder and edit the files. This needs no packages and no build, and it
writes nothing to the disk:

```sh
python3 -m http.server --directory sites/mlx-atomistic/site/public 8797
# http://127.0.0.1:8797/
```

`home/colours.js` holds the colour sets. A visit draws one, and the guides keep it.
`home/water.js` draws the molecules and stops when they come to rest. The numbers in
the two tables are copied by hand from the
[MD](https://appautomaton.com/mlx-atomistic/benchmarks/md-performance-decisions-m5max/)
and [DFT](https://appautomaton.com/mlx-atomistic/benchmarks/dft-material-validation/)
ledgers. A refresh does not update them. The structured data in `index.html` repeats
`site/src/seo.mjs`, so change both together.

## Preview a change to the template

A pull request that changes this folder builds the published project commit with
the changed template. It only reads. To preview another commit on the project's
`main`, start the workflow with `-f mode=preview -f commit=<full SHA>`.

Download the result and serve it. This needs Node 24 and no packages:

```sh
rm -rf dist
gh run download <run-id> --name mlx-atomistic-preview --dir dist
node tooling/serve.mjs
# http://127.0.0.1:8748/mlx-atomistic/
```

A merged template change goes live with the next refresh.

## What the build reads

From the project it reads `docs/`, `src/mlx_atomistic/`, `pyproject.toml`,
`uv.lock` and `.python-version`. It needs a full checkout, because guides link to
other files in the repository and a missing target stops the build.

A guide in `docs/` is published without a change here. Names that start with
`dft-` go to Density Functional Theory, names that start with `md-` go to
Molecular Mechanics, and the rest go to Project. `scripts/sync_site_docs.py`
lists the exceptions.

Add a redirect under `site/public/`, as `dft/dft-roadmap/` does. It has to lead to
a current page on `appautomaton.com`, and later builds keep it.
