// Draws the plants of the delineate poster and prints them as delineate.json.
//
//   git clone --depth 1 https://github.com/appautomaton/delineate /tmp/delineate
//   node delineate.make.ts /tmp/delineate > delineate.json
//
// The plants come from delineate's own garden drawings. Only the iris flower and the insects are
// drawn here. The flower keeps delineate's three falls and three standards, as surfaces in space,
// because the poster shows it far larger than the garden does and turns it towards the pointer.

import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(resolve(process.argv[2] ?? ".") + "/garden/draw/").href;

// The poster inks and paints every outline itself, so the drawings are taken before delineate adds
// its own edges and second glaze, and before it rounds them to half a unit.
const EDITS: [string, string][] = [
  ["Math.round(n * 2) / 2", "Math.round(n * 100) / 100"],
  ["if (deep) out.push", "if (false) out.push"],
  ["if (ink) {", "if (false) {"],
  ['out.push(`<path class="ink thin" d="${line(L)}"/><path class="ink mid" d="${line(R)}"/>`);', ""],
  ["closed(glaze(pts, r))}${h}", "(glaze(pts, r), closed(pts))}${h}"],
];
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (url !== root + "lib.ts") return loaded;
    let source = String(loaded.source);
    for (const [from, to] of EDITS) {
      if (!source.includes(from)) throw new Error(`delineate has changed: lib.ts no longer says ${from}`);
      source = source.replace(from, to);
    }
    return { ...loaded, source };
  },
});

const { rng, rad, quad } = await import(root + "lib.ts");
const { brackenFrond } = await import(root + "woodland.ts");
const { crinumFlower, crinum, thatchgrass, star } = await import(root + "savanna.ts");
const { iris } = await import(root + "eastasian.ts");

type P = number[];
type Item = { kind: string; pig: string; pts: P[]; nv?: number };
const plants: Record<string, { items: Item[]; top: P }> = {};

// ---------------------------------------------------------------------------
// Reading a drawing back from its markup

const TONES: Record<string, string> = {
  "--grass-rust": "rust", "--straw": "straw", "--petal": "white", "--stripe-crinum": "rose", "--anther": "rust", "--flower-gold": "yellow",
};
const PENS = ["hair", "thin", "mid", "thick"];

// The points a path passes through. delineate draws every curve through its points as one spline, so
// the poster can draw the same curve again from the points alone.
function read(d: string) {
  const out: { pts: P[]; shut: boolean }[] = [];
  let pen: P = [0, 0];
  for (const [, cmd, args] of d.matchAll(/([MLCQlZ])([^MLCQlZ]*)/g)) {
    const n = (args.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const path = out.at(-1);
    if (cmd === "M") out.push({ pts: [(pen = n.slice(0, 2))], shut: false });
    else if (cmd === "Z") path!.shut = true;
    else if (cmd === "Q") {
      const at = quad(pen, n.slice(0, 2), n.slice(2));
      path!.pts.push(at(1 / 3), at(2 / 3), (pen = n.slice(2)));
    } else {
      const step = cmd === "C" ? 6 : 2;
      for (let i = step - 2; i < n.length; i += step) path!.pts.push((pen = cmd === "l" ? [pen[0] + n[i], pen[1] + n[i + 1]] : n.slice(i, i + 2)));
    }
  }
  return out;
}

// An outline that starts at the base becomes a ladder: rows of a left and a right point.
function ladder(pts: P[]) {
  const a = pts[0];
  const z = pts.at(-1)!;
  if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 0.02) pts = pts.slice(0, -1);
  const n = pts.length;
  const rows: P[] = [];
  if (n <= 6) for (let i = 0; i <= n / 2; i++) rows.push(pts[i], pts[(n - i) % n]);
  else for (let i = 0; i < n / 2; i++) rows.push(pts[i], pts[n - 1 - i]);
  return rows;
}

