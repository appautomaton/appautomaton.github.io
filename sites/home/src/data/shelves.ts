/* The hand-written half of the catalog.

   Facts about each project — whether it exists, what it calls itself, whether
   it publishes a page and when that page was last built — are fetched by
   scripts/sync-catalog.mjs and land in org.generated.ts. This file holds
   the decisions no API can make: which shelf a project belongs on, how wide
   its case sits, and the sentence that introduces it when the repository's
   own one-liner is not the one the catalog wants to say.

   New public repositories with a validated About URL and a working page are
   placed automatically from their name and topics. Entries here override
   their placement or copy. notShown remains an explicit exclusion. */

export type Placement = {
  repo: string
  /** One short line under the name on the wall. Without it the wall uses the first
      sentence of the description. */
  line?: string
  /** Replaces the repository's GitHub description. Omit to use theirs. */
  description?: string
  /** Two short, factual chips. Falls back to the first two GitHub topics. */
  chips?: [string, string]
  /** Layout hint retained for the historical prototypes. */
  span: number
  /** The forms of the name a person or a model would actually type, for
      `alternateName` in the structured data. The repository name stays the
      identifier and keeps `name`, matching `codeRepository`.

      Listed only where a written form is a genuinely different string:
      `mlx cv` does not match `mlx-cv` on a tokenizer that respects the hyphen,
      and neither does `MLX CV`. Single-word names are left out on purpose,
      because `Markmaton` and `markmaton` are the same token to anything that
      matches case-insensitively, and an entry that adds no new string only
      dilutes the ones that do. */
  alsoKnownAs?: string[]
  /** Its page also has a Chinese edition, at `zh/` under the page. */
  chinese?: boolean
  /** Why this project ships without a page of its own. Set it only when that
      is a decision rather than a to-do: an exhibit with no page and no reason
      here reads exactly like one that forgot to publish, and the sync step
      cannot tell them apart either, so it asks about every one of them. */
  noPage?: string
}

export type Shelf = {
  key: string
  letter: string
  label: string
  blurb: string
  items: Placement[]
}

