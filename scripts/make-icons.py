#!/usr/bin/env python3
"""Generate all app icons from the brand logo (line-art "PDF" mark).

Usage: python3 scripts/make-icons.py      (needs Pillow + numpy)

Source: scripts/assets/logo-source.jpg — a grayscale crop of the supplied logo
(black hand-drawn outline letters "PDF" + "PDF" wordmark + tagline on textured
paper). The paper texture is removed by turning darkness into a soft alpha
(anti-aliased, no hard threshold); strokes are thickened for small sizes so the
mark stays legible.

Outputs (public/icons/):
  icon-192.png, icon-512.png          purpose "any": the P file icon (below), transparent
  maskable-192.png, maskable-512.png  P file icon on a full-bleed graphite tile, inside the safe zone
  apple-touch-icon.png (180)          same, opaque (iOS rounds it itself)
  favicon.ico (16/32/48), favicon-32.png   the P file icon's small variant
  file-pdf-{32,48,256,512}.png, file-pdf.ico
                                      graphite page + tape-yellow badge with a graphite "P"
                                      (manifest file_handlers icons / Windows .pdf file-type icon)
  drive-{16,32,48,96,128,256}.png     the P file icon, uploaded by hand to the Google consoles
                                      (docs/google-drive-setup.md)
  logo-mark-white.png / @2x           white line-art mark only (no "PDF" caption, no tagline),
                                      for the dark start / login / download pages
Also docs/assets/google-drive/banner-220x140.png, the Marketplace card banner.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "scripts" / "assets" / "logo-source.jpg"
OUT = ROOT / "public" / "icons"
DRIVE_BANNER = ROOT / "docs" / "assets" / "google-drive" / "banner-220x140.png"
BANNER_FONT = ROOT / "src" / "export" / "fonts" / "Alef-Bold.ttf"

INK = (17, 17, 17)
SS = 4                        # supersampling for shapes

# Regions in source-crop coordinates (scripts/assets/logo-source.jpg, 1080x845).
SMUDGE_BOX = (960, 765, 1050, 835)     # pen smudge across "IO" in the tagline


# ---------------------------------------------------------------- extraction

def load_alpha() -> np.ndarray:
    """Soft ink alpha in [0,1]: paper (>= ~232 gray) -> 0, ink (<= ~80) -> 1."""
    g = np.asarray(Image.open(SRC).convert("L")).astype(np.float32)
    a = np.clip((228.0 - g) / 148.0, 0.0, 1.0)
    a = a * a * (3 - 2 * a)            # smoothstep falloff keeps AA edges soft
    x0, y0, x1, y1 = SMUDGE_BOX        # stricter threshold inside the smudge
    sub = g[y0:y1, x0:x1]
    a[y0:y1, x0:x1] = np.clip((105.0 - sub) / 55.0, 0.0, 1.0)
    # the smudge broke the diagonal of the "N": erase it and redraw it cleanly
    a[780:826, 992:1011] = 0
    fix = Image.new("L", (a.shape[1] * SS, a.shape[0] * SS), 0)
    fd = ImageDraw.Draw(fix)
    fd.line([(999 * SS, 784 * SS), (999 * SS, 822 * SS)], fill=255, width=3 * SS)          # left stem
    fd.line([(999.5 * SS, 785 * SS), (1011.5 * SS, 821 * SS)], fill=255, width=3 * SS)   # diagonal
    fix = np.asarray(fix.resize((a.shape[1], a.shape[0]), Image.LANCZOS)).astype(np.float32) / 255
    np.maximum(a, fix, out=a)
    a[a < 0.04] = 0.0
    return a


def bbox_crop(a: np.ndarray) -> np.ndarray:
    ys, xs = np.nonzero(a > 0.1)
    return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def wordmark_alpha(a: np.ndarray) -> np.ndarray:
    return bbox_crop(a)


SRC_STROKE = 5.0  # measured line width in the source crop (px)


def maxpool(a: np.ndarray, k: int) -> np.ndarray:
    h, w = a.shape
    h2, w2 = -(-h // k) * k, -(-w // k) * k
    p = np.zeros((h2, w2), a.dtype)
    p[:h, :w] = a
    return p.reshape(h2 // k, k, w2 // k, k).max(axis=(1, 3))


def dilate(a: np.ndarray, r: float) -> np.ndarray:
    """Grey dilation with a disk of radius r (px)."""
    if r <= 0.25:
        return a
    ri = int(np.ceil(r))
    out = a.copy()
    pad = np.pad(a, ri)
    h, w = a.shape
    for dy in range(-ri, ri + 1):
        for dx in range(-ri, ri + 1):
            d = (dx * dx + dy * dy) ** 0.5
            if d > r + 0.5:
                continue
            wgt = min(1.0, r + 0.5 - d)  # soft disk edge
            np.maximum(out, pad[ri + dy:ri + dy + h, ri + dx:ri + dx + w] * wgt, out=out)
    return out


def render(alpha: np.ndarray, width: int, stroke: float) -> Image.Image:
    """Scale the alpha map to `width` px wide with lines ~`stroke` px thick.

    Works at 4x the target: area-preserving max-pool (thin lines survive), disk
    dilation to the wanted thickness, then a high-quality downscale (keeps AA).
    """
    h0, w0 = alpha.shape
    inter_w = width * 4
    scale = inter_w / w0
    if scale < 1:
        k = max(1, int(round(1 / scale)))
        a = maxpool(alpha, k)
        native = max(1.0, SRC_STROKE / k)
    else:
        a = alpha
        native = SRC_STROKE
    img = Image.fromarray((a * 255).astype(np.uint8))
    ih = max(1, round(h0 * inter_w / w0))
    img = img.resize((inter_w, ih), Image.LANCZOS)
    native_inter = native * inter_w / a.shape[1]
    want = stroke * 4
    a = np.asarray(img).astype(np.float32) / 255
    a = dilate(a, (want - native_inter) / 2)
    img = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    return img.resize((width, max(1, round(ih / 4))), Image.LANCZOS)


def stroke_for(size: int) -> float:
    """Target line thickness (px) for an icon `size` px tall/wide."""
    if size <= 16:
        return 0.85
    if size <= 32:
        return 0.95
    if size <= 48:
        return 1.15
    if size <= 64:
        return 1.5
    return min(3.6, 0.8 + size * 0.0058)


def colored(a: Image.Image, rgb) -> Image.Image:
    layer = Image.new("RGBA", a.size, rgb + (0,))
    layer.putalpha(a)
    return layer


# ---------------------------------------------------------------- app icons
# Since 2026-12-06 (owner: "בכל מקום") the app icon is the .pdf file icon below, everywhere: PWA
# (any + maskable), apple-touch-icon, favicons and, through desktop/scripts/make-icons.py, the
# desktop app. Opaque tiles (maskable, iOS) put it on graphite-900. The line-art logo stays the
# page logo (logo-mark-white*.png).
APP_TILE = (23, 25, 28)       # graphite-900


def icon_any(size: int) -> Image.Image:
    return file_icon(size)


def _on_tile(size: int, frac: float) -> Image.Image:
    """The file icon, cropped to its drawing and centred on an opaque graphite tile."""
    tile = Image.new("RGBA", (size, size), APP_TILE + (255,))
    mark = file_icon(round(size * frac * 1.12))
    mark = mark.crop(mark.getbbox())
    s = size * frac / max(mark.size)
    mark = mark.resize((max(1, round(mark.width * s)), max(1, round(mark.height * s))), Image.LANCZOS)
    tile.alpha_composite(mark, ((size - mark.width) // 2, (size - mark.height) // 2))
    return tile


def icon_maskable(size: int) -> Image.Image:
    return _on_tile(size, 0.56)  # inside the 80% safe-zone circle


def apple_touch_icon(size: int = 180) -> Image.Image:
    return _on_tile(size, 0.72).convert("RGB")  # iOS rounds the corners itself


# .pdf file icon "תג אפליקציה" (owner's pick 2026-12-06, option 10 of 10, design "גרפיט וסרט מדידה"):
# graphite page with a folded corner and faint text lines, a tape-yellow rounded badge at the
# bottom left carrying a graphite "P". Geometry in a 256-unit box (scripts/assets/file-pdf.svg is the
# same drawing as SVG). At 40 px and below the text lines go, the badge and P grow, the rim thickens.
FILE_PAGE = (34, 37, 42)      # graphite-800
FILE_FOLD = (58, 63, 70)      # graphite-700
FILE_RIM = (90, 96, 104)
FILE_LINES = (169, 165, 156)  # graphite-400, at 70%
FILE_BADGE = (224, 168, 0)    # tape yellow
FILE_INK = (23, 25, 28)       # graphite-900
FILE_UNITS = 256
FILE_SS = 1024                # drawing size before the downscale


def _shape(fn) -> np.ndarray:
    """A boolean mask (FILE_SS²) drawn by fn(draw, k) in 256-unit coordinates (k = px per unit)."""
    im = Image.new("L", (FILE_SS, FILE_SS), 0)
    fn(ImageDraw.Draw(im), FILE_SS / FILE_UNITS)
    return np.asarray(im) > 127


def _disc_filter(mask: np.ndarray, r: int, grow: bool) -> np.ndarray:
    im = Image.fromarray((mask * 255).astype(np.uint8))
    im = im.filter(ImageFilter.MaxFilter(2 * r + 1) if grow else ImageFilter.MinFilter(2 * r + 1))
    return np.asarray(im) > 127


def file_icon(size: int) -> Image.Image:
    small = size <= 40
    k = FILE_SS / FILE_UNITS
    rim = 12 if small else 6                       # stroke width, units (centred on the edge)

    def page(d, k):
        d.rounded_rectangle([44 * k, 20 * k, 212 * k, 236 * k], radius=10 * k, fill=255)
        d.polygon([(160 * k, 20 * k - 1), (213 * k, 20 * k - 1), (213 * k, 72 * k)], fill=0)
        d.polygon([(160 * k, 20 * k), (212 * k, 72 * k), (160 * k, 72 * k)], fill=255)

    def fold(d, k):
        d.polygon([(160 * k, 20 * k), (212 * k, 72 * k), (170 * k, 72 * k), (160 * k, 62 * k)], fill=255)
        d.pieslice([160 * k, 52 * k, 180 * k, 72 * k], 90, 180, fill=255)

    pm, fm = _shape(page), _shape(fold)
    r = max(1, round(rim / 2 * k))
    rgba = np.zeros((FILE_SS, FILE_SS, 4), np.uint8)

    def paint(mask, rgb, a=255):
        rgba[mask] = rgb + (a,)

    outline = (_disc_filter(pm, r, True) & ~_disc_filter(pm, r, False)) | (_disc_filter(fm, r, True) & ~_disc_filter(fm, r, False) & _disc_filter(pm, r, True))
    paint(pm, FILE_PAGE)
    paint(fm & pm, FILE_FOLD)
    if not small:
        lines = _shape(lambda d, k: [d.rounded_rectangle([x * k, y * k, (x + w) * k, (y + 10) * k], radius=5 * k, fill=255)
                                      for x, y, w in ((70, 50, 80), (70, 76, 118), (172, 104, 16), (172, 130, 16))])
        a = 0.7
        rgba[lines & pm, :3] = (np.array(FILE_PAGE) * (1 - a) + np.array(FILE_LINES) * a).astype(np.uint8)
    paint(outline, FILE_RIM)

    if small:
        box, rad, sw = (14, 82, 174, 242), 30, 12
        P = dict(x=46, y=100, xr=102, yb=180, r=40, stem=80, bottom=224, hole=(134, 146), hr=6)
    else:
        box, rad, sw = (22, 98, 162, 238), 26, 8
        P = dict(x=54, y=120, xr=100, yb=184, r=32, stem=80, bottom=220, hole=(146, 158), hr=6)
    bx0, by0, bx1, by1 = box
    badge_out = _shape(lambda d, k: d.rounded_rectangle([(bx0 - sw / 2) * k, (by0 - sw / 2) * k, (bx1 + sw / 2) * k, (by1 + sw / 2) * k], radius=(rad + sw / 2) * k, fill=255))
    badge_in = _shape(lambda d, k: d.rounded_rectangle([(bx0 + sw / 2) * k, (by0 + sw / 2) * k, (bx1 - sw / 2) * k, (by1 - sw / 2) * k], radius=(rad - sw / 2) * k, fill=255))
    paint(badge_out, FILE_INK)
    paint(badge_in, FILE_BADGE)

    def p_outer(d, k):
        cy = (P["y"] + P["yb"]) / 2
        d.rectangle([P["x"] * k, P["y"] * k, P["xr"] * k, P["yb"] * k], fill=255)
        d.ellipse([(P["xr"] - P["r"]) * k, (cy - P["r"]) * k, (P["xr"] + P["r"]) * k, (cy + P["r"]) * k], fill=255)
        d.rectangle([P["x"] * k, P["yb"] * k, P["stem"] * k, P["bottom"] * k], fill=255)

    def p_hole(d, k):
        h0, h1 = P["hole"]
        cy = (h0 + h1) / 2
        d.rectangle([P["stem"] * k, h0 * k, P["xr"] * k, h1 * k], fill=255)
        d.ellipse([(P["xr"] - P["hr"]) * k, (cy - P["hr"]) * k, (P["xr"] + P["hr"]) * k, (cy + P["hr"]) * k], fill=255)

    paint(_shape(p_outer) & ~_shape(p_hole), FILE_INK)
    img = Image.fromarray(rgba, "RGBA")
    # premultiplied downscale: no dark fringes on transparent edges
    return img.resize((size, size), Image.LANCZOS, reducing_gap=3.0)


def drive_banner() -> Image.Image:
    """Marketplace card banner, 220x140: the P icon over the app name on graphite."""
    k = 4
    im = Image.new("RGBA", (220 * k, 140 * k), APP_TILE + (255,))
    mark = file_icon(84 * k)
    mark = mark.crop(mark.getbbox())
    im.alpha_composite(mark, ((im.width - mark.width) // 2, 16 * k))
    ImageDraw.Draw(im).text((im.width // 2, 114 * k), "Advanced PDF", anchor="mm", fill=(241, 245, 249),
                            font=ImageFont.truetype(str(BANNER_FONT), 19 * k))
    return im.convert("RGB").resize((220, 140), Image.LANCZOS)


def _largest_component(mask: np.ndarray) -> np.ndarray:
    """Boolean mask of the largest 8-connected component (pure numpy/BFS, no scipy)."""
    from collections import deque
    h, w = mask.shape
    lab = np.zeros((h, w), np.int32)
    best, best_n, n = None, 0, 0
    for y, x in zip(*np.nonzero(mask)):
        if lab[y, x]:
            continue
        n += 1
        lab[y, x] = n
        q, count = deque([(y, x)]), 0
        while q:
            cy, cx = q.popleft()
            count += 1
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not lab[ny, nx]:
                        lab[ny, nx] = n
                        q.append((ny, nx))
        if count > best_n:
            best, best_n = n, count
    return lab == best


def crop_mark_only(src: Path, dst: Path) -> None:
    """Keep only the line-art mark: drop the tagline row and the separate "PDF" letters
    under it (everything except the largest connected shape), then crop tight."""
    im = Image.open(src).convert("RGBA")
    arr = np.array(im)
    keep = _largest_component(arr[:, :, 3] > 30)
    # Grow by 2px so the anti-aliased edge of the mark survives.
    h, w = keep.shape
    padded = np.pad(keep, 2)
    grown = np.zeros_like(keep)
    for dy in range(5):
        for dx in range(5):
            grown |= padded[dy:dy + h, dx:dx + w]
    arr[:, :, 3] = np.where(grown, arr[:, :, 3], 0)
    out = Image.fromarray(arr)
    out.crop(out.getbbox()).save(dst, optimize=True)


def wordmark_white(w_alpha: np.ndarray, width: int) -> Image.Image:
    a = render(w_alpha, width, max(1.6, width / 330))
    return colored(a, (241, 245, 249))  # slate-100


# ---------------------------------------------------------------- main

def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    a = load_alpha()
    wm = wordmark_alpha(a)

    for s in (192, 512):
        icon_any(s).save(OUT / f"icon-{s}.png", optimize=True)
        icon_maskable(s).save(OUT / f"maskable-{s}.png", optimize=True)
    apple_touch_icon().save(OUT / "apple-touch-icon.png", optimize=True)

    fav = {s: icon_any(s) for s in (16, 32, 48)}
    fav[32].save(OUT / "favicon-32.png", optimize=True)
    fav[48].save(OUT / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48)],
                 append_images=[fav[16], fav[32]])

    for s in (32, 48, 256, 512):
        file_icon(s).save(OUT / f"file-pdf-{s}.png", optimize=True)
    for s in (16, 32, 48, 96, 128, 256):
        file_icon(s).save(OUT / f"drive-{s}.png", optimize=True)
    drive_banner().save(DRIVE_BANNER, optimize=True)
    # Windows .pdf file-type icon (installer DefaultIcon): every size drawn natively, not scaled.
    ico_sizes = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
    frames = [file_icon(s) for s in ico_sizes]
    frames[-1].save(OUT / "file-pdf.ico", format="ICO", sizes=[(s, s) for s in ico_sizes],
                    append_images=frames[:-1])

    wordmark_white(wm, 560).save(OUT / "logo-wordmark-white.png", optimize=True)
    # 2x for the large logo on /download and /login (srcset); ~ the source crop's resolution.
    wordmark_white(wm, 1120).save(OUT / "logo-wordmark-white@2x.png", optimize=True)
    # Line-art mark only (the small "PDF" caption and the tagline are dropped; pages render the
    # tagline as HTML text). The full wordmark is only an intermediate and is not shipped.
    for name in ("logo-wordmark-white.png", "logo-wordmark-white@2x.png"):
        crop_mark_only(OUT / name, OUT / name.replace("wordmark-white", "mark-white"))
        (OUT / name).unlink()
    print("wrote", ", ".join(sorted(p.name for p in OUT.iterdir())))


if __name__ == "__main__":
    main()
