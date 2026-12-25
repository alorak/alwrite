"""Prints the font of src/page-breaks.ts: one empty glyph for the form feed. Needs fonttools."""
import base64, io
from fontTools.fontBuilder import FontBuilder
from fontTools.ttLib.tables._g_l_y_f import Glyph

font = FontBuilder(1000, isTTF=True)
font.setupGlyphOrder([".notdef", "formfeed"])
font.setupCharacterMap({0x0C: "formfeed"})
font.setupGlyf({".notdef": Glyph(), "formfeed": Glyph()})
font.setupHorizontalMetrics({".notdef": (0, 0), "formfeed": (0, 0)})
font.setupHorizontalHeader(ascent=800, descent=-200)
font.setupNameTable({"familyName": "Page Break", "styleName": "Regular"})
font.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
font.setupPost(keepGlyphNames=False)
output = io.BytesIO()
font.save(output)
print(base64.b64encode(output.getvalue()).decode())
