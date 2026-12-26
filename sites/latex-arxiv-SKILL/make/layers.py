"""Draws the paper taken apart into the six layers that the agent made it from.

    python make/layers.py <folder with a.tex a.bib a.pdf a-plan.md a-issues.csv> <output folder>

It writes layers.en.svg and layers.zh.svg. It needs pdftohtml and pdftocairo from Poppler.

Every mark comes from those files. The plan and the task list are the text of the real files, the
threads are the \\cite commands of the TeX, and the type and the figures sit where the PDF has them.

A page is 6120 by 7920 units, a tenth of a point each. A View turns page units into pixels.
Two views share the same layers: standing sheets for wide windows, lying sheets for phones.
"""
import csv
import re
import subprocess
import sys
from collections import defaultdict
from html import escape, unescape
from math import cos, radians, sin
from pathlib import Path

W, H = 6120, 7920
PAGE = (0, 0, W, H)
THICK = 42
WORDS = {
    "en": (
        "The paper taken apart into six layers: the plan, 21 tasks, 53 sources with 49 cited, four figures and two tables, the text, and the finished paper.",
        (("The plan",), ("21 tasks",), ("53 sources,", "49 cited"), ("Four figures,", "two tables"), ("The text",), ("The paper",)),
    ),
    "zh": (
        "把论文拆成六层：计划、21 项任务、53 篇文献（引用了 49 篇）、四张图和两张表、正文、论文。",
        (("计划",), ("21 项任务",), ("53 篇文献，", "引用了 49 篇"), ("四张图，", "两张表"), ("正文",), ("论文",)),
    ),
}


# ---------------------------------------------------------------- the camera

class View:
    """A parallel projection. x and y run along the page and n points out of it.

    step is the distance between two layers. bow is how far the foot of a sheet lifts off its plane.
    The lift grows with the cube of the way down, so every line of type stays straight.
    """

    def __init__(self, name, yaw, pitch, size, lying, step, bow):
        a, b, k = radians(yaw), radians(pitch), size / 10
        near, up = (sin(a) * k, cos(a) * sin(b) * k), (0, -cos(b) * k)
        self.name, self.lying, self.step, self.bow = name, lying, step, bow
        self.x = (cos(a) * k, -sin(a) * sin(b) * k)
        self.y, self.n = (near, up) if lying else ((0, cos(b) * k), near)
        # One unit out of the page looks the same as this shift along the page.
        det = self.x[0] * self.y[1] - self.x[1] * self.y[0]
        self.slide = ((self.n[0] * self.y[1] - self.n[1] * self.y[0]) / det, (self.x[0] * self.n[1] - self.x[1] * self.n[0]) / det)

    def lift(self, y):
        return self.bow * (y / H) ** 3

    def slope(self, y):
        return 3 * self.bow * y * y / H ** 3

    def at(self, x, y, out=0):
        out += self.lift(y)
        return tuple(self.x[i] * x + self.y[i] * y + self.n[i] * out for i in (0, 1))

    def rail(self, x, y0, y1, out=0):
        """The curve of a line down the page. The lift is a cubic, so one Bezier curve holds it exactly."""
        third = (y1 - y0) / 3
        def handle(y, way):
            p = self.at(x, y, out)
            return tuple(p[i] + way * third * (self.y[i] + self.n[i] * self.slope(y)) for i in (0, 1))
        return "C", [handle(y0, 1), handle(y1, -1), self.at(x, y1, out)]

    def cover(self, box, out):
        """Where a sheet at a distance hides the page below it."""
        dx, dy = (s * out for s in self.slide)
        return box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy


def number(v):
    s = re.sub(r"^(-?)0\.", r"\1.", f"{v:.1f}".removesuffix(".0"))
    return "0" if s == "-0" else s


