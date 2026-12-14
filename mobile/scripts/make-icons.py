"""
Draws the Pulse app icon and splash picture (the same mark as apps/web/public/favicon.svg) into resources/.
Needs Pillow:  pip install pillow      Run:  python scripts/make-icons.py      Then:  npm run icons
The pictures are committed, so this only has to run again if the logo changes.
"""
import re
import sys
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "resources"

if "--fix-adaptive" in sys.argv:
    # capacitor-assets insets the BACKGROUND layer too, which leaves a light rim on some launcher shapes: the colour must fill the whole layer
    res = OUT.parent / "android" / "app" / "src" / "main" / "res" / "mipmap-anydpi-v26"
    for f in res.glob("ic_launcher*.xml"):
        t = f.read_text(encoding="utf-8")
        t = re.sub(r"<background>\s*<inset[^>]*ic_launcher_background[^>]*/>\s*</background>", '<background android:drawable="@mipmap/ic_launcher_background" />', t)
        f.write_text(t, encoding="utf-8")
    print("Adaptive icon background now fills the whole icon")
    sys.exit(0)

OUT.mkdir(exist_ok=True)
SS = 3  # draw big, shrink: smooth edges

# the heartbeat line of favicon.svg, in its 32 x 32 box
LINE = [(5, 16), (10, 16), (13, 9), (19, 23), (22, 16), (28, 16)]


def gradient(size):
    """#2f5bff (bottom left) to #3b82f6 (top right): the same blue as the Pulse logo inside the app (PulseLogo.tsx, --trace-a)."""
    a, b = (0x2f, 0x5b, 0xff), (0x3b, 0x82, 0xf6)
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = ((x / (size - 1)) + (1 - y / (size - 1))) / 2
            px[x, y] = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return img


def beat(size, scale, color, width_units=2.4):
    """The heartbeat line on a transparent square; `scale` is how much of the square the 32-unit box fills."""
    big = size * SS
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    unit = big * scale / 32
    off = (big - 32 * unit) / 2
    pts = [(off + x * unit, off + y * unit) for x, y in LINE]
    w = max(1, round(width_units * unit))
    d.line(pts, fill=color, width=w, joint="curve")
    for x, y in (pts[0], pts[-1]):  # round ends
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=color)
    return img.resize((size, size), Image.LANCZOS)


# icon-only.png: the whole icon (the stores round the corners themselves)
base = gradient(1024).convert("RGBA")
base.alpha_composite(beat(1024, 0.80, (255, 255, 255, 255), 2.4))
base.convert("RGB").save(OUT / "icon-only.png")

# Android adaptive icon: background and foreground apart (the foreground stays inside the middle two thirds)
gradient(1024).save(OUT / "icon-background.png")
beat(1024, 0.56, (255, 255, 255, 255), 2.6).save(OUT / "icon-foreground.png")

# splash: the logo tile, centred on the app's background colour
# (no dark splash: the app is light only for now, a dark splash would flash before it)
for name, bg in (("splash.png", (0xf3, 0xf5, 0xfa)),):
    s = Image.new("RGB", (2732, 2732), bg)
    tile = gradient(560).convert("RGBA")
    tile.alpha_composite(beat(560, 0.80, (255, 255, 255, 255), 2.4))
    mask = Image.new("L", (560 * SS, 560 * SS), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, 560 * SS - 1, 560 * SS - 1], radius=140 * SS, fill=255)
    mask = mask.resize((560, 560), Image.LANCZOS)
    s.paste(tile.convert("RGB"), ((2732 - 560) // 2, (2732 - 560) // 2), mask)
    s.save(OUT / name)

print("Wrote", ", ".join(sorted(p.name for p in OUT.iterdir())))