function parse(markup: string, leaf: string) {
  const items: Item[] = [];
  for (const [tag, cls, rest] of markup.matchAll(/<path class="([^"]*)"([^>]*)\/>/g)) {
    if (/shine|band|lilac|wool|petal-edge/.test(cls)) continue;
    const token = /--pc:var\((--[\w-]+)\)/.exec(rest)?.[1];
    const d = / d="([^"]*)"/.exec(tag)![1];
    const isWash = cls.startsWith("wash");
    const pen = PENS.find((p) => cls.includes(p)) ?? "hair";
    for (const { pts, shut } of read(d)) {
      if (isWash) items.push({ kind: "sheet", pig: token ? (TONES[token] ?? leaf) : leaf, pts: ladder(pts), nv: 2 });
      else if (!shut && pts.length > 1) items.push({ kind: pen, pig: cls.includes("stripe") ? "rose" : "ink", pts });
    }
  }
  return items;
}

function draw(name: string, leaf: string, seed: number, fn: (o: string[], r: () => number) => unknown, keep: (markup: string) => string = (m) => m) {
  const out: string[] = [];
  fn(out, rng(seed));
  const items = parse(keep(out.join("")), leaf);
  let top: P = [0, 0];
  for (const { pts } of items) for (const p of pts) if (p[1] < top[1]) top = p;
  plants[name] = { items, top };
}
const groups = (m: string) => m.split(/(?=<g )/).filter((g) => g.startsWith("<g "));

// ---------------------------------------------------------------------------
// Plants from delineate

// Iris swords narrow evenly in the garden. Up close they keep their width for two thirds of their
// height and then run to a point.
for (const k of [3, 5, 7, 9]) {
  draw(`sword${k}`, "blade", 10522, (o, r) => iris(o, r, [0, 0]), (m) => groups(m)[k]);
  const { pts } = plants[`sword${k}`].items[0];
  for (let i = 0; i < pts.length; i += 2) {
    const u = i / (pts.length - 2);
    const width = (0.62 + 0.5 * Math.sin(Math.min(1, u * 1.35) * 2.2)) * (1 - u ** 5) ** 0.8 / (1 - u * 0.9);
    const mid = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
    for (const p of [pts[i], pts[i + 1]]) for (const a of [0, 1]) p[a] = mid[a] + (p[a] - mid[a]) * width;
  }
  const at = pts.at(-1)!;
  plants[`sword${k}`].top = at;
}
draw("fern", "leaf", 15708, (o, r) => brackenFrond(o, r, [0, 0], rad(-90), 220, 260));
// Its leaflets come with a line along one side only. The poster rims them itself.
plants.fern.items = plants.fern.items.filter((i) => i.kind === "sheet" || i.pts.length !== 7);
draw("star", "leaf", 5667, (o, r) => star(o, r, [0, 0], 100, 0.8));
draw("lily", "white", 5566, (o, r) => crinumFlower(o, r, [0, 0], rad(-90), 200));
for (const k of [4, 8]) draw(`strap${k}`, "blade", 5566, (o, r) => crinum(o, r, [0, 0]), (m) => groups(m)[k]);
for (const k of [2, 4, 6]) draw(`grass${k}`, "straw", 5465, (o, r) => thatchgrass(o, r, [0, 0]), (m) => groups(m).filter((g) => /data-o/.test(g) && g.includes("ink hair") && g.includes("--grass-rust"))[k]);
for (const k of [4, 8]) {
  const { pts } = plants[`strap${k}`].items[0];
  plants[`strap${k}`].top = pts.at(-1)!;
}

// ---------------------------------------------------------------------------
// The iris, in space: x to the right, y down as on the page, z towards the reader

