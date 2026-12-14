"""The Duck Notes logo, pasted with Pillow into the Mac and iPhone icons so every copy matches."""
from PIL import Image

# The logo itself is the drawing in design/logo/duck.png (the nonchalant rubber duck, transparent background).
# draw() pastes it.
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