def join(values):
    """Numbers with only the separators that SVG needs."""
    out = ""
    for v in values:
        s = number(v)
        if out and s[0] != "-" and not (s[0] == "." and "." in re.split(r"[ -]", out)[-1]):
            out += " "
        out += s
    return out


def encode(shapes):
    """Writes shapes as one path with relative steps. The rounding error never adds up."""
    out, x, y = [], 0, 0
    for shape in shapes:
        for letter, points in shape:
            if letter == "Z":
                out.append("z")
                x, y = home
                continue
            steps = [round(v, 1) for p in points for v in (p[0] - x, p[1] - y)]
            out.append(letter.lower() + join(steps))
            x, y = x + steps[-2], y + steps[-1]
            if letter == "M":
                home = x, y
    return "".join(out)


def css(kind):
    """The classes start with l-, so no rule of the page reaches them."""
    return 'class="%s"' % " ".join(f"l-{name}" for name in kind.split())


def inside(box, frame, margin=0):
    return frame[0] + margin <= box[0] and frame[1] + margin <= box[1] and box[2] <= frame[2] - margin and box[3] <= frame[3] - margin


# ---------------------------------------------------------------- one layer

class Layer:
    """Collects the marks of one layer. Marks that the next layer hides are left out."""

    def __init__(self, view, sheets=(PAGE,), above=(PAGE,), pages=1):
        self.view, self.sheets, self.pages = view, sheets, pages
        self.hidden = [view.cover(box, view.step) for box in above]
        self.paths, self.type = defaultdict(list), defaultdict(list)

    def seen(self, box):
        # The margin allows for the bow and for a layer that is lifted.
        return not any(inside(box, frame, 480) for frame in self.hidden)

    def path(self, kind, shape, box):
        if self.seen(box):
            self.paths[kind].append(shape)

    def box(self, kind, x0, y0, x1, y1):
        self.path(kind, outline(self.view, (x0, y0, x1, y1)), (x0, y0, x1, y1))

    def rule(self, kind, x0, y, x1):
        self.path(kind, [("M", [self.view.at(x0, y)]), ("L", [self.view.at(x1, y)])], (x0, y, x1, y))

    def pole(self, kind, x, y0, y1):
        self.path(kind, [("M", [self.view.at(x, y0)]), self.view.rail(x, y0, y1)], (x, y0, x, y1))

    def dot(self, kind, x, y):
        self.path(kind, [("M", [self.view.at(x, y)]), ("L", [self.view.at(x, y)])], (x, y, x, y))

    def write(self, kind, size, x, y, words, width=None, anchor=None):
        w = width or len(words) * size * .5
        left = x - w if anchor == "end" else x
        if not self.seen((left, y - size, left + w, y)):
            return
        lift = self.view.lift(y)
        x, y = x + self.view.slide[0] * lift, y + self.view.slide[1] * lift
        fit = f' textLength="{round(width)}"' if width else ""
        self.type[kind, round(size), anchor].append(f'<text x="{round(x)}" y="{round(y)}"{fit}>{escape(words, quote=False)}</text>')

    def shade(self, above):
        """The flat shadow of the next layer. The light comes from beside the eye."""
        dx, dy = (260, 260) if self.view.lying else (-420, 200)
        for a in self.sheets:
            for b in above:
                b = self.view.cover(b, self.view.step)
                x0, y0, x1, y1 = max(a[0], b[0] + dx), max(a[1], b[1] + dy), min(a[2], b[2] + dx), min(a[3], b[3] + dy)
                if x0 < x1 and y0 < y1:
                    self.box("shade", x0, y0, x1, y1)

    def svg(self):
        view, out = self.view, []
        for n in range(self.pages, 0, -1):
            back = [outline(view, s, -n * THICK) for s in self.sheets]
            out.append(f'<path {css("edge")} d="{encode(back)}"/>')
        out.append(f'<path {css("face")} d="{encode(outline(view, s) for s in self.sheets)}"/>')
        out += [f'<path {css(kind)} d="{encode(shapes)}"/>' for kind, shapes in self.paths.items()]
        if self.type:
            matrix = " ".join(f"{v:.5f}".rstrip("0").rstrip(".") for v in (*view.x, *view.y))
            out.append(f'<g transform="matrix({matrix} 0 0)">')
            for (kind, size, anchor), lines in self.type.items():
                a = f' text-anchor="{anchor}"' if anchor else ""
                out.append(f'<g {css(kind)} font-size="{size}"{a}>{"".join(lines)}</g>')
            out.append("</g>")
        return "".join(out)


