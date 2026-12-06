"""Draws the Notes app icon (warm white tile, one page with a heading, a ticked to-do,
a highlighted line and two text lines) and writes mac/build/AppIcon.icns."""
import os
import subprocess
import sys
from PIL import Image, ImageDraw, ImageFilter

S = 2048  # draw at 2x of 1024, then scale down for smooth edges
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


img = Image.new('RGBA', (S, S), (0, 0, 0, 0))

# Tile: Apple's grid puts the artwork in an 824pt square, with a soft shadow under it.
tile = (px(100), px(100), px(924), px(924))
radius = px(185)
shadow = rounded((S, S), (tile[0], tile[1] + px(12), tile[2], tile[3] + px(12)), radius, (60, 45, 30, 70))
img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(px(18))))
mask = rounded((S, S), tile, radius, (255, 255, 255, 255)).split()[3]
grad = vertical_gradient(S, S, (0xFF, 0xFD, 0xF9), (0xEC, 0xE5, 0xD9))
img.paste(grad, (0, 0), mask)

# Page with its top-right corner folded over: the page shape has the corner cut off,
# and the fold is a triangle laid on the cut.
page = (px(262), px(212), px(762), px(812))
page_r = px(40)
fold = px(96)
x1, y1, x2, y2 = page
cut = [(x2 - fold, y1 - 4), (x2 + 4, y1 - 4), (x2 + 4, y1 + fold)]

page_mask = rounded((S, S), page, page_r, (255, 255, 255, 255)).split()[3]
ImageDraw.Draw(page_mask).polygon(cut, fill=0)

shadow_mask = page_mask.transform((S, S), Image.AFFINE, (1, 0, 0, 0, 1, -px(14)))
shadow_layer = Image.new('RGBA', (S, S), (70, 50, 30, 60))
shadow_layer.putalpha(shadow_mask.point(lambda a: a * 60 // 255))
img.alpha_composite(shadow_layer.filter(ImageFilter.GaussianBlur(px(22))))
img.paste(Image.new('RGBA', (S, S), (255, 255, 255, 255)), (0, 0), page_mask)

d = ImageDraw.Draw(img)
fold_tri = [(x2 - fold, y1), (x2 - fold + px(10), y1 + fold - px(10)), (x2, y1 + fold)]
fs = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(fs).polygon([(x, y + px(6)) for x, y in fold_tri], fill=(70, 50, 30, 50))
img.alpha_composite(fs.filter(ImageFilter.GaussianBlur(px(6))))
d = ImageDraw.Draw(img)
d.polygon(fold_tri, fill=(0xEF, 0xE8, 0xDC, 255))

ink = (0x37, 0x35, 0x2F, 255)
line = (0xD9, 0xD2, 0xC6, 255)
accent = (0x8A, 0x6A, 0x4F, 255)
mark = (0xFB, 0xE3, 0x8E, 255)
left = page[0] + px(62)

# Heading
d.rounded_rectangle((left, px(300), left + px(250), px(334)), radius=px(17), fill=ink)

# Ticked to-do
box_top = px(398)
d.rounded_rectangle((left, box_top, left + px(46), box_top + px(46)), radius=px(11), fill=accent)
d.line([(left + px(11), box_top + px(24)), (left + px(20), box_top + px(33)), (left + px(36), box_top + px(14))],
       fill=(255, 255, 255, 255), width=px(7), joint='curve')
d.rounded_rectangle((left + px(70), box_top + px(15), left + px(300), box_top + px(31)), radius=px(8), fill=line)

# Highlighted line
hl_top = px(492)
d.rounded_rectangle((left - px(8), hl_top - px(12), left + px(318), hl_top + px(30)), radius=px(10), fill=mark)
d.rounded_rectangle((left, hl_top, left + px(300), hl_top + px(16)), radius=px(8), fill=(0xC9, 0xB2, 0x7A, 255))

# Plain lines
for i, w in enumerate((366, 330, 210)):
    y = px(572 + i * 64)
    d.rounded_rectangle((left, y, left + px(w), y + px(16)), radius=px(8), fill=line)

icon = img.resize((1024, 1024), Image.LANCZOS)

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), 'build')
iconset = os.path.join(out, 'AppIcon.iconset')
os.makedirs(iconset, exist_ok=True)
icon.save(os.path.join(out, 'AppIcon-1024.png'))
for size in (16, 32, 128, 256, 512):
    icon.resize((size, size), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}.png'))
    icon.resize((size * 2, size * 2), Image.LANCZOS).save(os.path.join(iconset, f'icon_{size}x{size}@2x.png'))
subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(out, 'AppIcon.icns')], check=True)
print('icon written')
