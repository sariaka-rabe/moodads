"""Génère l'icône de Moodads (moodads.ico) sans dépendance : carré vert d'eau arrondi et blocs blancs."""
import struct
from pathlib import Path

TEAL = (28, 143, 153)
WHITE = (0xff, 0xff, 0xff)
YELLOW = (242, 118, 46)


def inside_round_rect(x, y, x0, y0, x1, y1, r):
    if not (x0 <= x < x1 and y0 <= y < y1):
        return False
    cx = min(max(x, x0 + r), x1 - 1 - r)
    cy = min(max(y, y0 + r), y1 - 1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def render(size):
    s = size / 64  # dessin pensé en 64 × 64
    px = []
    for y in range(size):
        row = []
        for x in range(size):
            X, Y = x / s, y / s
            color, alpha = None, 0
            if inside_round_rect(X, Y, 2, 2, 62, 62, 14):
                color, alpha = TEAL, 255
                if inside_round_rect(X, Y, 14, 14, 30, 42, 4):      # bloc haut gauche (haut)
                    color = WHITE
                elif inside_round_rect(X, Y, 34, 14, 50, 28, 4):    # bloc haut droit
                    color = WHITE
                elif inside_round_rect(X, Y, 34, 32, 50, 50, 4):    # bloc bas droit
                    color = YELLOW
                elif inside_round_rect(X, Y, 14, 46, 30, 50, 2):    # petit bloc bas gauche
                    color = WHITE
            row.append((color or (0, 0, 0), alpha))
        px.append(row)
    return px


def bmp_entry(size):
    pixels = render(size)
    header = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    data = bytearray()
    for row in reversed(pixels):  # BMP : lignes de bas en haut
        for (r, g, b), a in row:
            data += bytes((b, g, r, a))
    mask_row = ((size + 31) // 32) * 4
    data += bytes(mask_row * size)  # masque AND vide (la transparence vient du canal alpha)
    return header + bytes(data)


def write_ico(path, sizes=(16, 32, 48, 64, 128, 256)):
    images = [bmp_entry(s) for s in sizes]
    out = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    for s, img in zip(sizes, images):
        out += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(img), offset)
        offset += len(img)
    Path(path).write_bytes(out + b"".join(images))


if __name__ == "__main__":
    target = Path(__file__).resolve().parent.parent / "web" / "moodads.ico"
    write_ico(target)
    print(target)
