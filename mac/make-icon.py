"""Draws the Duck Notes Mac app icon: the duck on a warm-white rounded tile with a soft shadow,
following the macOS icon grid, and builds AppIcon.icns."""
import os, sys, subprocess
from PIL import Image, ImageDraw, ImageFilter
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
import duck

S = 2048
k = S / 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
tile = (int(100 * k), int(100 * k), int(924 * k), int(924 * k))   # macOS grid: 824 px tile in a 1024 canvas
radius = int(185 * k)

shadow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((tile[0], tile[1] + int(12 * k), tile[2], tile[3] + int(12 * k)), radius=radius, fill=(40, 30, 10, 90))
img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(int(18 * k))))

face = Image.new('RGBA', (S, S), (0, 0, 0, 0))
fd = ImageDraw.Draw(face)
for y in range(tile[1], tile[3]):
    t = (y - tile[1]) / (tile[3] - tile[1])
    top, bottom = (0xFD, 0xFC, 0xFA), (0xF1, 0xEC, 0xE4)
    fd.line([(tile[0], y), (tile[2], y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,))
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle(tile, radius=radius, fill=255)
img.paste(face, (0, 0), mask)
ImageDraw.Draw(img).rounded_rectangle(tile, radius=radius, outline=(0, 0, 0, 22), width=int(2 * k))

size = (tile[2] - tile[0]) * 0.74
duck.draw(img, (tile[0] + (tile[2] - tile[0] - size) / 2 + 8 * k, tile[1] + (tile[3] - tile[1] - size) / 2 - 6 * k, size))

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
