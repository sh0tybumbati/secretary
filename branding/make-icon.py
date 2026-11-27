#!/usr/bin/env python3
"""Generates Hisho's icon (branding/hisho-icon.svg, plus hisho-icon-small.svg for tiny sizes).

A blue app tile with a white speech bubble holding the kanji 秘 (the first character of 秘書,
"secretary"), and a small vermilion badge - the seal-red accent. The glyph is converted to
an outline from Noto Sans CJK JP Bold (SIL OFL), so the SVG has no font dependency.

    python3 branding/make-icon.py && branding/export.sh
Needs: fonttools.
"""
import pathlib
from fontTools.ttLib import TTCollection
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen

FONT = "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc"
GLYPH = "秘"
here = pathlib.Path(__file__).parent

def glyph_path(target_h, cx, cy):
    ttc = TTCollection(FONT)
    font = next(f for f in ttc.fonts if "JP" in f["name"].getDebugName(1))
    gs = font.getGlyphSet()
    name = font.getBestCmap()[ord(GLYPH)]
    bp = BoundsPen(gs); gs[name].draw(bp)
    x0, y0, x1, y1 = bp.bounds
    s = target_h / (y1 - y0)
    # font y is up, SVG y is down; centre the glyph's ink box on (cx, cy)
    tx = cx - s * (x0 + x1) / 2
    ty = cy + s * (y0 + y1) / 2
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.1f}")
    gs[name].draw(TransformPen(pen, (s, 0, 0, -s, tx, ty)))
    return pen.getCommands()

def svg(small=False):
    # Bubble geometry on a 1024 grid. The small variant drops the badge and enlarges the bubble.
    if small:
        bx, by, bw, bh, br = 120, 150, 784, 600, 150
        tail = "M 280 700 L 222 878 L 470 700 Z"
        gh, gcx, gcy = 470, 512, 450
    else:
        bx, by, bw, bh, br = 176, 196, 672, 520, 132
        tail = "M 296 680 L 244 838 L 470 684 Z"
        gh, gcx, gcy = 390, 512, 450

    d = glyph_path(gh, gcx, gcy)
    badge = "" if small else '<circle cx="816" cy="232" r="76" fill="#e23d2e"/>'
    ring = "" if small else '<circle cx="816" cy="232" r="98" fill="#2563eb"/>'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <title>Hisho 秘書</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4d8ef7"/>
      <stop offset="1" stop-color="#1d4ed8"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" rx="230" fill="url(#bg)"/>
  <rect x="{bx}" y="{by}" width="{bw}" height="{bh}" rx="{br}" fill="#fff"/>
  <path d="{tail}" fill="#fff" stroke="#fff" stroke-width="40" stroke-linejoin="round"/>
  <path d="{d}" fill="#1d4ed8"/>
  {ring}{badge}
</svg>
'''

(here / "hisho-icon.svg").write_text(svg(False), encoding="utf-8")
(here / "hisho-icon-small.svg").write_text(svg(True), encoding="utf-8")
print("wrote hisho-icon.svg, hisho-icon-small.svg")
