"""Cut our two typefaces down to what the page uses and add a flat and a sharp, which they don't have yet.

    uv run --with fonttools --with brotli python making/fonts.py <folder with the .ttf files> <out folder>
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.fontBuilder import FontBuilder
from fontTools import subset

src, out = sys.argv[1], sys.argv[2]
text = ''.join(chr(c) for c in range(32, 127)) + '’‘“”–—…·×−←→©é'
for name, limits in (('appautomaton-serif', None), ('appautomaton-sans', None)):
    options = subset.Options(); options.flavor = 'woff2'; options.layout_features = ['kern', 'liga', 'tnum', 'pnum', 'case', 'ss01', 'ss02', 'zero']; options.notdef_outline = True
    font = subset.load_font(f'{src}/{name}.ttf', options); cutter = subset.Subsetter(options); cutter.populate(text=text); cutter.subset(font)
    subset.save_font(font, f'{out}/{name}.woff2', options)
    f = TTFont(f'{out}/{name}.woff2'); have = f.getBestCmap()
    print(name, 'upm', f['head'].unitsPerEm, 'cap', f['OS/2'].sCapHeight, 'x', f['OS/2'].sxHeight, 'asc', f['hhea'].ascent, f['hhea'].descent, 'missing', [c for c in text if ord(c) not in have], [(a.axisTag, a.minValue, a.defaultValue, a.maxValue) for a in f['fvar'].axes])

# The two accidentals, drawn on a body of 1000 with capitals 700 high.
def flat(pen):
    stem = 62
    pen.moveTo((70, -10)); pen.lineTo((70, 790)); pen.lineTo((70 + stem, 790)); pen.lineTo((70 + stem, 395))
    pen.qCurveTo((175, 440), (232, 440)); pen.qCurveTo((345, 440), (345, 318)); pen.qCurveTo((345, 220), (262, 138)); pen.qCurveTo((190, 66), (92, -10)); pen.closePath()
    pen.moveTo((70 + stem, 92)); pen.lineTo((70 + stem, 322)); pen.qCurveTo((165, 372), (205, 372)); pen.qCurveTo((262, 372), (262, 300)); pen.qCurveTo((262, 200), (70 + stem, 92)); pen.closePath()
def box(pen, points):
    pen.moveTo(points[0]); [pen.lineTo(p) for p in points[1:]]; pen.closePath()
def sharp(pen):
    box(pen, [(120, -60), (120, 740), (172, 760), (172, -40)]); box(pen, [(268, -10), (268, 790), (320, 810), (320, 10)])
    box(pen, [(50, 180), (50, 262), (390, 382), (390, 300)]); box(pen, [(50, 410), (50, 492), (390, 612), (390, 530)])
fb = FontBuilder(1000, isTTF=True); names = ['.notdef', 'flat', 'sharp']; fb.setupGlyphOrder(names); fb.setupCharacterMap({0x266D: 'flat', 0x266F: 'sharp'})
glyphs = {}
for name, draw in (('.notdef', lambda p: None), ('flat', flat), ('sharp', sharp)):
    pen = TTGlyphPen(None); draw(pen); glyphs[name] = pen.glyph()
fb.setupGlyf(glyphs); fb.setupHorizontalMetrics({'.notdef': (500, 0), 'flat': (372, 70), 'sharp': (440, 50)}); fb.setupHorizontalHeader(ascent=900, descent=-200)
fb.setupNameTable({'familyName': 'Setloom Accidentals', 'styleName': 'Regular'}); fb.setupOS2(sTypoAscender=900, sTypoDescender=-200, usWinAscent=900, usWinDescent=200); fb.setupPost()
fb.font.flavor = 'woff2'; fb.save(f'{out}/accidentals.woff2')
