"""Builds the three fonts of this page and prints the voice traces for style.css.

    uv run --no-project --with fonttools --with brotli python make/fonts.py <folder with the geist woff2 files>

"TNT Dots" is Geist Pixel Circle (npm geist 1.10.0) cut down to Latin, with additions that sit on
its own 38-unit dot grid: the four Chinese characters of the demonstration, drawn here by hand
after the structure of Noto Sans SC, twenty-eight columns of sound, and the braille cells of the
app's scope. A column is one character wide, so a line of them is a waveform set as text, the way
the app sets its scope in braille. An em is exactly 25 dots.
"TNT Mono" is Geist Mono cut down to Latin, from weight 400 to 600.
"TNT Dots Small" is the same letters with fatter dots, for headings, where single dots get too thin.
All stay under the SIL Open Font License, see public/assets/fonts/LICENSE.txt.
"""

import math
import sys
from pathlib import Path

from fontTools import subset
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

DOT = 38
HERE = Path(__file__).resolve().parent.parent / "public/assets/fonts"

HAN = {
    "先": """
..........................
.....##.....##............
.....##.....##............
....##......##............
....##......##............
....####################..
...#####################..
...##.......##............
..##........##............
..##........##............
............##............
............##............
.########################.
.########################.
........##.....##.........
........##.....##.........
........##.....##.........
........##.....##.........
.......##......##......##.
.......##......##......##.
......###......##......##.
....####.......##......##.
..####.........##########.
..##............########..
""",
    "跑": """
..............##..........
.########.....##..........
.########....##...........
.##....##....###########..
.##....##...############..
.##....##..##.........##..
.##....##.##..........##..
.########..########...##..
.########..#########..##..
....##............##..##..
....##............##..##..
....##............##..##..
.##.##.....#########..##..
.##.#####..#########..##..
.##.#####..##......#####..
.##.##.....##......####...
.##.##.....##.............
.##.##.....##.............
.##.##.....##..........##.
.##.######.##..........##.
.#########.##..........##.
.####......##.........###.
...........#############..
............###########...
""",
    "一": """
.########################.
.########################.
""",
    "遍": """
...............##.........
..##............##........
..###...#################.
...###..#################.
....##..##.............##.
........##.............##.
........#################.
........#################.
........##................
........##................
.#####..##.##############.
.#####..##.##############.
....##..##.##..##..##..##.
....##..##.##..##..##..##.
....##..##.##############.
....##..##.##############.
....##.##..##..##..##..##.
....##.##..##..##..##..##.
....##.....##..##..##..##.
...####....##..##..##.###.
..##..##..................
.##....##.................
.##.....#################.
.........################.
""",
}
LEVELS = 28  # half heights of a column of sound, in dots
FIRST = 0x2581  # block characters, so that a missing font still shows bars