def outline(view, box, out=0):
    x0, y0, x1, y1 = box
    return [("M", [view.at(x0, y0, out)]), ("L", [view.at(x1, y0, out)]), view.rail(x1, y0, y1, out), ("L", [view.at(x0, y1, out)]), view.rail(x0, y1, y0, out), ("Z", [])]


# ---------------------------------------------------------------- the real files

def run(*command):
    return subprocess.run(command, capture_output=True, text=True, check=True).stdout


class Paper:
    def __init__(self, folder):
        self.pdf = str(folder / "a.pdf")
        self.plan = (folder / "a-plan.md").read_text()
        self.tasks = list(csv.DictReader((folder / "a-issues.csv").open()))
        tex = re.sub(r"(?<!\\)%.*", "", (folder / "a.tex").read_text())
        entries = re.findall(r"^@(?!comment)\w+\{([^,\s]+),(.*?)^\}", (folder / "a.bib").read_text(), re.M | re.S | re.I)
        field = lambda body, name: re.sub(r"[{}]", "", re.search(name + r"\s*=\s*[{\"](.*?)[}\"],?\s*$", body, re.M | re.I)[1])
        self.sources = {key: (field(body, "author"), field(body, "year")) for key, body in entries}
        self.sections = []
        for part in re.split(r"\\section\{", tex)[1:]:
            keys = [k.strip() for group in re.findall(r"\\cite\{([^}]*)\}", part) for k in group.split(",")]
            self.sections.append((part[:part.index("}\n")], list(dict.fromkeys(keys))))
        # The PDF numbers its references in the order of their first citation.
        self.cited = list(dict.fromkeys(k for _, keys in self.sections for k in keys))
        self.unused = [k for k in self.sources if k not in self.cited]

    def type(self, page):
        """The lines of a page as class, size, x, baseline, words and width, in page units."""
        xml = run("pdftohtml", "-xml", "-i", "-zoom", "3", "-f", str(page), "-l", str(page), "-stdout", self.pdf)
        fonts = {i: (int(size), family) for i, size, family in re.findall(r'<fontspec id="(\d+)" size="(\d+)" family="([^"]*)"', xml)}
        for top, left, width, font, words in re.findall(r'<text top="(\d+)" left="(\d+)" width="(\d+)" height="\d+" font="(\d+)">(.*?)</text>', xml):
            size, family = fonts[font]
            words = unescape(re.sub(r"<[^>]*>", "", words)).strip()
            if not words:
                continue
            sans = "SanL" in family
            kind = "helv" if sans else "times"
            kind += " b" if re.search("Medi|Bold", family) else ""
            kind += " i" if re.search("Ital|CMMI", family) else ""
            yield kind, size / .3, int(left) / .3, (int(top) + (.729 if sans else .678) * size) / .3, words, int(width) / .3

    def lines(self, page):
        """The drawn shapes of a page as filled and shape, in page units."""
        svg = run("pdftocairo", "-svg", "-f", str(page), "-l", str(page), self.pdf, "-")
        for tag in re.findall(r"<path [^>]*stroke-width[^>]*>", svg):
            a, b, c, d, e, f = map(float, re.search(r'transform="matrix\(([^)]*)\)', tag)[1].split(","))
            shape = []
            for letter, values in re.findall(r"([MLCZ])([^MLCZ]*)", re.search(r' d="([^"]*)"', tag)[1]):
                v = list(map(float, values.split()))
                shape.append((letter, [((a * x + c * y + e) * 10, (b * x + d * y + f) * 10) for x, y in zip(v[::2], v[1::2])]))
            # Cairo closes with a move to the start. It draws nothing.
            yield 'fill="none"' not in tag, shape[:-1] if shape[-1][0] == "M" else shape


