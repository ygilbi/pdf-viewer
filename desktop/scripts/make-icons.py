#!/usr/bin/env python3
"""Build the Windows icons for the desktop app from the web app's icons.

Usage: python3 desktop/scripts/make-icons.py      (needs Pillow)

  desktop/build/icon.ico      app / installer / shortcut icon, 16..256
                              (16/32/48 frames come from public/icons/favicon.ico, which
                              scripts/make-icons.py renders with thickened strokes; the
                              larger frames are downscaled from icon-512.png)
  desktop/build/file-pdf.ico  .pdf file-type icon (copied from public/icons/file-pdf.ico)
  desktop/build/icon.icns     macOS app icon (from icon-512.png)
  desktop/build/file-pdf.icns macOS .pdf document icon (from file-pdf-512.png)
  desktop/build/installerSidebar.bmp  164x314 art for the installer's welcome / finish pages
  desktop/build/installerHeader.bmp   150x57 header art for the installer's progress page
                              (graphite drawing-sheet grid + the P icon; 24-bit BMP, NSIS / MUI2 sizes)

Re-run after `python3 scripts/make-icons.py` changes the logo.
"""
import shutil
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
ICONS = ROOT / "public" / "icons"
OUT = ROOT / "desktop" / "build"
SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
# Installer palette = MUI_BGCOLOR / MUI_TEXTCOLOR in desktop/build/installer.nsh
GRAPHITE_900 = (23, 25, 28)   # 17191C
GRID = (34, 37, 42)           # graphite-800, the drawing-sheet grid
TAPE = (224, 168, 0)          # E0A800


def _sheet(w: int, h: int, step: int) -> Image.Image:
    """Graphite background with a faint drawing-sheet grid (every 4th line a touch brighter)."""
    img = Image.new("RGB", (w, h), GRAPHITE_900)
    d = ImageDraw.Draw(img)
    major = tuple(c + 8 for c in GRID)
    for i, x in enumerate(range(step // 2, w, step)):
        d.line([(x, 0), (x, h)], fill=major if i % 4 == 0 else GRID)
    for i, y in enumerate(range(step // 2, h, step)):
        d.line([(0, y), (w, y)], fill=major if i % 4 == 0 else GRID)
    return img


def _paste_icon(img: Image.Image, icon: Image.Image, cx: int, cy: int, size: int) -> None:
    ic = icon.resize((size, size), Image.LANCZOS)
    # A graphite "clearing" around the icon so the grid does not run through it.
    pad = size // 6
    ImageDraw.Draw(img).rectangle(
        [cx - size // 2 - pad, cy - size // 2 - pad, cx + size // 2 + pad, cy + size // 2 + pad], fill=GRAPHITE_900)
    img.paste(ic, (cx - size // 2, cy - size // 2), ic)


def installer_art(big: Image.Image) -> None:
    side = _sheet(164, 314, 12)
    _paste_icon(side, big, 82, 112, 88)
    d = ImageDraw.Draw(side)
    d.rectangle([58, 176, 105, 179], fill=TAPE)       # a short tape-yellow rule under the icon
    side.save(OUT / "installerSidebar.bmp", format="BMP")
    head = Image.new("RGB", (150, 57), GRAPHITE_900)
    _paste_icon(head, big, 150 - 8 - 20, 28, 40)
    head.save(OUT / "installerHeader.bmp", format="BMP")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    big = Image.open(ICONS / "icon-512.png").convert("RGBA")
    fav = Image.open(ICONS / "favicon.ico")
    small = {}
    for s in fav.info.get("sizes", ()):  # exact hand-tuned small frames
        fav.size = s
        small[s[0]] = fav.convert("RGBA").copy()
    frames = []
    for n in SIZES:
        frames.append(small[n] if n in small else big.resize((n, n), Image.LANCZOS))
    largest = frames[-1]
    largest.save(OUT / "icon.ico", format="ICO", sizes=[(n, n) for n in SIZES], append_images=frames[:-1])
    shutil.copyfile(ICONS / "file-pdf.ico", OUT / "file-pdf.ico")
    # macOS (electron-builder maps fileAssociations' file-pdf.ico to file-pdf.icns on mac)
    big.save(OUT / "icon.icns", format="ICNS")
    Image.open(ICONS / "file-pdf-512.png").convert("RGBA").save(OUT / "file-pdf.icns", format="ICNS")
    # Linux / `electron .` window icon
    big.resize((256, 256), Image.LANCZOS).save(OUT / "icon.png")
    installer_art(big)
    print("wrote", OUT / "icon.ico", Image.open(OUT / "icon.ico").info["sizes"])


if __name__ == "__main__":
    main()
