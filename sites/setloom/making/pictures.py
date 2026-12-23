"""PNG to WebP.   uv run --with pillow python making/pictures.py <quality> <width, 0 keeps it> <in.png> <out.webp> [<in> <out> ...]"""
import sys, os
from PIL import Image
quality, width = int(sys.argv[1]), int(sys.argv[2])
for a, b in zip(sys.argv[3::2], sys.argv[4::2]):
    im = Image.open(a).convert('RGB'); im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS) if width else im
    im.save(b, quality=quality, method=6); print(b, im.size, os.path.getsize(b))