# ---------------------------------------------------------------- the six layers

def plan(view, paper):
    """The gate, the five questions and the eight sections, in the words and the order of the plan."""
    layer, left, letter = Layer(view), 500, 72
    gate = re.search(r"^## (Kickoff Gate)", paper.plan, re.M)[0]
    tick = re.search(r"^- (\[x\] .*)$", paper.plan, re.M)[1]
    questions = [q for q in re.findall(r"^\| ([^|]+) \|", paper.plan, re.M) if q != "Question"]
    outline = re.findall(r"^\d\. .*$", paper.plan.split("## Confirmed Outline")[1].split("## Plan Notes")[0], re.M)
    assert (len(questions), len(outline)) == (5, 8)
    layer.write("mono b", 200, left, 880, "# Paper Plan")
    layer.write("mono b", 120, left, 1480, gate)
    layer.box("mark", left - 90, 1660, left + len(tick) * letter + 90, 1920)
    layer.write("mono", 120, left, 1830, tick, len(tick) * letter)
    layer.write("mono b", 120, left, 2520, "## Clarification Q&A")
    for i, words in enumerate(questions):
        layer.write("mono", 120, left, 2830 + i * 285, words, len(words) * letter)
        layer.rule("hair", left, 2925 + i * 285, W - left)
    layer.write("mono b", 120, left, 4760, "## Confirmed Outline")
    for i, words in enumerate(outline):
        words = words.split(" (")[0]
        layer.write("mono", 120, left, 5070 + i * 285, words, len(words) * letter)
    return layer


def tasks(view, paper):
    layer, left, right, top, row, letter = Layer(view), 380, W - 380, 520, 312, 72
    groups = (("R", 6), ("W", 9), ("Q", 6))
    assert [t["ID"] for t in paper.tasks] == [f"{g}{n + 1}" for g, count in groups for n in range(count)]
    columns = ("ID", left + 90), ("Title", left + 480), ("Status", left + 4080)
    for name, x in columns:
        layer.write("mono b", 120, x, top + 205, name)
    phase = None
    for i, task in enumerate(paper.tasks):
        y = top + row * (i + 1)
        layer.rule("hair" if task["Phase"] == phase else "line", left, y, right)
        phase = task["Phase"]
        for name, x in columns:
            layer.write("mono b" if name == "ID" else "mono", 120, x, y + 200, task[name], len(task[name]) * letter)
    bottom = top + row * 22
    layer.box("line", left, top, right, bottom)
    for _, x in columns[1:]:
        layer.pole("hair", x - 100, top, bottom)
    return layer


def surname(name):
    if "," in name:
        return name.split(",")[0]
    return re.search(r"(?:\b[a-z]\w* )*\S+$", name)[0]


