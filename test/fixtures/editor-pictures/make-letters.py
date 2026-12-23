"""Makes src/tools/script-to-fbd/picture-letters.js: the letters of the Menta editor, as Windows draws them.

Run on Windows from the repository:  python test/fixtures/editor-pictures/make-letters.py
Fonts, sizes and places were found by comparing with screenshots of the editor 7.1 (equal to 1 of 255 grey levels).
"""
import ctypes, ctypes.wintypes as W, string, struct

gdi, user = ctypes.windll.gdi32, ctypes.windll.user32
LETTERS = string.ascii_letters + string.digits
FONTS = {  # name: (font, height, weight, italic, rows, letters)
    "name": ("Arial", -9, 400, 1, 12, LETTERS + "_.-+/%#&():, "),
    "formula": ("Courier New", -12, 400, 0, 14, LETTERS + "+-*/%=!<>&|^?:()."),
    "type": ("Times", -11, 700, 0, 13, string.ascii_uppercase + "?"),
    "value": ("Times", -9, 400, 0, 12, string.digits + ".-+e"),
}
QUALITY = {"smooth": 5, "plain": 3}
LEFT, WIDTH, HEIGHT = 8, 40, 24


def pixels(letter, font, height, weight, italic, quality):
    """green channel, black on white, as ink 0 to 255; and the width of the letter"""
    dc = user.GetDC(0)
    mem = gdi.CreateCompatibleDC(dc)
    bmp = gdi.CreateCompatibleBitmap(dc, WIDTH, HEIGHT)
    gdi.SelectObject(mem, bmp)
    gdi.PatBlt(mem, 0, 0, WIDTH, HEIGHT, 0x00FF0062)  # white
    handle = gdi.CreateFontW(height, 0, 0, 0, weight, italic, 0, 0, 0, 0, 0, quality, 0, font)
    gdi.SelectObject(mem, handle)
    gdi.SetBkMode(mem, 1)
    gdi.TextOutW(mem, LEFT, 0, letter, 1)
    size = W.SIZE()
    gdi.GetTextExtentPoint32W(mem, letter, 1, ctypes.byref(size))
    head = struct.pack("<IiiHHIIiiII", 40, WIDTH, -HEIGHT, 1, 32, 0, 0, 0, 0, 0, 0)
    raw = ctypes.create_string_buffer(WIDTH * HEIGHT * 4)
    gdi.GetDIBits(mem, bmp, 0, HEIGHT, raw, ctypes.c_char_p(head), 0)
    gdi.DeleteObject(handle)
    gdi.DeleteDC(mem)
    gdi.DeleteObject(bmp)
    user.ReleaseDC(0, dc)
    return [[255 - raw.raw[(y * WIDTH + x) * 4 + 1] for x in range(WIDTH)] for y in range(HEIGHT)], size.cx


def entry(letter, spec, quality):
    font, height, weight, italic, rows, _ = spec
    ink, width = pixels(letter, font, height, weight, italic, quality)
    assert not any(any(row) for row in ink[rows:]), letter
    used = [x for x in range(WIDTH) if any(row[x] for row in ink)]
    if not used:
        return f'"{width} 0 "'
    a, b = used[0], used[-1] + 1
    return '"%d %d %s"' % (width, a - LEFT, " ".join("".join("%x" % round(v / 17) for v in row[a:b]) for row in ink[:rows]))


def key(letter):
    return letter if letter.isalpha() else f'"{letter}"'


out = [
    "// Made by test/fixtures/editor-pictures/make-letters.py: the letters of the Menta editor as Windows draws them.",
    '// "width, first column from the start of the letter, then its rows from the top": ink 0 to f per pixel.',
    "export const PICTURE_LETTERS = {",
]
for name, spec in FONTS.items():
    out.append(f"  {name}: {{")
    for quality, q in QUALITY.items():
        out.append(f"    {quality}: {{")
        out += [f"      {key(c)}: {entry(c, spec, q)}," for c in spec[5]]
        out.append("    },")
    out.append("  },")
out.append("};")
open("src/tools/script-to-fbd/picture-letters.js", "w", encoding="utf8", newline="\n").write("\n".join(out) + "\n")
