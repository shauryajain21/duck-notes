"""Draws the Duck Notes iPhone / PWA icons (the duck on a full-bleed warm-white tile) into public/pwa/.
iOS applies its own rounded mask, so the tile is square and opaque."""
import os, sys
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(__file__))
import duck

S = 2048


def draw_icon(duck_scale=0.78):
    img = Image.new('RGBA', (S, S))
    d = ImageDraw.Draw(img)
    for y in range(S):  # soft warm-white gradient
        t = y / (S - 1)
        top, bottom = (0xFD, 0xFC, 0xFA), (0xF2, 0xEE, 0xE7)
        d.line([(0, y), (S, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,))
    size = S * duck_scale
    duck.draw(img, ((S - size) / 2 + S * 0.01, (S - size) / 2 - S * 0.01, size))
    return img.convert('RGB')


out = os.path.join(os.path.dirname(__file__), '..', 'public', 'pwa')
os.makedirs(out, exist_ok=True)
std = draw_icon()
for name, size in [('apple-touch-icon.png', 180), ('icon-192.png', 192), ('icon-512.png', 512)]:
    std.resize((size, size), Image.LANCZOS).save(os.path.join(out, name), optimize=True)
# Favicon: the duck nearly edge to edge so it reads at 32 px.
draw_icon(0.98).resize((32, 32), Image.LANCZOS).save(os.path.join(out, 'favicon-32.png'), optimize=True)
# Maskable icon keeps the duck inside the inner 80% safe zone.
draw_icon(0.62).resize((512, 512), Image.LANCZOS).save(os.path.join(out, 'icon-maskable-512.png'), optimize=True)
print('iOS & PWA icons written to', os.path.abspath(out))