type Petal = { mid: P[]; half: (u: number) => number; cup: (u: number) => number; ruffle: number; waves: number; at: number; phase: number; pig: string; lean?: number };
const spline = (pts: P[]) => (t: number) => {
  const x = Math.min(0.9999, Math.max(0, t)) * (pts.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const [a, b, c, d] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
  return b.map((_, k) => b[k] + 0.5 * f * (c[k] - a[k] + f * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + f * (3 * (b[k] - c[k]) + d[k] - a[k]))));
};
function petal({ mid, half, cup, ruffle, waves, at, phase, pig, lean = 0 }: Petal, nu = 13, nv = 7): Item {
  const M = spline(mid);
  const pts: P[] = [];
  const [ca, sa] = [Math.cos(rad(at)), Math.sin(rad(at))];
  for (let i = 0; i < nu; i++) {
    const u = 1 - (1 - i / (nu - 1)) ** 1.35;
    const [r, y] = M(u);
    const [r1, y1] = M(u + 0.02);
    const [r0, y0] = M(u - 0.02);
    const len = Math.hypot(r1 - r0, y1 - y0) || 1;
    const [nr, ny] = [-(y1 - y0) / len, (r1 - r0) / len];
    for (let j = 0; j < nv; j++) {
      const v = (j / (nv - 1)) * 2 - 1;
      const w = half(u);
      const wave = ruffle * Math.abs(v) ** 1.6 * Math.sin(u * waves * 6.283 + phase + (v > 0 ? 1.9 : 0)) * Math.min(1, u * 2.2);
      const off = cup(u) * v * v * w + wave;
      const R = r + nr * off;
      const T = v * w + lean * u * u;
      pts.push([(R * ca - T * sa) * 100, -(y + ny * off) * 100, (R * sa + T * ca) * 100]);
    }
  }
  return { kind: "sheet", pig, pts, nv };
}
const bump = (u: number, at: number, w: number) => Math.exp(-(((u - at) / w) ** 2));
const fall = (mid: P[], at: number, phase: number): Petal => ({
  mid, at, phase, pig: "fall", ruffle: 0.075, waves: 3.1,
  half: (u) => (0.075 + 0.05 * u + 0.36 * bump(u, 0.72, 0.25)) * Math.sqrt(Math.max(0, 1 - u ** 7)),
  cup: (u) => 0.55 * (1 - u * 2.1),
});
const standard = (mid: P[], at: number, phase: number): Petal => ({
  mid, at, phase, pig: "standard", ruffle: 0.06, waves: 2.2,
  half: (u) => (0.05 + 0.24 * bump(u, 0.62, 0.3)) * Math.sqrt(Math.max(0, 1 - u ** 8)),
  cup: (u) => 0.5 - 0.7 * u,
});
const arm = (at: number, k: number): Petal => ({
  mid: [[0.02, 0.02], [0.14, 0.15], [0.3, 0.23 * k], [0.44, 0.23 * k], [0.52, 0.36 * k]], at, phase: 1, pig: "arm", ruffle: 0.03, waves: 1.5,
  half: (u) => (0.06 + 0.07 * bump(u, 0.8, 0.3)) * Math.sqrt(Math.max(0, 1 - u ** 10)),
  cup: () => -0.6,
});
const DROOP = [[0.02, 0], [0.2, 0.13], [0.42, 0.18], [0.65, 0.09], [0.84, -0.17], [0.94, -0.5], [0.95, -0.82], [0.87, -1.08]];
const RAISED = [[0.02, 0], [0.16, 0.18], [0.33, 0.37], [0.52, 0.5], [0.72, 0.52], [0.9, 0.4], [1, 0.18], [1, -0.06]];
const UP = [[0.03, 0.02], [0.12, 0.3], [0.24, 0.62], [0.27, 0.95], [0.17, 1.24]];
const TIGHT = [[0.03, 0.02], [0.07, 0.32], [0.11, 0.66], [0.09, 1], [0.03, 1.28]];
const flower = (f: P[], s: P[], k: number) => [
  ...[90, 210, 330].map((a, i) => petal(fall(f, a, i * 2.1 + 0.4))),
  ...[30, 150, 270].map((a, i) => petal(standard(s, a, i * 1.7 + 1.1))),
  ...[90, 210, 330].map((a) => petal(arm(a, k), 7, 5)),
];
plants.iris = { items: flower(DROOP, UP, 1), top: [0, 0] };
plants.irisUp = { items: flower(RAISED, TIGHT, 1.3), top: [0, 0] };

// ---------------------------------------------------------------------------
// Two insects. Each wing is two edges running from the body to its tip.