def sources(view, paper):
    """Which section cites which source. The bar of a section is as long as its number of sources."""
    layer = Layer(view, above=CELLS)
    top, bottom, x0, x1, space = 560, H - 560, 1640, 3720, 150
    order = paper.cited + paper.unused
    spot = {key: top + i * (bottom - top) / (len(order) - 1) for i, key in enumerate(order)}
    port = (bottom - top - space * (len(paper.sections) - 1)) / sum(len(keys) for _, keys in paper.sections)
    half, y = (x1 - x0) / 2, top
    for name, keys in paper.sections:
        start = y
        for key in sorted(keys, key=spot.get):
            a, b, y = y + port / 2, spot[key], y + port
            layer.path("thread", [("M", [view.at(x0, a)]), ("C", [view.at(x0 + half, a), view.at(x1 - half, b), view.at(x1, b)])], (x0, a, x1, b))
        layer.pole("bar", x0 - 40, start, y)
        lines = [""]
        for word in name.split(" (")[0].split():
            if len(lines[-1]) + len(word) > 17:
                lines.append("")
            lines[-1] = f"{lines[-1]} {word}".strip()
        for i, words in enumerate(lines):
            layer.write("times", 126, x0 - 160, (start + y) / 2 + 42 + (i - (len(lines) - 1) / 2) * 142, words, anchor="end")
        y += space
    for i, key in enumerate(order):
        author, year = paper.sources[key]
        name = surname(author.split(" and ")[0])
        used = key in paper.cited
        layer.dot("dot", x1 + 40, spot[key])
        if not used:
            layer.dot("hole", x1 + 40, spot[key])
        layer.write("times", 112, x1 + 140, spot[key] + 37, f"[{i + 1}] {name} {year}" if used else f"{name} {year}")
    return layer


# The figures and tables: name, page of the PDF, box on that page, cell on the layer.
# The cells are cut from one page and keep its outline.
PARTS = (
    ("Fig. 1", 2, (1300, 500, 2190, 1390), (0, 0, 2960, 1070)),
    ("TABLE II", 5, (3120, 4940, 5630, 6330), (0, 1170, 2960, 2870)),
    ("Fig. 2", 3, (720, 500, 2790, 1940), (3060, 0, W, 2870)),
    ("Fig. 3", 4, (1330, 500, 4790, 1510), (0, 2970, W, 4230)),
    ("Fig. 4", 5, (780, 500, 5360, 2360), (0, 4330, W, 6450)),
    ("TABLE I", 5, (520, 3160, 5600, 4090), (0, 6550, W, H)),
)
CELLS = tuple(part[3] for part in PARTS)


def figures(view, paper):
    layer = Layer(view, sheets=CELLS)
    for name, page, box, cell in PARTS:
        dx = (cell[0] + cell[2] - box[0] - box[2]) / 2
        dy = (cell[1] + cell[3] - box[1] - box[3]) / 2 + (70 if name[0] == "T" else 0)
        layer.write("times", 100, cell[0] + 130, cell[1] + (150 if name[0] == "T" else 190), name)
        for filled, shape in paper.lines(page):
            points = [p for _, step in shape for p in step]
            xs, ys = [p[0] for p in points], [p[1] for p in points]
            frame = min(xs), min(ys), max(xs), max(ys)
            if inside(frame, box):
                moved = [(letter, [view.at(x + dx, y + dy) for x, y in step]) for letter, step in shape]
                layer.path("block" if filled else "line ink", moved, (frame[0] + dx, frame[1] + dy, frame[2] + dx, frame[3] + dy))
        for kind, size, x, y, words, width in paper.type(page):
            if inside((x, y, x + width, y), box):
                layer.write(kind, size, x + dx, y + dy, words, width)
    return layer


def text(view, paper):
    """Page 3 without its figure, which leaves an empty frame."""
    layer, frame = Layer(view), (490, 480, 3000, 1960)
    for kind, size, x, y, words, width in paper.type(3):
        if not inside((x, y, x + width, y), frame):
            layer.write(kind, size, x, y, words, width)
    layer.box("frame", *frame)
    return layer


def finished(view, paper):
    layer = Layer(view, above=(), pages=7)
    for kind, size, x, y, words, width in paper.type(1):
        if words == "Author Name(s) TBD":
            layer.box("mark", x - 70, y - 100, x + width + 70, y + 50)
        layer.write(kind, size, x, y, words, width)
    layer.path("clip", [("M", [view.at(230, 420)]), ("L", [view.at(430, 250)])], PAGE)
    return layer


# ---------------------------------------------------------------- the picture

