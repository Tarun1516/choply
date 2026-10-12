#!/usr/bin/env python3
"""Render a brand-preview sheet for the proposed logo colour (#2a3b19) against the
locked Choply palette (packages/config/src/theme/tokens.ts).

Font note: the sheet is drawn with DejaVu Sans Bold because 'SK Quadrica' is not
installed on this machine. Colour decisions are font-independent; re-render with
the real TTF once it is licensed and dropped into apps/mobile/assets/fonts/.

Usage:  python3 assets/brand/make_logo_color_preview.py
Output: assets/brand/logo-color-preview.png
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent / "logo-color-preview.png"

# --- locked palette (docs/11-Design-System.md SS2.6) ---
SAFFRON = "#E85D04"
TURMERIC = "#F4A261"
TEAL = "#0F766E"
FLOUR = "#FFFBF7"
CREAM = "#FFFFFF"
CAST_IRON = "#1C1917"
DARK_BG = "#0C0A09"
DARK_SURFACE = "#1C1917"
COCOA = "#57534E"

PROPOSED = "#2A3B19"  # candidate dark green
MUTED_HERB = "#3F5A28"  # lifted variant (see notes)

BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def font(px: int, bold: bool = True) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(BOLD if bold else REG, px)


def wcag(c1: str, c2: str) -> float:
    def lum(h):
        h = h.lstrip("#")
        ch = [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]
        ch = [(v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4) for v in ch]
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]

    a, b = sorted([lum(c1), lum(c2)], reverse=True)
    return (a + 0.05) / (b + 0.05)


W, H = 1240, 1120
img = Image.new("RGB", (W, H), FLOUR)
d = ImageDraw.Draw(img)

d.text((40, 28), "Choply — logo colour trial: #2A3B19 dark green", font=font(30), fill=CAST_IRON)
d.text(
    (40, 68),
    "drawn with DejaVu Sans Bold (SK Quadrica not installed) · colours are the locked DS palette",
    font=font(15, bold=False),
    fill=COCOA,
)

y = 118


def band(title: str, note: str, bg: str, tiles: list[tuple[str, str, str]], hgt: int = 150):
    """tiles = [(wordmark text, hex colour, caption)]"""
    global y
    d.text((40, y), title, font=font(17), fill=CAST_IRON)
    d.text((40, y + 24), note, font=font(14, bold=False), fill=COCOA)
    ty = y + 52
    tw = (W - 80 - 20 * (len(tiles) - 1)) / len(tiles)
    for i, (label, colour, caption) in enumerate(tiles):
        x0 = 40 + i * (tw + 20)
        ring = "#44403C" if bg == DARK_BG else "#E7E0D8"
        d.rounded_rectangle([x0, ty, x0 + tw, ty + hgt], radius=14, fill=bg, outline=ring, width=1)
        f = font(46)
        d.text((x0 + 24, ty + 44), label, font=f, fill=colour)
        d.text((x0 + 24, ty + hgt - 28), caption, font=font(13, bold=False), fill="#A8A29E" if bg == DARK_BG else COCOA)
    y += hgt + 94


band(
    "1 · Light mode wordmark (background flour #FFFBF7)",
    "Both pass AA for body text; the green is 3.4x quieter than cast-iron ink.",
    CREAM,
    [
        ("Choply", PROPOSED, f"#2A3B19 · {wcag(PROPOSED, CREAM):.1f}:1 on cream"),
        ("Choply", SAFFRON, f"#E85D04 · {wcag(SAFFRON, CREAM):.1f}:1 (current brand)"),
        ("Choply", CAST_IRON, f"#1C1917 · {wcag(CAST_IRON, CREAM):.1f}:1 (DS text ink)"),
    ],
)

band(
    "2 · Dark mode wordmark (background #0C0A09)",
    "The failure case: a dark-green wordmark on a dark canvas is unreadable — you need a light variant.",
    DARK_BG,
    [
        ("Choply", PROPOSED, f"#2A3B19 · {wcag(PROPOSED, DARK_BG):.1f}:1  ← fails"),
        ("Choply", TURMERIC, f"#F4A261 · {wcag(TURMERIC, DARK_BG):.1f}:1  (darkPrimary-ish)"),
        ("Choply", "#DCE8CE", f"#DCE8CE · {wcag('#DCE8CE', DARK_BG):.1f}:1  (tinted green)"),
    ],
)

# 3 · app-icon tiles
d.text((40, y), "3 · App icon / adaptive-icon field", font=font(17), fill=CAST_IRON)
d.text((40, y + 24), "Green as the icon background + a warm glyph = the pairing that actually holds up.", font=font(14, bold=False), fill=COCOA)
iy = y + 56
tile = 132
icons = [
    (SAFFRON, f"glyph #E85D04 · {wcag(SAFFRON, PROPOSED):.1f}:1"),
    (TURMERIC, f"glyph #F4A261 · {wcag(TURMERIC, PROPOSED):.1f}:1  ← best"),
    (CREAM, f"glyph #FFFFFF · {wcag(CREAM, PROPOSED):.1f}:1"),
    (TEAL, f"teal on green · {wcag(TEAL, PROPOSED):.1f}:1  ← avoid"),
]
for i, (glyph, caption) in enumerate(icons):
    x0 = 40 + i * 250
    d.rounded_rectangle([x0, iy, x0 + tile, iy + tile], radius=26, fill=PROPOSED)
    # crude pan/leaf glyph placeholder
    d.ellipse([x0 + 34, iy + 34, x0 + 98, iy + 98], outline=glyph, width=9)
    d.line([x0 + 66, iy + 98, x0 + 66, iy + 116], fill=glyph, width=9)
    head, _, tail = caption.partition(" \u00b7 ")
    d.text((x0, iy + tile + 10), head, font=font(13, bold=False), fill=COCOA)
    d.text((x0, iy + tile + 30), ("\u00b7 " + tail) if tail else "", font=font(13, bold=False), fill=COCOA)
y = iy + tile + 74

# 4 · where it can safely live
d.text((40, y), "4 · Safe secondary uses", font=font(17), fill=CAST_IRON)
y += 34
chips = [
    (PROPOSED, CREAM, "footer / hero band"),
    (PROPOSED, TURMERIC, "band + turmeric label"),
    ("#E4EEDB", PROPOSED, "soft-green chip"),
    (FLOUR, PROPOSED, "outlined wordmark"),
]
cx = 40
for bgc, txt, label in chips:
    w = 250
    d.rounded_rectangle([cx, y, cx + w, y + 62], radius=31, fill=bgc, outline="#E7E0D8")
    d.text((cx + 22, y + 18), label, font=font(16), fill=txt)
    cx += w + 18

d.text(
    (40, H - 46),
    "rule of thumb: #2A3B19 = deep neutral (wordmark, icon field, dark bands). Saffron #E85D04 keeps the CTA / primary-button job.",
    font=font(15, bold=False),
    fill=PROPOSED,
)

OUT.parent.mkdir(parents=True, exist_ok=True)
img.save(OUT)
print(OUT)
