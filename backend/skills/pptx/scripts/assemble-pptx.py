#!/usr/bin/env python3
# Assemble a 16:9 PPTX from slide PNGs (in argument order).
# Usage: python3 assemble-pptx.py <output.pptx> <slide-01.png> <slide-02.png> ...

import sys
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches


def main() -> int:
    if len(sys.argv) < 3:
        print("Usage: python3 assemble-pptx.py <output.pptx> <slide-01.png> [slide-02.png ...]", file=sys.stderr)
        return 1

    out_path = Path(sys.argv[1]).resolve()
    image_paths = [Path(p).resolve() for p in sys.argv[2:]]

    missing = [str(p) for p in image_paths if not p.exists()]
    if missing:
        print("Missing images:\n  " + "\n  ".join(missing), file=sys.stderr)
        return 1

    pres = Presentation()
    pres.slide_width = Inches(13.333)
    pres.slide_height = Inches(7.5)
    blank_layout = pres.slide_layouts[6]

    for image in image_paths:
        slide = pres.slides.add_slide(blank_layout)
        slide.shapes.add_picture(str(image), 0, 0, pres.slide_width, pres.slide_height)

    pres.save(out_path)
    print(f"Wrote {out_path} ({len(image_paths)} slides)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
