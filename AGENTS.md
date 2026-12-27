# App Automaton websites

This repository builds and publishes the homepage and registered independent
project websites. Each module under `sites/` owns its visual identity, content, fonts,
assets, styles, scripts, and build inputs. Keep application and library code in
the original project repositories. Do not introduce a shared page shell or
global project styles. Homepage guidance is in `sites/home/AGENTS.md`.

- Every site is one of two kinds. Most are served as written: the browser opens
  the files in `public/`, and nothing builds them. The rest are built by GitHub,
  and nobody needs to build them locally. Prefer the first kind. A site that needs
  packages installs them only in its own build job, which cannot write or publish,
  so they cannot stop the other sites from publishing.
- Read `registry/sites.json` before changing routes. It records public mounts,
  current publishers, sitemap leaves, and imported modules.
- Publication ownership is explicit in `registry/sites.json`. `external` modules
  enter preview only; `staged` modules also enter the production artifact while
  their previous publisher remains active; `central` modules are served here.
  Use `staged` only during `publisher-handoff`. The routing and restoration
  sequence is documented in `docs/routing.md`.
  Pages always uploads the validated `dist-production/` artifact.
- Build with Node 24 and the standard library. `npm run build` is offline.
  `npm run sync` explicitly refreshes catalog and sitemap inputs. Keep scheduled
  refresh, durable project identities, and failure behavior intact.
- Import from a successful publication, not an arbitrary local branch.
  `registry/baselines.json` records initial deployed file hashes. Preserve
  provenance and licenses; do not refresh hashes to conceal a mismatch.
- Shared checks cover paths, links, metadata, and assembly. Typography, layout,
  palette, motion, and component choices belong to each site. Preserve imported
  choices during an equivalence migration.
- Keep content in HTML, scrolling native, keyboard controls usable, and motion
  optional. Never autoplay samples or play audio during automated review.
- Run `npm test`, `npm run lint`, and `npm run build` for tooling changes.
  `npm run check:baseline` verifies the initial import. Intentional later design
  changes should document differences from that historical baseline.
- Reuse the existing browser tab for preview. Do not create a browser window
  or tab for review.
- Preview static sites with `node tooling/serve.mjs --source`. It reads their
  source files and writes nothing. Leave whole-website builds to GitHub.
- Write code, comments, and documents in English. Avoid the excluded terms
  `SEO`, `GEO`, and `GO` in commit messages and PR titles or descriptions.
- Keep private plans and account-only observations in the parent App Automaton
  workspace, outside this public repository.

## The look

Every page has its own identity, and all of them meet one bar. The homepage,
`latex-arxiv-SKILL` and `mlx-atomistic` set it. Put a new or changed page next to
them before you publish it, and redo it when it looks weaker.

- Headlines have one distinctive, well drawn typeface. Choose it by rendering
  several candidates in the real page, for example from Fontshare. Avoid novelty
  faces such as dots, pixels or reversed contrast. When the project already has a
  typeface on its homepage poster, start from that one.
- Everything people read is in a plain sans. Monospace is for code.
- An English page shows only English. A visitor understands the headline without
  knowing the project.
- The content has a maximum width and stays in the middle. The ground fills the
  window. Tall windows get no stretched gaps.
- The first picture explains the project without a caption. Cover the text and ask
  what the project does. When nobody could tell, change the picture. In WebGL it
  has form, light and depth.
- A page is short. It says every fact once and has no section that repeats the
  first screen. Two or three screens are enough for most projects.
- The mark is one simple, flat idea that is clear at 16 pixels.
- Look at the page at 390, 1440 and 2560 pixels and at 1314 by 1289, by day and by
  night, at rest and in motion.
