# App Automaton websites

Independent websites, maintained in one frontend repository. Each site owns its
appearance and behavior; shared tools build, validate, preview, and publish the
files. Application and library code stays in its original project repository.

## Registered site modules

| Module | Public path | Presentation |
| --- | --- | --- |
| [Home](sites/home/README.md) | `/` | Material gallery and project catalog |
| Agent Designer | `/agent-designer/` | Agent design guide |
| Automaton | `/automaton/` | Portable stage-gated agent harness |
| Document Skills | `/document-SKILLs/` | DOCX, PDF, PPTX, and XLSX skills |
| Docker for Apple Container | `/docker-for-apple-container/` | Docker CLI translator guide |
| LaTeX arXiv Review Harness | `/latex-arxiv-SKILL/` | arXiv paper-review skill landing page |
| Markmaton | `/markmaton/` | CLI output transformation guide |
| [MLX Atomistic](sites/mlx-atomistic/README.md) | `/mlx-atomistic/` | Apple Silicon atomistic simulation site |
| MLX CV | `/mlx-cv/` | Apple Silicon computer vision guide |
| MLX H3 | `/mlx-h3/` | MiniMax H3 video and stereo audio generation guide |
| MLX MiniMax Music 3 | `/mlx-minimax-music3/` | MiniMax Music 3 in pure MLX |
| [MLX Speech](sites/mlx-speech/README.md) | `/mlx-speech/` | Text to speech, voice cloning and transcription on Apple silicon |
| MLX Spatial | `/mlx-spatial/` | Spatial data guide for Apple Silicon |
| [Pi Arcweld](sites/pi-arcweld/README.md) | `/pi-arcweld/` | Typographic welding field guide |
| Presentation | `/presentation/` | Presentation skills landing page |
| [Setloom](sites/setloom/README.md) | `/setloom/` | Woven-thread music production site |
| TNT ASR | `/tnt-asr/` | Terminal voice-to-text for Apple Silicon |

All 17 modules are centrally published. Their public mounts and sitemap sources
are listed in [the site registry](registry/sites.json); none of these project
websites retains a separate publisher.
No application runtime or model weights are included here.

## Develop and review

Use Node 24 or newer. No package installation is required.

Fifteen sites are served as written. GitHub builds the homepage with Node alone,
and builds [MLX Atomistic](sites/mlx-atomistic/README.md) in a separate job
because its documentation needs packages.

```sh
npm run dev
# http://127.0.0.1:8748/
# http://127.0.0.1:8748/agent-designer/
# http://127.0.0.1:8748/automaton/
# http://127.0.0.1:8748/document-SKILLs/
# http://127.0.0.1:8748/docker-for-apple-container/
# http://127.0.0.1:8748/markmaton/
# http://127.0.0.1:8748/presentation/
# http://127.0.0.1:8748/mlx-speech/
# http://127.0.0.1:8748/pi-arcweld/
# http://127.0.0.1:8748/setloom/
# http://127.0.0.1:8748/mlx-cv/
# http://127.0.0.1:8748/mlx-h3/
# http://127.0.0.1:8748/mlx-spatial/
# http://127.0.0.1:8748/latex-arxiv-SKILL/
# http://127.0.0.1:8748/mlx-atomistic/
# http://127.0.0.1:8748/mlx-minimax-music3/
# http://127.0.0.1:8748/tnt-asr/
```

The normal build uses checked-in catalog and sitemap inputs without network
access. After an edit, run `npm run build` and reload. The local server routes
imported project links into the preview while canonical and social metadata
retain their production URLs. Other project links still lead to their live
sites. Directory routes, byte ranges, and real missing-page responses work.
Local responses carry an indexing prohibition. `node tooling/serve.mjs --no-js`
also disables scripts through a response policy.

```sh
npm test
npm run lint
npm run build
npm run check
npm run check:baseline
```

The baseline check compares module output against file hashes from successful
deployment artifacts. It verifies an equivalent import; later intentional
design work can legitimately differ from that historical reference. It does
not play media or run inference. The homepage checkpoint includes the catalog
and presentation registry actually used by the selected deployment.
The Docker for Apple Container site keeps its release version, modification
date, footer, and sitemap date together in its central module. After a validated
runtime release, update those fields and run the Docker site consistency test.

### Preview a static site from source

A static site is served as written, so it needs no build. Many open straight from
their `public/index.html`. A site that loads module scripts or data, or uses
addresses that start at the domain root, needs the local server:

```sh
node tooling/serve.mjs --source
```

Edit a file and reload. The server reads each site's own folder and writes
nothing. MLX Atomistic shows its published files.

