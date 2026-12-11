#!/usr/bin/env python3
# Windows icon set, made from the blue bubble app icon (build/icon-1024.png).
#
#   build/icon.ico                       app/installer icon, 16-256 px
#   build/win/tray.png (+@2x)            tray icon, 16 px / 32 px
#   build/win/tray-unread.png (+@2x)     tray icon with a red unread dot
#   build/win/badge-<1..9>.png (+@2x)    taskbar overlay badges (red circle,
#   build/win/badge-9plus.png (+@2x)     white number), 16 px / 32 px
#   build/win/badge-dot.png (+@2x)       overlay for "unread, no count"
#
# Electron's nativeImage picks the @2x file on 200% displays.
#
# Run from the repo root:  uv run --with pillow design/icons/gen-windows.py
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "build", "icon-1024.png")
OUT = os.path.join(ROOT, "build", "win")
RED = (224, 48, 60, 255)
WHITE = (255, 255, 255, 255)
FONTS = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",  # macOS
    "C:/Windows/Fonts/arialbd.ttf",                        # Windows
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
SS = 8  # supersampling factor for crisp small shapes


def font(px):
    for f in FONTS:
        if os.path.isfile(f):
            return ImageFont.truetype(f, px)
    sys.exit("FAIL: no bold font found (looked for %s)" % ", ".join(FONTS))


def app_icon():
    img = Image.open(SRC).convert("RGBA")
    # The Mac icon keeps Apple's grid margin; Windows icons fill more of the
    # square, so crop to the tile plus its shadow.
    return img.crop((64, 64, 960, 960))


def scaled(img, px):
    return img.resize((px, px), Image.Resampling.LANCZOS)


def with_dot(img, px):
    """img at px size with a red unread dot in the bottom-right corner."""
    big = scaled(img, px * SS)
    d = ImageDraw.Draw(big)
    r = px * SS * 0.24
    cx = cy = px * SS - r - SS * 0.25
    d.ellipse((cx - r - SS, cy - r - SS, cx + r + SS, cy + r + SS), fill=WHITE)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=RED)
    return big.resize((px, px), Image.Resampling.LANCZOS)


def badge(text, px):
    """Red circle with white text (empty text = plain dot), px square."""
    n = px * SS
    big = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    d.ellipse((0, 0, n - 1, n - 1), fill=RED)
    if text:
        size = n * (0.72 if len(text) == 1 else 0.5)
        f = font(int(size))
        l, t, r, b = d.textbbox((0, 0), text, font=f)
        d.text(((n - (r - l)) / 2 - l, (n - (b - t)) / 2 - t), text, font=f, fill=WHITE)
    return big.resize((px, px), Image.Resampling.LANCZOS)


def save_pair(name, make):
    make(16).save(os.path.join(OUT, f"{name}.png"))
    make(32).save(os.path.join(OUT, f"{name}@2x.png"))


def main():
    if not os.path.isfile(SRC):
        sys.exit(f"FAIL: missing {SRC}")
    os.makedirs(OUT, exist_ok=True)
    icon = app_icon()

    sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    scaled(icon, 256).save(os.path.join(ROOT, "build", "icon.ico"),
                           sizes=[(s, s) for s in sizes])

    save_pair("tray", lambda px: scaled(icon, px))
    save_pair("tray-unread", lambda px: with_dot(icon, px))
    for i in range(1, 10):
        save_pair(f"badge-{i}", lambda px, i=i: badge(str(i), px))
    save_pair("badge-9plus", lambda px: badge("9+", px))
    save_pair("badge-dot", lambda px: badge("", px))
    print("OK: build/icon.ico and build/win/*.png")


if __name__ == "__main__":
    main()