export const shelves: Shelf[] = [
  {
    key: 'skills',
    letter: 'A',
    label: 'Agent skills',
    blurb:
      'Reusable workflows for coding agents, research, documents, presentations, and technical writing.',
    items: [
      {
        repo: 'agent-designer',
        line: 'Skills for agents that work together',
        description:
          'The skills workspace. Issue-driven workflows, an MCP tool catalog, and bridge skills for agent-to-agent delegation with session continuity.',
        chips: ['MCP', 'multi-agent'],
        span: 7,
        alsoKnownAs: ['Agent Designer', 'agent designer'],
      },
      {
        repo: 'document-SKILLs',
        line: 'Word, Excel, PowerPoint and PDF for agents',
        description:
          'docx, xlsx, pptx, and pdf. Extraction, forms, formulas, and tracked changes. Runs on uv with PEP 723, no virtualenv.',
        chips: ['uv', 'PEP 723'],
        span: 5,
        alsoKnownAs: ['Document SKILLs', 'document skills'],
        chinese: true,
      },
      {
        repo: 'presentation',
        line: 'Slide decks, from outline to PowerPoint',
        description:
          'Consulting-quality decks, from strategy storyboarding to pixel-perfect PDF or editable PPTX.',
        chips: ['PDF', 'PPTX'],
        span: 3,
      },
      {
        repo: 'webmaton',
        line: 'Web research that keeps its sources',
        description:
          'Grounded web research. Citations, deterministic HTML-to-Markdown, and persistent sessions over Playwright, nodriver, and Chrome DevTools.',
        chips: ['Playwright', 'CDP'],
        span: 3,
        noPage:
          'five skills cloned and symlinked into place, compared in a README table a page would only repeat',
      },
      {
        repo: 'playwright-skill',
        line: 'Drive a browser, even on Android',
        description:
          'Browser automation that also runs on Android via a Termux launcher patch and headless Chromium.',
        chips: ['Android', 'Termux'],
        span: 3,
        alsoKnownAs: ['Playwright SKILL', 'playwright skill'],
        noPage: 'a SKILL installed by git subtree, documented in SKILL.md where it lands',
      },
      {
        repo: 'latex-arxiv-SKILL',
        line: 'Review papers with every citation checked',
        description:
          'Writes a complete review paper in LaTeX. It plans first, waits for your approval, and opens every source before it cites it.',
        chips: ['arXiv', 'IEEEtran'],
        span: 3,
        /* Its README is titled `arXiv Review Paper Harness`, which shares
           no substring with the repository name. Carrying that here is what
           lets the two records resolve to one project. */
        alsoKnownAs: ['LaTeX arXiv SKILL', 'latex arxiv skill', 'arXiv Review Paper Harness'],
        chinese: true,
      },
    ],
  },
  {
    key: 'harnesses',
    letter: 'B',
    label: 'Working systems',
    blurb:
      'Interfaces and working structures for agent execution, context, data conversion, and local development.',
    items: [
      {
        repo: 'plexmaton',
        line: 'A coding agent in your terminal',
        description: 'AI coding in your terminal, with model and skill choice, tool review, and resumable conversations.',
        chips: ['terminal', 'coding agents'],
        span: 4,
      },
      {
        repo: 'automaton',
        line: 'Plan, review, build and check in stages',
        description:
          'A stage-gated harness. Frame, plan, review, execute, verify, resume. Installs as plain markdown.',
        chips: ['stage gates', 'markdown'],
        span: 5,
      },
      {
        repo: 'openclaw-monorepo',
        line: 'An OpenClaw workspace, ready to configure',
        description:
          'A repo-local OpenClaw workspace with JSON5 config, plugins, and Docker sandboxes.',
        chips: ['JSON5', 'Docker'],
        span: 4,
        alsoKnownAs: ['OpenClaw monorepo', 'openclaw monorepo'],
        noPage: 'a workspace to clone and configure, not a tool to read about',
      },
      {
        repo: 'markmaton',
        line: 'Clean Markdown from any web page',
        description:
          'HTML to Markdown for agent pipelines. A Go parser core wrapped in a Python CLI and API, on PyPI.',
        chips: ['Go', 'PyPI'],
        span: 4,
      },
      {
        repo: 'docker-for-apple-container',
        line: 'Docker commands for Apple containers',
        description:
          'A stateless docker shim over Apple’s native container CLI on macOS, with no Docker Desktop.',
        chips: ['macOS', 'container CLI'],
        span: 4,
        alsoKnownAs: ['Docker for Apple Container', 'docker for apple container'],
      },
      {
        repo: 'pi-arcweld',
        line: 'Local extensions, welded to a pinned Pi',
        description:
          'A curated local layer welded to pinned upstream Pi. Extensions, system guidance, and MCP tooling join along one auditable seam, over a reproducible runtime.',
        chips: ['MCP', 'pinned upstream'],
        span: 4,
        alsoKnownAs: ['Pi Arcweld', 'pi arcweld'],
      },
    ],
  },
  {
    key: 'mlx',
    letter: 'C',
    label: 'Local intelligence',
    blurb:
      'Models and runtimes for speech, vision, video, 3D, forecasting, and scientific work on Apple silicon.',
    items: [
      {
        repo: 'mlx-speech',
        line: 'Speech and voices on your Mac',
        description:
          'Speech synthesis, voice cloning, dialogue, sound effects, and recognition, MLX-native on the Apple GPU.',
        chips: ['TTS', 'ASR'],
        span: 8,
        alsoKnownAs: ['MLX Speech', 'mlx speech'],
      },
      {
        repo: 'tnt-asr',
        line: 'Talk, and your terminal types',
        description:
          'Confucius4-R2T2 transcribes speech as you talk, right in your Mac’s terminal.',
        chips: ['Confucius4-R2T2', 'Qwen3-ASR'],
        span: 4,
        alsoKnownAs: ['TNT ASR', 'tnt asr', 'TNT'],
      },
      {
        repo: 'ltx-video-mlx',
        line: 'Text to video with sound, on your Mac',
        description:
          'Text- and image-to-video with synchronized audio on LTX-2.3 22B. On-device LoRA fine-tuning.',
        chips: ['LTX-2.3 22B', 'LoRA'],
        span: 4,
        alsoKnownAs: ['LTX Video MLX', 'ltx video mlx'],
        noPage: 'driven from a checkout, with docs/ travelling beside the code that needs it',
      },
      {
        repo: 'mlx-cv',
        line: 'Find, outline and measure what you see',
        description:
          'Open-vocabulary grounding, detection, depth and camera geometry, segmentation, and video tracking in pure MLX. Every model is checked against its upstream reference before it ships.',
        chips: ['SAM 3', 'boxes + masks + depth'],
        span: 4,
        alsoKnownAs: ['MLX CV', 'mlx cv'],
      },
      {
        repo: 'mlx-spatial',
        line: 'Turn photos into 3D on your Mac',
        description:
          '3D and spatial inference on device with SAM 3D Objects, TRELLIS.2, WorldMirror, and MapAnything.',
        chips: ['TRELLIS.2', '3D'],
        span: 4,
        alsoKnownAs: ['MLX Spatial', 'mlx spatial'],
      },
      {
        repo: 'mlx-atomistic',
        line: 'Simulate molecules on your Mac',
        description:
          'Atomistic simulation on Apple silicon. A DFT and molecular-dynamics runtime on MLX and Metal, running on the GPU the Mac already has.',
        chips: ['DFT + MD', 'Metal'],
        span: 4,
        alsoKnownAs: ['MLX Atomistic', 'mlx atomistic'],
      },
      {
        repo: 'mlx-minimax-music3',
        line: 'Songs from lyrics and a short description',
        description:
          'MiniMax Music 3 in pure MLX. Lyrics and a structured caption to 44.1 kHz stereo, with phase-scoped model residency and no PyTorch at runtime.',
        chips: ['flow matching', '44.1 kHz'],
        span: 8,
        alsoKnownAs: ['MLX MiniMax Music 3', 'mlx minimax music 3'],
      },
      {
        repo: 'mlx-h3',
        line: 'Video and sound, made together',
        description:
          'MiniMax-H3 text to video and stereo audio, denoised together in one packed sequence. Phase-scoped model residency, no PyTorch at runtime.',
        chips: ['MiniMax-H3', 'video + audio'],
        span: 12,
        alsoKnownAs: ['MLX H3', 'mlx h3'],
      },
      {
        repo: 'mlx-timesfm',
        line: 'Forecasts for any series of numbers',
        description:
          'TimesFM 3.0 time-series forecasting on Apple silicon, with univariate and multivariate forecasts in pure MLX. Model weights have separate usage terms.',
        chips: ['TimesFM 3.0', 'forecasting'],
        span: 12,
        alsoKnownAs: ['MLX TimesFM', 'mlx timesfm'],
        noPage: 'installed from PyPI, with setup, examples, and model terms in the repository README',
      },
    ],
  },
  {
    key: 'creative',
    letter: 'D',
    label: 'Creative practice',
    blurb: 'Music and drawing with an agent. The results stay editable and the taste stays yours.',
    items: [
      {
        repo: 'delineate',
        line: 'Drawings that move when you do',
        chips: ['SVG', 'illustration'],
        span: 12,
      },
      {
        repo: 'setloom',
        line: 'Make club music by ear, with a coding agent',
        description:
          'Producer-first co-production for club music. Musical intent into editable tracks, stems, renders, and listening notes, with the human keeping the taste gate.',
        chips: ['club music', 'stems'],
        span: 12,
      },
    ],
  },
]

/* Public repositories that belong to the org but not on the shelves. The
   reason is the point: an entry here is a decision someone made, which is
   what separates it from a project that was simply forgotten. */
export const notShown: Record<string, string> = {
  '.github': 'org profile, not a project',
  'homebrew-tap': 'a distribution channel for tools listed elsewhere',
  'code-cli-tunnel': 'an internal bootstrap script, outside the four shelves',
  'comfyui-monorepo': 'a vendored third-party workspace, not our engineering',
  'digital-human': 'an exploratory workspace, not released as a tool',
  userscripts: 'browser conveniences, unrelated to the agent work',
  'v0-chat-2api': 'a local proxy for a third-party product',
}
