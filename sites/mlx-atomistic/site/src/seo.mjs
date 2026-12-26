// Head tags for every guide and API page. The homepage in public/index.html states the
// same entities in its own head. Change both together.

export const ORIGIN = "https://appautomaton.com";
export const SITE = `${ORIGIN}/mlx-atomistic`;
export const REPO = "https://github.com/appautomaton/mlx-atomistic";
const FONTS =
  "https://api.fontshare.com/v2/css?f%5B0%5D=gambarino@400&f%5B1%5D=switzer@400,500&display=swap";
export const OG_IMAGE = `${SITE}/og.png`;

const DESCRIPTION =
  "Apple Silicon-native alpha atomistic simulation runtime built directly on " +
  "MLX and Metal for molecular dynamics, periodic plane-wave DFT, Torch-free " +
  "ML interatomic potentials (AceFF-2.0 / TensorNet2), and conformational " +
  "sampling. It runs on your Mac GPU with no CUDA, server, or cloud.";

const KEYWORDS = [
  "MLX",
  "Apple Silicon",
  "Metal",
  "molecular dynamics",
  "density functional theory",
  "DFT",
  "ML interatomic potentials",
  "AceFF-2.0",
  "TensorNet2",
  "conformational sampling",
  "Born-Oppenheimer MD",
  "ASE",
  "PME",
  "computational chemistry",
  "atomistic simulation",
  "GPU",
  "Python",
];

// Stable @id fragments connect the entities into one knowledge graph (the
// @graph + @id pattern recommended for 2026: define core entities once,
// reference by @id elsewhere).
// The fragments are not free choices. The catalog at the origin already names
// the organization `#org` and this project `#project`, and an @id that differs
// by one word is a second entity rather than a second mention of the first.
const ORG_ID = `${ORIGIN}/#org`;
const SITE_ID = `${SITE}/#website`;
const SOFTWARE_ID = `${SITE}/#project`;

export const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": ORG_ID,
      name: "App Automaton",
      url: ORIGIN,
      description:
        "Open skills, harnesses, and on-device tools for engineering with AI coding agents.",
    },
    {
      "@type": "WebSite",
      "@id": SITE_ID,
      url: `${SITE}/`,
      name: "mlx-atomistic",
      description: DESCRIPTION,
      inLanguage: "en",
      publisher: { "@id": ORG_ID },
      isPartOf: { "@id": ORG_ID },
    },
    {
      "@type": "SoftwareSourceCode",
      "@id": SOFTWARE_ID,
      name: "mlx-atomistic",
      // The written forms of the same name. `mlx atomistic` does not match
      // `mlx-atomistic` on anything that respects the hyphen.
      alternateName: ["MLX Atomistic", "mlx atomistic"],
      description: DESCRIPTION,
      url: `${SITE}/`,
      codeRepository: REPO,
      programmingLanguage: "Python",
      runtimePlatform: "MLX / Metal",
      operatingSystem: "macOS (Apple Silicon)",
      license: "https://opensource.org/licenses/MIT",
      keywords: KEYWORDS,
      author: { "@id": ORG_ID },
      maintainer: { "@id": ORG_ID },
      isPartOf: { "@id": ORG_ID },
    },
  ],
};

// Default social-card meta shared across pages. Starlight already emits
// og:title/og:description/twitter:title/twitter:description per page; these add
// the image + identity tags it does not set by default.
export const socialHead = [
  { tag: "link", attrs: { rel: "preconnect", href: "https://cdn.fontshare.com", crossorigin: true } },
  { tag: "link", attrs: { rel: "stylesheet", href: FONTS } },
  { tag: "script", attrs: { src: "/mlx-atomistic/home/colours.js" } },
  { tag: "meta", attrs: { property: "og:site_name", content: "mlx-atomistic" } },
  { tag: "meta", attrs: { property: "og:image", content: OG_IMAGE } },
  { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
  { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
  { tag: "meta", attrs: { property: "og:image:alt", content: "A blue protein in open water, beside the words Simulate molecules on your Mac" } },
  { tag: "meta", attrs: { name: "twitter:card", content: "summary_large_image" } },
  { tag: "meta", attrs: { name: "twitter:image", content: OG_IMAGE } },
  { tag: "script", attrs: { type: "application/ld+json" }, content: JSON.stringify(jsonLd) },
];
