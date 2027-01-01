#!/usr/bin/env python3
"""Generate favicon/app icons from assets/icon-source.png (1024 square,
full-bleed Spanish tile + cup, no white/rounded border).
Tiny sizes use a tight cup crop so 16px still reads as a cup.
Then run: node scripts/build-assets.mjs  (base64-embeds into api/assets.js)
Requires Pillow: pip install pillow
"""
import struct
from pathlib import Path
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
im = Image.open(ASSETS / "icon-source.png").convert("RGB")
assert im.size == (1024, 1024), im.size
# Tight cup+steam crop (proportional to the 1600px original crop).
crop = im.crop((210, 130, 800, 720))  # corners stay coloured (no white)


def save(img, size, name):
    r = img.resize((size, size), Image.LANCZOS)
    if size <= 48:
        r = r.filter(ImageFilter.UnsharpMask(1.2, 140, 2))
    r.save(ASSETS / name, optimize=True)
    print(name, size)


save(crop, 16, "favicon-16x16.png")
save(crop, 32, "favicon-32x32.png")
save(crop, 48, "favicon-48x48.png")
for size, name in [(180, "apple-touch-icon.png"), (192, "icon-192.png"),
                   (512, "icon-512.png")]:
    save(im, size, name)
# Maskable: full-bleed, no padding frame (Alien: no background frame).
save(im, 512, "icon-maskable-512.png")

# favicon.ico embedding the sharpened PNGs (16/32/48).
files = [(16, "favicon-16x16.png"), (32, "favicon-32x32.png"),
         (48, "favicon-48x48.png")]
datas = [(ASSETS / f).read_bytes() for _, f in files]
out = struct.pack("<HHH", 0, 1, len(files))
off = 6 + 16 * len(files)
for (s, _), d in zip(files, datas):
    out += struct.pack("<BBBBHHII", s, s, 0, 0, 1, 32, len(d), off)
    off += len(d)
for d in datas:
    out += d
(ASSETS / "favicon.ico").write_bytes(out)
print("favicon.ico", len(out))
