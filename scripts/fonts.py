#!/usr/bin/env python3
"""Η γραμματοσειρά της εφαρμογής, από την επίσημη Commissioner (OFL).

Το έτοιμο πακέτο δεν έχει τους αριθμούς ίσου πλάτους (`tnum`), χωρίς τους οποίους
κιλά και χρονόμετρα δεν στοιχίζονται. Κρατάμε βάρη 400–800 και τους άξονες FLAR και
VOLM, που σκαλίζουν τους τίτλους, σε δύο αρχεία: λατινικά και ελληνικά.

    python3 scripts/fonts.py          # θέλει fonttools και brotli
"""
import os
import sys
import tempfile
import urllib.request

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SOURCE = (
    "https://github.com/google/fonts/raw/main/ofl/commissioner/"
    "Commissioner%5BFLAR,VOLM,slnt,wght%5D.ttf"
)
OUT = os.path.join(os.path.dirname(__file__), "..", "src", "assets", "fonts")
SUBSETS = {
    "latin": [(0x20, 0x17F), (0x192, 0x192), (0x218, 0x21B), (0x2010, 0x2044), (0x20AC, 0x20AC),
              (0x2122, 0x2122), (0x2212, 0x2212), (0xD7, 0xD7)],
    "greek": [(0x370, 0x3FF)],
}
FEATURES = ["calt", "case", "ccmp", "kern", "liga", "locl", "mark", "mkmk", "rvrn", "sups", "tnum"]


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else None
    if source is None:
        source = os.path.join(tempfile.gettempdir(), "commissioner.ttf")
        urllib.request.urlretrieve(SOURCE, source)
    for name, ranges in SUBSETS.items():
        font = TTFont(source)
        subsetter = Subsetter(Options(layout_features=FEATURES, drop_tables=["DSIG"]))
        subsetter.populate(unicodes=[c for a, b in ranges for c in range(a, b + 1)])
        subsetter.subset(font)
        font = instancer.instantiateVariableFont(font, {"slnt": 0, "wght": (400, 400, 800)})
        font.flavor = "woff2"
        path = os.path.normpath(os.path.join(OUT, f"commissioner-{name}.woff2"))
        font.save(path)
        print(path, os.path.getsize(path))


if __name__ == "__main__":
    main()
