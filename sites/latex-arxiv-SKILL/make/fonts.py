"""Makes the headline font of the page from cmdunh10.pfb, one of the fonts of the AMSFonts.

    uv run --no-project --with fonttools --with brotli python make/fonts.py <folder with cmdunh10.pfb>

Donald Knuth drew Dunhill with Metafont: Computer Modern with very tall ascenders. The outlines
stay as they are. The licence asks for another name, so the new file is called "Tall Modern".
The other fonts are CMU Concrete and CMU Typewriter from cm-unicode, cut down to Latin with
pyftsubset. All of them are under the SIL Open Font License, see public/assets/fonts.
"""
import sys
from pathlib import Path

from fontTools.agl import toUnicode
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.t1Lib import T1Font

FAMILY = "Tall Modern"
target = Path(__file__).resolve().parent.parent / "public/assets/fonts/tall-modern.woff2"
font = T1Font(str(Path(sys.argv[1]) / "cmdunh10.pfb"))
glyphs = font.getGlyphSet()
OTHER = {"quoteright": [0x2019, 0x27], "quoteleft": [0x2018], "quotedblleft": [0x201C], "quotedblright": [0x201D], "endash": [0x2013], "hyphen": [0x2D]}
WANTED = {*range(0x21, 0x7F), 0x2013, 0x2018, 0x2019, 0x201C, 0x201D}

order, cmap, shapes, widths = [".notdef", "space"], {0x20: "space", 0xA0: "space"}, {}, {}
for name in (".notdef", "space"):
    shapes[name], widths[name] = T2CharStringPen(333, None).getCharString(), (333, 0)
for name in glyphs.keys():
    codes = [c for c in OTHER.get(name) or [ord(c) for c in toUnicode(name)[:1]] if c in WANTED]
    if name in shapes or not codes:
        continue
    bounds = BoundsPen(glyphs)
    glyphs[name].draw(bounds)  # The width is known after the first drawing.
    pen = T2CharStringPen(round(glyphs[name].width), glyphs)
    glyphs[name].draw(pen)
    order.append(name)
    shapes[name], widths[name] = pen.getCharString(), (round(glyphs[name].width), round(bounds.bounds[0]) if bounds.bounds else 0)
    cmap.update({code: name for code in codes})

build = FontBuilder(1000, isTTF=False)
build.setupGlyphOrder(order)
build.setupCharacterMap(cmap)
build.setupCFF(FAMILY.replace(" ", ""), {"FullName": FAMILY, "Notice": "Copyright (c) 1997, 2009, American Mathematical Society. SIL Open Font License 1.1."}, shapes, {})
build.setupHorizontalMetrics(widths)
build.setupHorizontalHeader(ascent=980, descent=-240)
build.setupNameTable({"familyName": FAMILY, "styleName": "Regular"})
build.setupOS2(sTypoAscender=980, sTypoDescender=-240, sTypoLineGap=0, usWinAscent=1050, usWinDescent=260)
build.setupPost()
build.font.flavor = "woff2"
build.save(target)
print(target.name, len(order), target.stat().st_size)