VIEWS = (
    View("wide", yaw=50, pitch=12, size=.62, lying=False, step=4460, bow=520),
    View("tall", yaw=25, pitch=40, size=.375, lying=True, step=6200, bow=420),
)
ROOM = {"wide": (6, 6, 16, 82), "tall": (25, 3, 8, 12)}  # left, right, top, bottom
LAYERS = plan, tasks, sources, figures, text, finished
CORNERS = (0, 0), (W, 0), (0, H), (W, H)


def breadth(label):
    """The width of a label in pixels, nearly. A Chinese character is twice as wide as a letter."""
    return sum(18 if c > "\u2e80" else 9 for c in label)


def stack(view, paper, labels):
    """The size of one view and its six layers, from the plan to the paper."""
    layers, room = [make(view, paper) for make in LAYERS], ROOM[view.name]
    shifts = [tuple(v * view.step * i for v in view.n) for i in range(len(layers))]
    points = [(view.at(*c)[0] + s[0], view.at(*c)[1] + s[1]) for s in shifts for c in CORNERS]
    (left, right), (top, bottom) = ((min(v), max(v)) for v in zip(*points))
    width, height, out = round(right - left + room[0] + room[1]), round(bottom - top + room[2] + room[3]), []
    for i, (layer, label) in enumerate(zip(layers, labels)):
        x, y = shifts[i][0] - left + room[0], shifts[i][1] - top + room[2]
        if i < 5:
            layer.shade(layers[i + 1].sheets)
        # The way back to the closed stack. The outer layers leave it first.
        dx, dy = (-v * (view.step - 100) * (i - 2.5) for v in view.n)
        part = f'<g {css("layer")} transform="translate({x:.1f} {y:.1f})"><path {css("hit")} d="{encode([outline(view, PAGE)])}"/>'
        part += f'<g {css("sheet")} style="--x:{dx:.1f}px;--y:{dy:.1f}px;--late:{2 - int(abs(i - 2.5))}">{layer.svg()}</g>'
        if i < 5:
            end = view.step - THICK * layers[i + 1].pages
            part += f'<path {css("axis")} d="{encode([("M", [view.at(*c)]), ("L", [view.at(*c, end)])] for c in CORNERS)}"/>'
        if view.lying:
            # The upper edge of the sheet climbs to the right, so a long label stands higher above it.
            px, py = -x, -10 - .3 * max(0, breadth(label[-1]) - room[0]) - 21 * (len(label) - 1)
        else:
            foot = view.at(0, H)
            px, py = foot[0], height - 34 - y
            part += f'<path {css("leader")} d="{encode([[("M", [(px, foot[1] + 7)]), ("L", [(px, py - 21)])]])}"/>'
        lines = "".join(f'<tspan x="{px:.1f}" dy="{1.25 * (n > 0):g}em">{escape(words)}</tspan>' for n, words in enumerate(label))
        out.append(part + f'<text {css("label")} y="{py:.1f}">{lines}</text></g>')
    return width, height, out


def picture(paper, title, labels):
    """Both views in one picture. A layer stands next to its twin, so the words they share pack well."""
    stacks = [(view.name, *stack(view, paper, labels)) for view in VIEWS]
    shape = ";".join(f"--{name}:{width}/{height}" for name, width, height, _ in stacks)
    out = [f'<svg style="{shape}" role="img" aria-label="{escape(title)}">']
    for i in range(len(LAYERS)):
        out += [f'<svg {css(name)} viewBox="0 0 {width} {height}" aria-hidden="true">{layers[i]}</svg>' for name, width, height, layers in stacks]
    return "\n".join(out) + "\n</svg>\n"


def main():
    paper, target = Paper(Path(sys.argv[1])), Path(sys.argv[2])
    assert (len(paper.sources), len(paper.cited)) == (53, 49)
    for language, words in WORDS.items():
        (target / f"layers.{language}.svg").write_text(picture(paper, *words))


if __name__ == "__main__":
    main()
