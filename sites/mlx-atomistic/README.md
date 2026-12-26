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
| `site/` | Astro and Starlight template. `src/pages/index.astro` is the homepage |
| `scripts/` | Render the guides and docstrings, and check the finished build |
| `source.json` | Project commit that the build reads |
| `public/` | Published files. The deploy workflow serves these |

## How a build works

The [`Build MLX Atomistic`](../../.github/workflows/mlx-atomistic.yml) workflow
runs on pull requests that change the template, the scripts or `source.json`. It
can also be started by hand with another commit. It checks that the commit is on
the project's main branch, renders the pages, builds the site, and then checks
the whole website with the new files in place. It has read access only and
cannot publish.

From the project it reads `docs/`, `src/mlx_atomistic/`, `pyproject.toml`,
`uv.lock` and `.python-version`. It needs a full checkout, because guides link to
other files in the repository and a missing target stops the build.

A guide in `docs/` is published without a change here. Names that start with
`dft-` go to Density Functional Theory, names that start with `md-` go to
Molecular Mechanics, and the rest go to Project. `scripts/sync_site_docs.py`
lists the exceptions.

## Preview

Download the preview from the workflow run and serve it. This needs Node 24 and
no packages:

```sh
rm -rf dist
gh run download <run-id> --name mlx-atomistic-preview --dir dist
node tooling/serve.mjs
# http://127.0.0.1:8748/mlx-atomistic/
```

## Update the published files

Publishing stays a reviewed pull request that replaces `public/`:

```sh
rm -rf sites/mlx-atomistic/public registry/sites.json
gh run download <run-id> --name mlx-atomistic-snapshot --dir .
```

The download also updates this site's routes and source commit in
`registry/sites.json`. After publication, `.well-known/publisher.json` on the
site names that commit. To go back, revert the pull request.

A page can leave the site only when a redirect replaces it. Add one under
`site/public/`, as `dft/dft-roadmap/` does. The build stops when a listed page
disappears without one.

`registry/sites.json` records the project commit behind the current `public/`, and
`registry/baselines.json` records its first import.
