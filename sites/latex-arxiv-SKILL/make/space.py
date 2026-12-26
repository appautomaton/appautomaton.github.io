"""Makes the data of the scene in which every source hangs on one spiral through time.

    python make/space.py <folder with wall.json, refs.json and graph/> <assets folder> [<folder for the list>]

It writes papers.json with the sources, their places and who cites whom, abstracts.json for the page that is
looked at closely, and the list of all titles as titles.html. The result is the same on every run.

graph/ holds the raw answers of two public services. Semantic Scholar has the reference lists of 115
sources. OpenAlex has the other three. A link counts when the arXiv id or the exact title is the same.

The still pictures are the scene itself. In the browser, space() returns seek(), and seek(20) draws the
finished picture and returns its canvas. space.review.webp is page 1 of the second paper.
"""
import json
import re
import sys
from functools import cache
from html import escape, unescape
from math import cos, exp, pi, sin
from pathlib import Path

# The spiral. It grows like a shell, by the same ratio from one source to the next. EVEN takes some of
# that growth back, so that the oldest sources do not get too small.
LENGTH, NARROW, WIDE, EVEN = 8.2, .5, 3.5, .45
SMALL, LARGE, GAP = .13, .3, 1.5
# The places of the two papers that the agent wrote, in the mouth of the spiral.
REVIEWS = (
    ("papers/text-to-image.pdf", "Modern Text-to-Image Generation (2020–2025): Diffusion Transformers, Token Models, and Controllable Synthesis", (-.3, .5, .8), .6),
    ("papers/video-and-4d-scenes.pdf", "Spatiotemporal Generative Models for Video and 4D Scenes: Architectures, Control, and Evaluation", (.62, -.32, 1.05), .6),
)


def plain(title):
    return re.sub(r"[^a-z0-9]", "", (title or "").lower())


def tidy(text):
    """Titles and abstracts without the leftovers of HTML and TeX."""
    text = unescape(unescape(text or "")).replace("$α$", "α")
    text = re.sub(r"\\(?:emph|textit|textbf|text|url)\{([^}]*)\}", r"\1", text)
    for code, sign in {r"\\'\{?e\}?": "é", r"\\times": "×", r"\\sim": "~", r"\\theta": "θ", r"\\phi": "φ", r"\\aka": "a.k.a."}.items():
        text = re.sub(code + r"\b" if code[-1].isalpha() else code, sign, text)
    return re.sub(r"\s+", " ", re.sub(r"[\\$]|\^(?=\d)", "", text)).strip()


class Sources:
    """The 118 sources in the order of their dates, and the links between them."""

    def __init__(self, folder):
        load = lambda name: json.loads((folder / name).read_text())
        self.wall, refs = load("wall.json"), load("refs.json")
        self.found = {r["arxiv"]: r["found"] for side in "ab" for r in refs[side] if r.get("arxiv")}
        self.sides = [{r["arxiv"] for r in refs[side] if r.get("arxiv")} for side in "ab"]
        self.title = {row[0]: tidy(row[1]) for row in self.wall}
        self.now = {row[0]: tidy(row[2]) for row in self.wall if row[2]}
        self.ids = sorted(self.title, key=lambda i: (self.date(i), i))
        self.graph = {**load("graph/semantic-scholar.json"), **load("graph/openalex.json")}
        rank, known = {i: k for k, i in enumerate(self.ids)}, {plain(t): i for names in (self.title, self.now) for i, t in names.items()}
        self.cites = []
        for i in self.ids:
            listed = [r for r in self.graph[i]["references"] or [] if r]
            same = {(r.get("externalIds") or {}).get("ArXiv") for r in listed} | {known.get(plain(r.get("title"))) for r in listed}
            self.cites.append(sorted(rank[j] for j in same if j in rank and j != i))
        self.bare = [i for i in self.ids if not self.graph[i]["references"]]

    def date(self, i):
        return self.found[i]["published"]

    def skeleton(self):
        """Only the links that no chain of other links replaces. They show how the work builds up."""
        older = [[j for j in row if j < i] for i, row in enumerate(self.cites)]

        @cache
        def reach(i):
            return frozenset(older[i]).union(*(reach(j) for j in older[i]))

        return [[j for j in row if not any(j in reach(k) for k in row if k != j)] for row in older]


def days(date):
    y, m, d = map(int, date.split("-"))
    return y * 365.25 + (m - 1) * 30.44 + d


def spiral(dates):
    """One place for each source. Half of the way along the axis is the date and half is the order."""
    n, first, last = len(dates), days(dates[0]), days("2025-12-31")
    way = [.5 * (days(d) - first) / (last - first) + .5 * k / (n - 1) for k, d in enumerate(dates)]
    # Months without a paper would leave kinks in the line, so the way is smoothed.
    def smooth(k):
        near = [(exp(-((j - k) / 4) ** 2), way[min(max(j, 0), n - 1)] + (min(j, 0) + max(j - n + 1, 0)) / n) for j in range(k - 12, k + 13)]
        return sum(a * w for a, w in near) / sum(a for a, _ in near)
    angle, places = 0, []
    for k in range(n):
        u = k / (n - 1)
        r = (1 - EVEN) * NARROW * (WIDE / NARROW) ** u + EVEN * (NARROW + (WIDE - NARROW) * u)
        size = SMALL + (LARGE - SMALL) * (r - NARROW) / (WIDE - NARROW)
        places.append((angle, r, LENGTH * (smooth(k) - 1), size))
        angle += GAP * size / r
    turn = places[-1][0] + .3 * pi
    return [(r * cos(a - turn), r * sin(a - turn), z, size) for a, r, z, size in places], places[-1][0] / 2 / pi


def main(folder, assets, lists=None):
    s = Sources(folder)
    places, turns = spiral([s.date(i) for i in s.ids])
    whole = lambda values: [round(v * 1000) for v in values]
    papers = [[i, s.title[i], tidy(s.found[i]["authors"][0]), s.date(i), sum(1 << k for k in (0, 1) if i in s.sides[k]), *whole(p), *([s.now[i]] if i in s.now else [])] for i, p in zip(s.ids, places)]
    papers += [[file, title, "", "2025-12", 0, *whole((*at, size))] for file, title, at, size in REVIEWS]
    main_links = s.skeleton()
    links = [[row, [j for j in s.cites[i] if j not in row]] for i, row in enumerate(main_links)]
    dump = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    (assets / "papers.json").write_text(dump({"papers": papers, "links": links}))
    (assets / "abstracts.json").write_text(dump([tidy(s.graph[i].get("abstract"))[:1500] for i in s.ids]))
    if lists:
        item = lambda i, k: f'    <li><a href="https://arxiv.org/abs/{i}" id="r{k}">' + (f"<mark>{escape(s.title[i], False)}</mark></a> <i>Now called {escape(s.now[i], False)}</i>" if i in s.now else f"{escape(s.title[i], False)}</a>")
        # The numbers of the first paper stay as anchors. Sources of only the second paper get none.
        (lists / "titles.html").write_text("\n".join(item(row[0], row[3]) if row[3] else item(row[0], 0).replace(' id="r0"', "") for row in s.wall) + "\n")
    print(f"{len(s.ids)} sources, {sum(map(len, s.cites))} links, {sum(map(len, main_links))} of them in the skeleton, {len(s.bare)} without a reference list, {turns:.1f} turns")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
