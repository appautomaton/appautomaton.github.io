"""Lift two passages of 1843 off the scanned paper: the ink becomes the picture and the paper becomes clear.

    uv run --with pillow --with numpy --with scipy python making/ada.py <folder with p0720.png and p0722.png> <out folder>

Both pages are from the third volume of Taylor's Scientific Memoirs, London 1843, as scanned for the
Internet Archive (item india.history.resource.53369). The copy that was scanned has a few ink blots. The
letters under them are put back from the same words elsewhere on the page. The sentences around the
quoted words stay in the picture, fainter. The narrow versions break the quoted words into short lines.
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

src, out, SCALE, FAINT = sys.argv[1], sys.argv[2], 2, .40
def page(name): return Image.open(f'{src}/{name}').convert('L')
def patch(im, clear, take=None, at=None):
    """Clear a box, and put the same letters from another place there."""
    piece = im.crop(take) if take else None; im.paste(255, clear)
    if piece: im.paste(piece, at)

p694, p696 = page('p0720.png'), page('p0722.png')
patch(p696, (1102, 1660, 1164, 1717), (902, 1720, 958, 1754), (1107, 1681))     # "the", from the line below it
patch(p696, (872, 1711, 887, 1721))                                             # a spot under "most"
patch(p696, (1104, 1764, 1139, 1786), (1001, 1764, 1030, 1786), (1105, 1764))   # the m of "more", from "much"

def ink(im, box, lit=None):
    # Larger, with a soft threshold, so the edges of the letters stay sharp on a dense screen.
    crop = im.crop(box); crop = crop.resize((crop.width * SCALE, crop.height * SCALE), Image.LANCZOS).filter(ImageFilter.GaussianBlur(.4 * SCALE))
    alpha = np.clip((165 - np.asarray(crop, dtype=float)) / 70, 0, 1); marks, n = ndimage.label(alpha > .06)
    for i, (rows, cols) in enumerate(ndimage.find_objects(marks), 1):
        # Bits of the lines above and below that reach into the crop are taken out again.
        if (rows.start < 3 and rows.stop < 11 * SCALE) or (rows.stop > alpha.shape[0] - 3 and rows.stop - rows.start < 9 * SCALE): alpha[marks == i] = 0
        elif lit and not lit(box[0] + (cols.start + cols.stop) / 2 / SCALE, box[1] + (rows.start + rows.stop) / 2 / SCALE): alpha[marks == i] *= FAINT
    return alpha
def save(name, alpha):
    pixels = np.empty((*alpha.shape, 4), dtype=np.uint8); pixels[..., :3] = (244, 239, 250); pixels[..., 3] = np.round(np.round(alpha * 20) * 12.75)
    pixels[pixels[..., 3] == 0] = 0; im = Image.fromarray(pixels); im.save(f'{out}/{name}.webp', lossless=True, method=6)
    print(name, im.size, os.path.getsize(f'{out}/{name}.webp'))

# The lines on the page are 39 apart. The quoted words begin and end inside a line.
save('lovelace-694', ink(p694, (156, 556, 1342, 758), lambda x, y: y > 718 or (y > 680 and x > 616)))
save('lovelace-696', ink(p696, (156, 1682, 1342, 1796), lambda x, y: x > 612 if y < 1717 else y < 1757 or x < 486))
def stack(name, im, pieces):
    parts = [ink(im, p) for p in pieces]; width = max(p.shape[1] for p in parts); save(name, np.vstack([np.pad(p, ((0, 14), (0, width - p.shape[1]))) for p in parts]))
stack('lovelace-696-narrow', p696, [(166, 1716, 762, 1758), (768, 1716, 1342, 1758), (162, 1754, 478, 1794)])
stack('lovelace-694-narrow', p694, [(624, 678, 942, 720), (946, 678, 1342, 720), (162, 718, 713, 760), (718, 718, 1262, 760)])
