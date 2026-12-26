"""Prints src/charts/widths.ts: how wide the letters of Carlito, which stands in for Calibri, are. Needs fonttools."""
from fontTools.ttLib import TTFont

FOLDER = "node_modules/@docx-editor.dev/fonts/assets/"
CODES = [*range(0x20, 0x7F), *range(0xA0, 0x180), 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC, 0x20BA, 0x2212]


def widths(style):
    font = TTFont(f"{FOLDER}Carlito-{style}.ttf")
    names, sizes, unit = font.getBestCmap(), font["hmtx"], font["head"].unitsPerEm
    return " ".join(str(round(sizes[names[code]][0] / unit * 1000)) if code in names else "0" for code in CODES)


print(f"""// Written by scripts/chart-widths.py. The letters of Carlito, which stands in for Calibri, in thousandths
// of the size. A chart is drawn before the font is there, and must not depend on which others a system has.

const letters = [...Array.from({{ length: 95 }}, (_, at) => 0x20 + at), ...Array.from({{ length: 224 }}, (_, at) => 0xa0 + at), {", ".join(hex(code) for code in CODES[95 + 224:])}];
const table = (text: string) => new Map(text.split(" ").map((width, at) => [letters[at]!, Number(width) / 1000]));

export const REGULAR = table("{widths("Regular")}");
export const BOLD = table("{widths("Bold")}");""")
