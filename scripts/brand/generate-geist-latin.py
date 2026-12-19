"""Run after a Geist upgrade, outside the build. Python 3.12, fonttools 4.62.1 and Brotli 1.2.0.

    python3 scripts/brand/generate-geist-latin.py [--check]

Keep the variable axis and all OpenType features (including kerning and tabular digits).
The original file remains available on demand, e.g. for Cyrillic customer names.

Also writes unicode-ranges.json: the characters each face is declared for in document-shell.tsx.
Without a declared range a browser cannot know what the second file holds, so any character the
subset lacks (a star, a check mark) made it download all of it, even where it has no such glyph.
"""
import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
GEIST = ROOT / "node_modules/geist"
ORIGINAL = GEIST / "dist/fonts/geist-sans/Geist-Variable.woff2"
OUTPUT = ROOT / "src/styles/fonts"
RANGES = "U+0000-036F,U+1E00-1EFF,U+2000-20FF,U+2100-21FF,U+2200-22FF,U+25A0-25FF,U+FB00-FB06"


def unicode_range(codepoints):
    """A CSS unicode-range for a set of code points, neighbours merged into ranges."""
    parts, ordered = [], sorted(codepoints)
    start = previous = ordered[0]
    for code in ordered[1:] + [None]:
        if code is not None and code == previous + 1:
            previous = code
            continue
        parts.append(f"U+{start:04X}" if start == previous else f"U+{start:04X}-{previous:04X}")
        start = previous = code
    return ",".join(parts)


def generate(destination):
    subprocess.run(
        [sys.executable, "-m", "fontTools.subset", str(ORIGINAL), "--unicodes=" + RANGES,
         "--layout-features=*", "--flavor=woff2", "--output-file=" + str(destination)],
        check=True,
    )
    with TTFont(ORIGINAL) as source, TTFont(destination) as latin:
        available = set(source.getBestCmap())
        present = set(latin.getBestCmap())
        for catalog in sorted((ROOT / "src/i18n/messages").glob("*.json")):
            needed = set(map(ord, catalog.read_text(encoding="utf-8"))) & available
            if needed - present:
                raise SystemExit(f"{catalog.name}: missing {sorted(needed - present)}")
        print(f"{len(present)} of {len(available)} glyph mappings, {destination.stat().st_size} bytes")
        # The second face is declared only for what the subset lacks, so it is fetched for nothing else.
        return {"latin": unicode_range(present), "full": unicode_range(available - present)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        result = Path(folder) / "Geist-Latin.woff2"
        ranges = generate(result)
        declared = OUTPUT / "unicode-ranges.json"
        if args.check:
            if not declared.exists() or json.loads(declared.read_text(encoding="utf-8")) != ranges:
                raise SystemExit(f"Regenerate {declared.name} with {__file__}")
        else:
            OUTPUT.mkdir(parents=True, exist_ok=True)
            declared.write_text(json.dumps(ranges, indent="\t") + "\n", encoding="utf-8")
        for src, name in [(result, result.name), (GEIST / "LICENSE.TXT", "OFL.txt")]:
            if args.check:
                if (OUTPUT / name).read_bytes() != src.read_bytes():
                    raise SystemExit(f"Regenerate {name} with {__file__}")
            else:
                OUTPUT.mkdir(parents=True, exist_ok=True)
                (OUTPUT / name).write_bytes(src.read_bytes())
