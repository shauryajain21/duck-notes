"""Draws the full-bleed iOS / PWA app icons (matching mac/make-icon.py's warm-white tile
and folded page with heading, ticked to-do, highlight, and lines) and writes PNGs to public/pwa/."""
import os
from PIL import Image, ImageDraw, ImageFilter

S = 2048  # draw at 2x of 1024, then downsample for crisp edges
k = S / 1024


def px(v):
    return int(round(v * k))


def rounded(size, box, radius, fill):
    layer = Image.new('RGBA', size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).rounded_rectangle(box, radius=radius, fill=fill)
    return layer


def vertical_gradient(w, h, top, bottom):
    g = Image.new('RGBA', (w, h))
    d = ImageDraw.Draw(g)
    for y in range(h):
        t = y / (h - 1)
        d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,))
    return g


def draw_icon(page_scale=1.0):
    # Full-bleed opaque warm-white gradient (iOS applies its own squircle mask; transparency turns black).
    img = vertical_gradient(S, S, (0xFF, 0xFD, 0xF9), (0xEC, 0xE5, 0xD9))

    # Page geometry centered at (512, 512), scaled slightly larger than macOS since there's no outer inset.
    pw = 540 * page_scale
    ph = 650 * page_scale
    cx, cy = 512, 512
    x1, y1 = px(cx - pw / 2), px(cy - ph / 2)
    x2, y2 = px(cx + pw / 2), px(cy + ph / 2)
    page = (x1, y1, x2, y2)
    page_r = px(44 * page_scale)
    fold = px(104 * page_scale)

    cut = [(x2 - fold, y1 - 4), (x2 + 4, y1 - 4), (x2 + 4, y1 + fold)]
    page_mask = rounded((S, S), page, page_r, (255, 255, 255, 255)).split()[3]
    ImageDraw.Draw(page_mask).polygon(cut, fill=0)

    # Soft drop shadow under the page
    shadow_mask = page_mask.transform((S, S), Image.AFFINE, (1, 0, 0, 0, 1, -px(16 * page_scale)))
    shadow_layer = Image.new('RGBA', (S, S), (70, 50, 30, 62))
    shadow_layer.putalpha(shadow_mask.point(lambda a: a * 62 // 255))
    img.alpha_composite(shadow_layer.filter(ImageFilter.GaussianBlur(px(24 * page_scale))))
    img.paste(Image.new('RGBA', (S, S), (255, 255, 255, 255)), (0, 0), page_mask)

    # Folded corner triangle + subtle crease shadow
    fold_tri = [(x2 - fold, y1), (x2 - fold + px(11 * page_scale), y1 + fold - px(11 * page_scale)), (x2, y1 + fold)]
    fs = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(fs).polygon([(x, y + px(7 * page_scale)) for x, y in fold_tri], fill=(70, 50, 30, 52))
    img.alpha_composite(fs.filter(ImageFilter.GaussianBlur(px(7 * page_scale))))
    d = ImageDraw.Draw(img)
    d.polygon(fold_tri, fill=(0xEF, 0xE8, 0xDC, 255))

    ink = (0x37, 0x35, 0x2F, 255)
    line = (0xD9, 0xD2, 0xC6, 255)
    accent = (0x8A, 0x6A, 0x4F, 255)
    mark = (0xFB, 0xE3, 0x8E, 255)

    def sp(v):
        return px(v * page_scale)

    left = x1 + sp(66)

    # Heading
    hy = y1 + sp(96)
    d.rounded_rectangle((left, hy, left + sp(270), hy + sp(37)), radius=sp(18), fill=ink)

    # Ticked to-do
    box_top = y1 + sp(202)
    d.rounded_rectangle((left, box_top, left + sp(50), box_top + sp(50)), radius=sp(12), fill=accent)
    d.line(
        [(left + sp(12), box_top + sp(26)), (left + sp(22), box_top + sp(36)), (left + sp(39), box_top + sp(15))],
        fill=(255, 255, 255, 255), width=sp(7.5), joint='curve'
    )
    d.rounded_rectangle((left + sp(76), box_top + sp(16), left + sp(325), box_top + sp(34)), radius=sp(9), fill=line)

    # Highlighted line
    hl_top = y1 + sp(304)
    d.rounded_rectangle((left - sp(9), hl_top - sp(13), left + sp(344), hl_top + sp(32)), radius=sp(11), fill=mark)
    d.rounded_rectangle((left, hl_top, left + sp(325), hl_top + sp(18)), radius=sp(9), fill=(0xC9, 0xB2, 0x7A, 255))

    # Plain lines
    for i, w in enumerate((395, 356, 226)):
        ly = y1 + sp(390 + i * 69)
        d.rounded_rectangle((left, ly, left + sp(w), ly + sp(18)), radius=sp(9), fill=line)

    return img.convert('RGB')


out = os.path.join(os.path.dirname(__file__), '..', 'public', 'pwa')
os.makedirs(out, exist_ok=True)

std = draw_icon(page_scale=1.0)
for name, size in [
    ('apple-touch-icon.png', 180),
    ('icon-192.png', 192),
    ('icon-512.png', 512),
    ('favicon-32.png', 32),
]:
    std.resize((size, size), Image.LANCZOS).save(os.path.join(out, name), optimize=True)

# Maskable icon keeps artwork inside the inner 80% safe zone.
maskable = draw_icon(page_scale=0.82)
maskable.resize((512, 512), Image.LANCZOS).save(os.path.join(out, 'icon-maskable-512.png'), optimize=True)

print('iOS & PWA icons written to', os.path.abspath(out))