def circle(pen, x, y, r):
    k = r * (math.sqrt(2) - 1)
    ring = [(r, 0), (r, k), (k, r), (-k, r), (-r, k), (-r, -k), (-k, -r), (k, -r), (r, -k)]
    points = [(round(x + a), round(y + b)) for a, b in ring]
    pen.moveTo(points[0])
    pen.qCurveTo(points[1], points[2], ((points[2][0] + points[3][0]) // 2, points[2][1]))
    pen.qCurveTo(points[3], points[4], (points[4][0], (points[4][1] + points[5][1]) // 2))
    pen.qCurveTo(points[5], points[6], ((points[6][0] + points[7][0]) // 2, points[6][1]))
    pen.qCurveTo(points[7], points[8], points[0])
    pen.closePath()


def add(font, name, code, glyph, advance):
    font["glyf"][name] = glyph
    glyph.recalcBounds(font["glyf"])
    font["hmtx"][name] = (advance, getattr(glyph, "xMin", 0))
    if code:
        for table in font["cmap"].tables:
            if table.isUnicode():
                table.cmap[code] = name


def dot_radius(row, half):
    """Dots shrink towards the edge of the wave, as the app dims its cells there."""
    return 17 - 11 * (row / max(half, 1)) ** 1.6


def cut(path, text, glyphs=()):
    options = subset.Options()
    options.layout_features = ["kern", "liga", "ccmp", "mark"]
    options.hinting = False
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    font = TTFont(path)
    tool = subset.Subsetter(options)
    tool.populate(text=text)
    tool.subset(font)
    return font


def rename(font, name):
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 16):
            record.string = name
        if record.nameID == 6:
            record.string = name.replace(" ", "")


def redraw(font, r):
    """Every letter again, as references to one round dot. This also makes the file smaller."""
    glyf, DOT_NAME = font["glyf"], f"dot{r}"
    pen = TTGlyphPen(None)
    circle(pen, r, r, r)
    letters = [n for n in font.getGlyphOrder() if glyf[n].numberOfContours > 0]
    places = {}
    for name in letters:
        glyph, start, seen = glyf[name], 0, set()
        for end in glyph.endPtsOfContours:
            ring = glyph.coordinates[start : end + 1]
            start = end + 1
            x, y = ((min(p[i] for p in ring) + max(p[i] for p in ring)) / 2 for i in (0, 1))
            seen.add((round(y / DOT - 0.5), round(x / DOT - 0.5)))
        places[name] = sorted(seen)
    add(font, DOT_NAME, None, pen.glyph(), DOT)
    for name, spots in places.items():
        pen = TTGlyphPen(glyf)
        for y, x in spots:
            pen.addComponent(DOT_NAME, (1, 0, 0, 1, x * DOT + DOT // 2 - r, y * DOT + DOT // 2 - r))
        add(font, name, None, pen.glyph(), font["hmtx"][name][0])


def frame(font, name):
    """One em is 25 dots, and the line box is 27 dots above the baseline and 8 below."""
    font["head"].unitsPerEm = 25 * DOT
    top, below = 27 * DOT, 8 * DOT
    font["hhea"].ascent, font["hhea"].descent, font["hhea"].lineGap = top, -below, 0
    os2 = font["OS/2"]
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = top, -below, 0
    os2.usWinAscent, os2.usWinDescent = top, below
    for table in ("GPOS", "GSUB", "GDEF"):  # every letter stays on the grid without kerning
        if table in font:
            del font[table]
    rename(font, name)


def han(font, r):
    for char, drawing in HAN.items():
        floor = 9 if char == "一" else -3
        pen = TTGlyphPen(font["glyf"])
        for up, row in enumerate(reversed(drawing.strip().split("\n"))):
            for x, mark in enumerate(row):
                if mark == "#":
                    pen.addComponent(f"dot{r}", (1, 0, 0, 1, x * DOT + DOT // 2 - r, (up + floor) * DOT + DOT // 2 - r))
        add(font, f"uni{ord(char):04X}", ord(char), pen.glyph(), 26 * DOT)


LATIN = "".join(map(chr, range(32, 127))) + "’“”"


def small(source):
    font = cut(source / "GeistPixel-Circle.woff2", LATIN)
    frame(font, "TNT Dots Small")
    redraw(font, 24)
    han(font, 24)
    font["maxp"].recalc(font)
    font.flavor = "woff2"
    font.save(HERE / "tnt-dots-small.woff2")


def dots(source):
    font = cut(source / "GeistPixel-Circle.woff2", LATIN)
    frame(font, "TNT Dots")
    redraw(font, DOT // 2)
    sizes = sorted({round(dot_radius(row + 0.5, half)) for half in range(1, LEVELS + 1) for row in range(half)})
    for r in [r for r in sizes if r != DOT // 2] + [93]:
        pen = TTGlyphPen(None)
        circle(pen, r, r, r)
        add(font, f"dot{r}", None, pen.glyph(), DOT)
    han(font, DOT // 2)
    for half in range(1, LEVELS + 1):
        pen = TTGlyphPen(font["glyf"])
        for row in range(half):
            r = round(dot_radius(row + 0.5, half))
            for y in (row, -1 - row):
                pen.addComponent(f"dot{r}", (1, 0, 0, 1, DOT // 2 - r, y * DOT + DOT // 2 - r + 9 * DOT))
        add(font, f"voice{half}", FIRST + half - 1, pen.glyph(), DOT)
    # Braille cells as wide as a letter of TNT Mono and 1.4 em high, so a scope has no seams.
    for code in sorted({ord(c) for wide in (True, False) for _, cell in scope(wide) for c in cell if ord(c) >= 0x2800}):
        pen = TTGlyphPen(font["glyf"])
        for column in range(2):
            for row in range(4):
                if (code - 0x2800) & BRAILLE[column][row]:
                    pen.addComponent("dot93", (1, 0, 0, 1, 142 + 285 * column - 93, 361 + round(332.5 * (1.5 - row)) - 93))
        add(font, f"braille{code:04X}", code, pen.glyph(), 570)
    font["maxp"].recalc(font)
    font.flavor = "woff2"
    font.save(HERE / "tnt-dots.woff2")


def mono(source):
    font = TTFont(source / "GeistMono-Variable.woff2")
    instancer.instantiateVariableFont(font, {"wght": (400, 600)}, inplace=True)
    plain = HERE / "mono.tmp"
    font.save(plain)
    font = cut(plain, "".join(map(chr, range(32, 127))) + "’“”…▊")
    plain.unlink()
    rename(font, "TNT Mono")
    font.flavor = "woff2"
    font.save(HERE / "tnt-mono.woff2")


# The same few seconds everywhere on the page: (from, to, loudness) of each syllable.
SPAN = 4.6
SYLLABLES = [
    (0.50, 0.70, 0.62), (0.70, 0.94, 1.0), (0.96, 1.12, 0.55), (1.12, 1.40, 0.82),
    (1.48, 1.80, 0.95), (1.82, 1.96, 0.30),
    (2.34, 2.58, 0.60), (2.60, 2.84, 1.0), (2.84, 2.97, 0.34), (2.98, 3.10, 0.52), (3.10, 3.24, 0.46),
    (3.26, 3.60, 0.92), (3.60, 3.82, 0.36),
]


def noise(n):
    x = math.sin(n * 127.1 + 11.7) * 43758.5453
    return x - math.floor(x)


def loudness(t):
    level = 0.0
    for start, end, peak in SYLLABLES:
        x = (t - start) / (end - start)
        if 0 < x < 1:
            level = max(level, peak * min(1, x / 0.22) ** 0.8 * (1 - max(0, (x - 0.35) / 0.65) ** 1.7))
    return level


def trace(columns):
    marks = []
    for column in range(columns):
        t = (column + 0.5) / columns * SPAN
        level = loudness(t)
        rough = 0.62 + 0.38 * noise(column) if column % 2 else 0.80 + 0.20 * noise(column + 400)
        marks.append(chr(FIRST - 1 + max(1, min(LEVELS, round(LEVELS * level * rough)))))
    return "".join(marks)


# The scope of the terminal drawing, by the rules of src/tnt/widgets/status.py: one level every
# 0.1 s, the newest on the right, colour by loudness and dimmer away from the centre line.
BRAILLE = ((0x01, 0x02, 0x04, 0x40), (0x08, 0x10, 0x20, 0x80))
STOPS = ((0x6B, 0x3E, 0x28), (0xD4, 0x78, 0x4A), (0xF0, 0xC8, 0xA0))
NOW = 3.2


def scope(wide):
    width, rows = (26, 6) if wide else (46, 3)
    heard = [loudness(0.1 * n + 0.05) * (0.7 + 0.3 * noise(n)) for n in range(round(NOW * 10))]
    levels = [0.03] * (width * 2 - len(heard)) + heard
    center = rows * 2
    halves = [max(1, round(level * (center - 1))) for level in levels]
    for row in range(rows):
        light = 1 - 0.35 * abs(row * 4 + 2 - center) / center
        for col in range(width):
            bits = 0
            for sub in range(2):
                for dot in range(4):
                    if center - halves[col * 2 + sub] <= row * 4 + dot < center + halves[col * 2 + sub]:
                        bits |= BRAILLE[sub][dot]
            t = 0.12 + 0.88 * max(levels[col * 2 : col * 2 + 2]) + 0.1 * math.sin(col / width * 2 * math.pi)
            t = round(max(0, min(1, t)) * 8) / 8 * 2
            low, high = STOPS[min(int(t), 1)], STOPS[min(int(t), 1) + 1]
            colour = "".join(f"{int((a + (b - a) * (t - min(int(t), 1))) * light):02x}" for a, b in zip(low, high))
            yield (colour if bits else "", chr(0x2800 + bits))
        yield ("", "\n")


def scope_html(wide):
    out, last = "", ""
    for colour, cell in scope(wide):
        if cell == "\n" and last:
            out, last = out.rstrip("\u2800") + "</b>", ""
        if colour and colour != last:
            out += ("</b>" if last else "") + f"<b style=color:#{colour}>"
            last = colour
        out += cell
    return out.rstrip("\n") + "</b>"


if __name__ == "__main__":
    source = Path(sys.argv[1])
    dots(source)
    small(source)
    mono(source)
    for columns in (304, 180):
        print(columns, trace(columns))
    for wide in (True, False):
        print("scope", "wide" if wide else "narrow")
        print(scope_html(wide))
