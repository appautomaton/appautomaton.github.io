"""Draws the mark of the page, public/assets/mark.svg: a stapled page with its corner rolled up.

    python3 make/mark.py

The corner is rolled around a cylinder that lies across the page, so its edges bend the way a
real sheet does. `n` runs across the roll, towards the corner, and `t` runs along it.
"""
import re
from math import pi, sin, sqrt
from pathlib import Path

LEFT, TOP, RIGHT, BOTTOM = 8, 2, 54, 61
FOLD = 71  # The roll starts on the line x + y = FOLD.
R = 5.2  # Radius of the roll.
H = sqrt(.5)


def place(x, y):
    """Where a point of the flat page ends up once the corner is rolled, and how far round it is."""
    n, t = (x + y - FOLD) * H, (y - x) * H
    turn = n / R
    if turn > pi:
        n = pi * R - n
    elif turn > 0:
        n = R * sin(turn)
    return FOLD / 2 + (n - t) * H, FOLD / 2 + (n + t) * H, turn


def edge(start, end, low, high, steps=18):
    """Points of one edge of the page whose turn is between low and high."""
    a, b = [(p[0] + p[1] - FOLD) * H / R for p in (start, end)]
    first, last = max(a, low), min(b, high)
    points = []
    for i in range(steps + 1):
        k = (first + (last - first) * i / steps - a) / (b - a)
        points.append(place(*[p + (q - p) * k for p, q in zip(start, end)])[:2])
    return points


def path(points):
    return "M" + " ".join(f"{x:.2f} {y:.2f}" for x, y in points) + "Z"


right, bottom, corner = (RIGHT, FOLD - RIGHT), (FOLD - BOTTOM, BOTTOM), (RIGHT, BOTTOM)
outer = pi / 2
front = path(edge(right, corner, 0, outer) + edge(bottom, corner, 0, outer)[::-1])
flat = [place(*corner)[:2]]
back = path(edge(right, corner, outer, pi) + flat + edge(bottom, corner, outer, pi)[::-1])


def across(name, a, b, *stops):
    """A gradient that runs across the roll from n = a to n = b."""
    m = FOLD / 2
    ends = f'x1="{m + a * H:.1f}" y1="{m + a * H:.1f}" x2="{m + b * H:.1f}" y2="{m + b * H:.1f}"'
    return f'<linearGradient id="{name}" gradientUnits="userSpaceOnUse" {ends}>' + "".join(f'<stop offset="{o}" stop-color="{c}"' + (f' stop-opacity="{a[0]}"' if a else "") + "/>" for o, c, *a in stops) + "</linearGradient>"


tip = (corner[0] + corner[1] - FOLD) * H
svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
{across("p", -36, 0, (0, "#69b0ff"), (.5, "#1766f8"), (1, "#0a43d0"))}
{across("f", 0, R, (0, "#0a43d0"), (1, "#02207c"))}
{across("y", 0, tip + 3, (0, "#ffd000"), (1, "#fff24a"))}
{across("s", 0, tip, (0, "#a35f00", .1), (.2, "#a35f00", .6), (.4, "#c07a00", .3), (.75, "#d89000", 0))}
{across("w", pi * R - tip, R, (0, "#fff"), (.45, "#eef4ff"), (.7, "#b3c8f3"), (.86, "#fff"), (1, "#86a3e0"))}
<defs><path id="u" d="M11 6H56.600A1.400 1.400 0 0 1 58 7.400V62.600A1.400 1.400 0 0 1 56.600 64H11Z"/></defs>
<use href="#u" fill="url(#y)"/>
<use href="#u" fill="url(#s)"/>
<filter id="b"><feGaussianBlur stdDeviation="1.500"/></filter>
<clipPath id="c"><path id="t" d="M9.400 {TOP}H{RIGHT - 1.4}A1.400 1.400 0 0 1 {RIGHT} {TOP + 1.4}V{right[1] + .2}L{bottom[0] + .2} {BOTTOM}H9.400A1.400 1.400 0 0 1 {LEFT} {BOTTOM - 1.4}V{TOP + 1.4}A1.400 1.400 0 0 1 9.400 {TOP}Z"/></clipPath>
<use href="#t" fill="url(#p)"/>
<path fill="url(#f)" d="{front}"/>
<g clip-path="url(#c)"><path fill="#01185c" opacity=".6" filter="url(#b)" d="{back}" transform="translate(-1.600 -.8)"/></g>
<path fill="url(#w)" d="{back}"/>
<path fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round" d="m13.200 12.600 6.400-6"/>
</svg>
"""
target = Path(__file__).resolve().parent.parent / "public/assets/mark.svg"
target.write_text(re.sub(r"(\.\d)00\b", r"\1", svg).replace("\n", ""))
print(target.name, target.stat().st_size)