const wing = (pig: string, lead: P[], trail: P[], move: (p: P) => P = (p) => p): Item => ({ kind: "sheet", pig, nv: 2, pts: lead.flatMap((p, i) => [move(p), move(trail[i])]) });
const body = (line: P[], half: number[]): Item => ({ kind: "sheet", pig: "rust", nv: 2, pts: line.flatMap(([x, y], i) => [[x, y - half[i]], [x, y + half[i]]]) });

// A brimstone about to land, seen from the side.
{
  const fore: [P[], P[]] = [[[-7, 0], [-12, -12], [-12, -25], [-5, -37], [9, -45]], [[-2, 1], [4, -7], [9, -18], [11, -30], [9, -45]]];
  const hind: [P[], P[]] = [[[-4, 1], [5, -7], [16, -14], [27, -14], [34, -4]], [[-3, 3], [3, 9], [12, 14], [23, 12], [34, -4]]];
  const far = ([x, y]: P) => [x * 0.86 - y * 0.42 - 3, y * 0.88 + x * 0.12 - 1];
  plants.butterfly = {
    top: [0, -45],
    items: [
      wing("yellow", ...hind, far), wing("yellow", ...fore, far),
      body([[-17, -1], [-13, 0], [-6, 2], [4, 6], [14, 11]], [0.4, 1.9, 2.3, 1.7, 0.4]),
      wing("yellow", ...hind), wing("yellow", ...fore),
      { kind: "thin", pig: "ink", pts: [[-16, -2], [-22, -9], [-27, -18]] },
      { kind: "thin", pig: "ink", pts: [[-16, -2], [-24, -7], [-31, -14]] },
    ],
  };
}

// A hawk-moth from above, after the one in delineate's Zoom (scene 6), its wings swept back in flight.
{
  const wings = [-1, 1].flatMap((k) => {
    const side = ([x, y]: P) => [x * k, y];
    return [
      wing("rose", [[3, 2], [12, 7], [22, 13], [31, 21]], [[3, 10], [9, 20], [18, 27], [31, 21]], side),
      wing("arm", [[2, -9], [13, -13], [28, -10], [43, 0], [56, 14]], [[3, 4], [14, 9], [27, 14], [40, 17], [56, 14]], side),
    ];
  });
  const lines = [-1, 1].flatMap((k) => [
    [[1.5, -15], [8, -23], [18, -27]],
    [[24, -11], [27, -2], [24, 5], [26, 13]],
    [[34, -6], [38, 3], [35, 10], [37, 16]],
  ].map((pts): Item => ({ kind: "thin", pig: "ink", pts: pts.map(([x, y]) => [x * k, y]) })));
  const bands = [9, 14, 19, 24].map((y): Item => ({ kind: "thin", pig: "ink", pts: [[-4.6 + y * 0.1, y], [0, y + 1.6], [4.6 - y * 0.1, y]] }));
  const trunk = [[0.8, -18], [3.8, -13], [5, -6], [5.4, 2], [4.6, 11], [3.2, 21], [0.4, 32]].flatMap(([w, y]) => [[-w, y], [w, y]]);
  plants.moth = { top: [0, -27], items: [...wings, ...lines, { kind: "sheet", pig: "rust", nv: 2, pts: trunk }, ...bands] };
}

// ---------------------------------------------------------------------------
// Print. Each item is [kind, pigment, points in a row, points...], in tenths of a unit, every number
// the step from the point before.

const KINDS = ["sheet", ...PENS];
const PIGMENTS = ["ink", "leaf", "blade", "young", "fall", "standard", "arm", "blue", "yellow", "straw", "rust", "white", "rose"];
const print = Object.fromEntries(
  Object.entries(plants).map(([name, { items, top }]) => [
    name,
    {
      top: top.slice(0, 2).map((n) => Math.round(n * 10) / 10),
      items: items.map(({ kind, pig, pts, nv = 1 }) => {
        const dim = pts[0].length;
        const last = new Array(dim).fill(0);
        const steps = pts.flatMap((p) => p.map((n, k) => {
          const v = Math.round(n * 10);
          const step = v - last[k];
          last[k] = v;
          return step;
        }));
        return [KINDS.indexOf(kind), PIGMENTS.indexOf(pig), nv, dim, ...steps];
      }),
    },
  ]),
);
console.log(JSON.stringify(print));
