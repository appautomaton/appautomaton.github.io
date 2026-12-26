"""Makes the pictures of the two papers for the page.

    pdftoppm -r 144 -png public/assets/papers/text-to-image.pdf <folder>/first
    pdftoppm -r 72 -png public/assets/papers/video-and-4d-scenes.pdf <folder>/second
    uv run --no-project --with pillow python make/pages.py <folder>

The line "Author Name(s) TBD" is taken out of the first page, because the page writes it itself.
A page of type needs few tones, so a small palette packed without loss is smaller and sharper than JPEG.
"""
import sys
from pathlib import Path

from PIL import Image

source, target = Path(sys.argv[1]), Path(__file__).resolve().parent.parent / "public/assets/pages"
NAME = (380, 297, 844, 322)

for name, prefix, tones in (("first", "", 40), ("second", "b", 24)):
    total = 0
    for number, file in enumerate(sorted(source.glob(f"{name}-*.png")), 1):
        page = Image.open(file).convert("RGB")
        if name == "first" and number == 1:
            page.paste((255, 255, 255), NAME)
        page = page.quantize(tones, method=Image.Quantize.MEDIANCUT, kmeans=3, dither=Image.Dither.NONE).convert("RGB")
        out = target / f"{prefix}{number}.webp"
        page.save(out, lossless=True, quality=100, method=6)
        total += out.stat().st_size
    print(name, total)
