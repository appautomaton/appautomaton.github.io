# /// script
# requires-python = ">=3.12"
# dependencies = ["pillow"]
# ///
"""Compress the pictures that the studio returned. pack.py <json of data addresses> <folder>"""
import base64, io, json, sys
from pathlib import Path
from PIL import Image

text = Path(sys.argv[1]).read_text()
for name, address in json.loads(text[text.index("{"):text.rindex("}") + 1]).items():
    picture = Image.open(io.BytesIO(base64.b64decode(address.split(",")[1])))
    if picture.mode == "RGBA":
        picture.putalpha(picture.getchannel("A").point(lambda a: 255 if a > 250 else 0 if a < 4 else a // 2 * 2))
    target = Path(sys.argv[2]) / f"{name}.webp"
    picture.save(target, "WEBP", quality=int(sys.argv[3]) if len(sys.argv) > 3 else 82 if name.startswith("contract") else 72, alpha_quality=92, method=6, icc_profile=picture.info.get("icc_profile"))
    print(target.name, picture.size, target.stat().st_size, "P3" if picture.info.get("icc_profile") else "sRGB")
