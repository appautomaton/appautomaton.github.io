"""Pack glyph outlines and positions of two pages into one small file.

python pack.py main.pdf out.bin
Page 9 is the last page of the review, page 10 the first page of its references.
"""
import json, re, struct, sys, html
import pymupdf

pdf, out = sys.argv[1:3]
doc = pymupdf.open(pdf)
shapes, order, glyphs = {}, [], []

def outline(d):
    tok = re.findall(r'[MLCHVZ]|-?\d*\.?\d+(?:e-?\d+)?', d)
    contours, i, cmd, x, y = [], 0, None, 0, 0
    q = lambda v: round(float(v) * 1000)
    while i < len(tok):
        if tok[i].isalpha():
            cmd = tok[i]; i += 1
            if cmd == 'Z': continue
        if cmd == 'M':
            x, y = q(tok[i]), q(tok[i+1]); i += 2
            contours.append([(x, y), []]); cmd = 'L'
        elif cmd == 'L':
            x, y = q(tok[i]), q(tok[i+1]); i += 2
            contours[-1][1].append((0, x, y))
        elif cmd == 'H':
            x = q(tok[i]); i += 1; contours[-1][1].append((0, x, y))
        elif cmd == 'V':
            y = q(tok[i]); i += 1; contours[-1][1].append((0, x, y))
        elif cmd == 'C':
            v = [q(t) for t in tok[i:i+6]]; i += 6
            x, y = v[4:]; contours[-1][1].append((1, *v))
    return contours

for page, n in enumerate((9, 10)):
    svg = doc[n-1].get_svg_image(text_as_path=True)
    paths = dict(re.findall(r'<path id="(\w+)" d="([^"]*)"', svg))
    uses = re.findall(r'<use data-text="([^"]*)" xlink:href="#(\w+)" transform="matrix\(([^)]*)\)"', svg)
    row = []
    for t, gid, m in uses:
        m = [float(v) for v in m.split(',')]
        d = paths[gid]
        if d not in shapes:
            shapes[d] = len(shapes); order.append(d)
        row.append([html.unescape(t), shapes[d], m[0], m[4], m[5], page, 0])
    glyphs.append(row)

cites = []
for page, row in enumerate(glyphs):
    text = ''.join(g[0][:1] or '?' for g in row)
    for m in re.finditer(r'\[(\d+)\]', text):
        a, b = m.span()
        if page and not (row[a][3] < 54 or 311 < row[a][3] < 318): continue
        cites.append({'n': int(m[1]), 'page': page, 'x0': row[a][3], 'x1': row[b-1][3], 'y': row[a][4], 's': row[a][2]})
        for g in row[a:b]: g[6] = len(cites)

# Keep the glyphs that the camera can see, with room for the pointer to move it.
import math
FOLD, BEND, DIP, RISE, FALL, SPREAD, TRIM, LINE, SOURCE = 98, 36, .55, .984, .42, 230, 30, 260.1, 628
EYE, AIM, ROLL, F = (-10.04, -10.22, 26.78), (24.09, -.33, 0), .955, 344
sub = lambda a, b: [x - y for x, y in zip(a, b)]
dot = lambda a, b: sum(x * y for x, y in zip(a, b))
unit = lambda a: [x / math.sqrt(dot(a, a)) for x in a]
cross = lambda a, b: [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
f = unit(sub(AIM, EYE)); r0 = unit(cross(f, (0, 0, 1))); u0 = cross(r0, f); c, s_ = math.cos(ROLL), math.sin(ROLL)
rt = [a*c + b*s_ for a, b in zip(r0, u0)]; up = [b*c - a*s_ for a, b in zip(r0, u0)]
def sheet(a, b):
    R1, R2 = BEND / DIP, SPREAD / (RISE - FALL)
    if a < FOLD:
        e = max(a - FOLD + BEND, 0) / R1
        return min(a, FOLD - BEND) + R1 * math.sin(e), b, -R1 * (1 - math.cos(e))
    l = a - FOLD; p = RISE - min(l, SPREAD) / R2; o = max(l - SPREAD, 0)
    return (FOLD - BEND + R1 * math.sin(DIP) + R2 * (math.sin(RISE) - math.sin(p)) + o * math.cos(FALL), b,
            -R1 * (1 - math.cos(DIP)) + R2 * (math.cos(p) - math.cos(RISE)) + o * math.sin(FALL))
def seen(g):
    for dx, dy in ((0, -.25), (0, .7), (.8, -.25), (.8, .7)):
        x, y = g[3] + dx * g[2], g[4] - dy * g[2]
        d = sub(sheet(*((FOLD + x - TRIM, SOURCE - y) if g[5] else (x - 492, LINE - y))), EYE); z = dot(d, f)
        if z > 3 and abs(dot(d, rt) / z * F) < 410 * 1.3 and abs(dot(d, up) / z * F) < 240 * 1.35: return True
flat = [g for row in glyphs for g in row if seen(g)]
used = sorted({g[1] for g in flat}); index = {s: i for i, s in enumerate(used)}; sizes = sorted({g[2] for g in flat})
flat.sort(key=lambda g: (index[g[1]], g[5], g[4], g[3]))
ol = []
for s in used:
    c = outline(order[s]); ol.append(len(c))
    for (x, y), segs in c:
        ol += [len(segs), x, y]
        for g in segs: ol += g
box = lambda c: [c['n']] + [round(c[k], 2) for k in ('x0', 'x1', 'y', 's')]
head = {'shapes': len(used), 'outline': len(ol), 'glyphs': len(flat), 'sizes': [round(s, 4) for s in sizes],
        'cites': [box(c) for c in cites if not c['page'] and c['y'] > 255 and c['x0'] > 480],
        'sources': [box(c) for c in cites if c['page'] and 11 <= c['n'] <= 24 and c['n'] not in (20, 21, 22, 23)]}
h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4); n = len(flat)
data = struct.pack('<I', len(h)) + h + struct.pack(f'<{len(ol)}h', *ol)
data += struct.pack(f'<{n}H', *[round(g[3] * 100) for g in flat]) + struct.pack(f'<{n}H', *[round(g[4] * 80) for g in flat])
for col in (lambda g: index[g[1]], lambda g: sizes.index(g[2]), lambda g: g[5], lambda g: min(g[6], 1)): data += bytes(map(col, flat))
open(out, 'wb').write(data)
import gzip
print(len(used), 'shapes', n, 'glyphs', len(data), 'bytes', len(gzip.compress(data, 9)), 'gz'); print(head['cites'], head['sources'])
