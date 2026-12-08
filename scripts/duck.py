"""The Duck Notes logo: a simple yellow duck facing left. One definition, drawn as SVG (web) and with
Pillow (Mac / iPhone icons), so every copy matches. Shapes use a 0..1 square."""
from PIL import Image, ImageDraw

BODY, WING, BEAK, BEAK2, EYE, SHINE, CHEEK = '#FFD04D', '#F4BC2E', '#FF9A3C', '#E9792A', '#2B2620', '#FFFFFF', '#FFB3A1'
SHAPES = [
    ('poly', BODY, [(0.73, 0.62), (0.82, 0.52), (0.88, 0.47), (0.905, 0.50), (0.885, 0.60), (0.81, 0.70)]),  # little tail
    ('ellipse', BODY, (0.56, 0.665, 0.29, 0.205)),                   # chubby body (cx, cy, rx, ry)
    ('ellipse', BODY, (0.45, 0.53, 0.17, 0.15)),                     # neck
    ('ellipse', BODY, (0.40, 0.365, 0.205, 0.205)),                  # big round head
    ('ellipse', BODY, (0.425, 0.155, 0.032, 0.055)),                 # tuft
    ('ellipse', BODY, (0.465, 0.17, 0.026, 0.042)),                  # tuft
    ('ellipse', WING, (0.615, 0.655, 0.13, 0.072)),                  # wing
    ('ellipse', BEAK2, (0.215, 0.445, 0.062, 0.03)),                 # lower beak (the smile)
    ('ellipse', BEAK, (0.205, 0.415, 0.078, 0.04)),                  # upper beak
    ('ellipse', CHEEK, (0.375, 0.465, 0.045, 0.027)),                # rosy cheek
    ('ellipse', EYE, (0.325, 0.345, 0.04, 0.046)),                   # eye
    ('ellipse', SHINE, (0.313, 0.328, 0.014, 0.015)),                # shine
]


def svg(size=24, extra=''):
    parts = []
    for kind, color, g in SHAPES:
        if kind == 'poly':
            pts = ' '.join(f'{x * 24:.2f},{y * 24:.2f}' for x, y in g)
            parts.append(f'<polygon points="{pts}" fill="{color}"/>')
        else:
            cx, cy, rx, ry = (v * 24 for v in g)
            parts.append(f'<ellipse cx="{cx:.2f}" cy="{cy:.2f}" rx="{rx:.2f}" ry="{ry:.2f}" fill="{color}"/>')
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="{size}" height="{size}" {extra}>' + ''.join(parts) + '</svg>'


def js_nodes():
    """The same shapes as Lucide-style [tag, attrs] nodes for src/icons.js."""
    out = []
    for kind, color, g in SHAPES:
        if kind == 'poly':
            out.append(['polygon', {'points': ' '.join(f'{x * 24:.2f},{y * 24:.2f}' for x, y in g), 'fill': color, 'stroke': 'none'}])
        else:
            cx, cy, rx, ry = (round(v * 24, 2) for v in g)
            out.append(['ellipse', {'cx': cx, 'cy': cy, 'rx': rx, 'ry': ry, 'fill': color, 'stroke': 'none'}])
    return out


# The logo itself is the drawing in design/logo/duck.png (the nonchalant rubber duck, transparent background).
# draw() pastes it; the vector SHAPES above remain only for the old in-app SVG.
import os
LOGO = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'design', 'logo', 'duck.png')


def draw(img, box):
    """Draw the duck into img inside box (x0, y0, size)."""
    x0, y0, s = box
    duck = Image.open(LOGO).convert('RGBA').resize((int(s), int(s)), Image.LANCZOS)
    img.alpha_composite(duck, (int(x0), int(y0)))


if __name__ == '__main__':
    import sys
    S = 1024
    img = Image.new('RGBA', (S * 2, S * 2), '#FBFAF8')
    draw(img, (S * 0.2, S * 0.2, S * 1.6))
    img.resize((S // 2, S // 2), Image.LANCZOS).save(sys.argv[1])