The homepage is generated, so its address leads to the live site. To preview it,
run `node scripts/build.mjs && node scripts/serve.mjs` in `sites/home`, which
writes only that folder's `dist/`. The sitemap index, publisher markers, and link
checks also need a build. GitHub runs that build on every pull request.

## Structure and ownership

```text
sites/home/                  Homepage source and existing Node build
sites/agent-designer/public/  Independent static HTML, styles, scripts, and assets
sites/automaton/public/       Independent static HTML, styles, and assets
sites/document-SKILLs/public/ Independent static HTML and sitemap
sites/docker-for-apple-container/public/ Static HTML, styles, scripts, and assets
sites/latex-arxiv-SKILL/public/ Static paper-review landing page and social-card helpers
sites/markmaton/public/       Independent static HTML, styles, scripts, and assets
sites/mlx-atomistic/site/    Astro template for the MLX Atomistic homepage and documentation
sites/mlx-atomistic/public/  Build used until the first released one, with its search index
sites/mlx-cv/public/         Independent static HTML, scripts, assets, and social-card helpers
sites/mlx-h3/public/         Independent static HTML, styles, scripts, and assets
sites/mlx-minimax-music3/public/ MiniMax Music 3 site, styles, and browser script
sites/mlx-spatial/public/    Independent static HTML, social-card helper, and assets
sites/mlx-speech/public/      Independent static HTML, styles, scripts, and assets
sites/pi-arcweld/public/     Independent static HTML, styles, scripts, and assets
sites/presentation/public/   Static presentation-skills landing page
sites/setloom/public/        Woven-thread music production site
sites/tnt-asr/public/       Terminal voice-to-text landing page
registry/sites.json        Mounts, build adapters, sitemap leaves, publishers
registry/baselines.json    Import revisions and deployed artifact hashes
tooling/                   Assembly, validation, refresh, and preview
dist/                       Preview of registered site modules, generated
dist-production/           Registered production modules and discovery, generated
```

There is no shared browser application or global project stylesheet. Follow
each site's design document before changing its presentation. Static modules
do not need a framework or a package manifest. The homepage retains its own
build and discovery regression checks.

## One sitemap entry point

The build generates `/sitemap-index.xml` from the registry, with 17 leaf sitemap
URLs. The root `/robots.txt` points to that index. Existing sitemap addresses,
canonical URLs, and project routes remain valid. The MLX Atomistic sitemap
index is expanded to its leaf sitemap so the root index does not nest indexes.

The published `https://appautomaton.com/sitemap-index.xml` can
be used as the common sitemap submission in the domain's Search Console property.
The local preview is not a production submission, and an index does not establish
that every listed page has been crawled or indexed. See [Google's sitemap-index
documentation](https://developers.google.com/search/docs/crawling-indexing/sitemaps/large-sitemaps).

`npm run sync` explicitly refreshes the GitHub catalog, checks sitemap sources,
flattens indexes, and updates the registry. New eligible websites enter as
external publishers; they do not silently acquire a local module. Failed refresh
or build validation prevents publication and leaves the previous complete
artifact available. Existing site removals or mount changes require review.

## Publication ownership

Pull requests build the aggregate preview and attach it as `website-preview`.
Main, scheduled, and manual runs refresh inputs and take the newest released build
of MLX Atomistic, then upload the complete
validated `dist-production/` artifact to Pages. All 17 registered modules are
centrally owned. Each project's original public path is unchanged, and its
former Pages configuration was retired after artifact and ordinary-route checks.
Cleanup changes remove website-only publishing workflows and redundant static
source while preserving application code, package release workflows, and
technical documentation in their owning repositories.

MLX Atomistic keeps its guides and docstrings in the project repository. Its
template and rendering scripts live here. Every other day GitHub takes the newest
tested project commit, releases a build when the content changed, and deploys the
whole website. [Its guide](sites/mlx-atomistic/README.md) explains how to refresh,
preview, hold, or go back to a build.
Edit other centrally published static site modules here.

The site registry distinguishes `external`, `staged`, and `central` modules.
External modules enter preview only. During an explicit handoff, staging puts a
complete module in the central artifact before its old publisher is retired.
[Routing and rollback](docs/routing.md) records the verified transfer sequence.
A failed build preserves the previous complete output and cannot publish a
partial site.

`release-manifest.json` records the source revision, actual published modules,
and file hashes. Each centrally included project also exposes
`/<project>/.well-known/publisher.json`, identifying its frontend source.

The root [MIT license](LICENSE) covers shared tooling. Imported site licenses and
asset provenance are retained in their modules.
