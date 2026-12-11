"""Build unicode-range split WOFF2 web fonts from the D2Coding TTF sources.

The site font is D2Coding, but its TTF files are 4MB+ each. This script splits
each weight into many small WOFF2 files, one per unicode-range slice, the way
Google Fonts serves Korean fonts. Browsers download only the slices whose
characters actually appear on a page, and every character D2Coding has stays
reachable, so new posts never fall back to another font.

Slicing:
  1. Google Fonts' Noto Sans KR slices (scripts/fonts/korean-slices.json),
     ordered by Korean text frequency, decide which characters travel together.
  2. Characters D2Coding has but no Google slice lists go into extra
     "rest-NN" slices, so the slices together cover the whole TTF cmap.

Only characters with a usable glyph go into a unicode-range (usable_codepoints):
control characters (U+0000-001F, U+007F-009F), codepoints mapped to .notdef,
and non-blank characters whose glyph has no outline are left out. D2Coding maps
the C0 controls to box-like glyphs, so declaring them made collapsed newlines in
HTML render as boxes; left out, the browser handles them itself or falls back.
After building, every slice is reopened and checked (verify_slice).

D2Coding is OFL-1.1 with Reserved Font Name "D2Coding". A subset is a Modified
Version under the OFL, so the output fonts and the CSS family use WEB_FAMILY
instead of the reserved name. Copyright and license metadata are kept.

Usage (from the repo root, see NOTE.md):
  .venv-fonts/bin/python scripts/fonts/build_webfonts.py
"""

from __future__ import annotations

import argparse
import json
import subprocess
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont

REPO_ROOT = Path(__file__).resolve().parents[2]
SLICES_JSON = REPO_ROOT / "scripts/fonts/korean-slices.json"
SOURCE_DIR = REPO_ROOT / "src/assets/fonts"
OUT_DIR = REPO_ROOT / "public/fonts"
CSS_OUT = REPO_ROOT / "public/fonts/webfont.css"

WEB_FAMILY = "Blog Mono"
FILE_PREFIX = "blog-mono"
REST_SLICE_SIZE = 400

WEIGHTS = {
    400: ("D2Coding-Regular.ttf", "Regular"),
    700: ("D2Coding-Bold.ttf", "Bold"),
}

# Name IDs that carry the font's name. Copyright (0), trademark (7),
# manufacturer/designer (8, 9, 11, 12) and license (13, 14) stay as they are.
NAME_IDS_TO_RENAME = (1, 3, 4, 6, 16, 17, 20)

# Unicode categories whose glyph is expected to have no outline: space
# separators (U+0020, U+00A0, U+2000-200A, ...) and format characters
# (U+200B, U+FEFF, ...). Any other character with an empty glyph is left out.
BLANK_CATEGORIES = frozenset({"Zs", "Cf"})
CONTROL_CATEGORY = "Cc"


@dataclass(frozen=True)
class Slice:
    name: str
    codepoints: tuple[int, ...]


def parse_unicode_range(text: str) -> set[int]:
    codepoints: set[int] = set()
    for part in text.split(","):
        token = part.strip().upper().removeprefix("U+")
        if not token:
            continue
        if "?" in token:
            start, end = (
                int(token.replace("?", "0"), 16),
                int(token.replace("?", "F"), 16),
            )
        elif "-" in token:
            first, last = token.split("-")
            start, end = int(first, 16), int(last, 16)
        else:
            start = end = int(token, 16)
        codepoints.update(range(start, end + 1))
    return codepoints


def format_unicode_range(codepoints: tuple[int, ...]) -> str:
    ranges: list[str] = []
    start = prev = codepoints[0]
    for cp in codepoints[1:] + (-1,):
        if cp == prev + 1:
            prev = cp
            continue
        ranges.append(f"U+{start:X}" if start == prev else f"U+{start:X}-{prev:X}")
        start = prev = cp
    return ", ".join(ranges)


def is_control(codepoint: int) -> bool:
    return unicodedata.category(chr(codepoint)) == CONTROL_CATEGORY


def has_outline(glyph_set, glyph_name: str) -> bool:
    pen = BoundsPen(glyph_set)
    glyph_set[glyph_name].draw(pen)
    return pen.bounds is not None


def usable_codepoints(font: TTFont) -> set[int]:
    """Codepoints of the font cmap that draw a real glyph.

    Leaves out control characters, codepoints mapped to .notdef, and non-blank
    characters whose glyph has no outline.
    """
    notdef = font.getGlyphOrder()[0]
    glyph_set = font.getGlyphSet()
    usable: set[int] = set()
    for codepoint, glyph_name in font.getBestCmap().items():
        if is_control(codepoint) or glyph_name == notdef:
            continue
        blank_ok = unicodedata.category(chr(codepoint)) in BLANK_CATEGORIES
        if blank_ok or has_outline(glyph_set, glyph_name):
            usable.add(codepoint)
    return usable


def plan_slices(font_codepoints: set[int]) -> list[Slice]:
    """Partition the font's codepoints into Google-style slices plus rest slices."""
    data = json.loads(SLICES_JSON.read_text(encoding="utf-8"))
    assigned: set[int] = set()
    slices: list[Slice] = []
    for entry in data["slices"]:
        wanted = parse_unicode_range(entry["unicodeRange"]) & font_codepoints
        picked = tuple(sorted(wanted - assigned))
        if picked:
            slices.append(Slice(entry["name"], picked))
            assigned.update(picked)

    rest = sorted(font_codepoints - assigned)
    for index in range(0, len(rest), REST_SLICE_SIZE):
        chunk = tuple(rest[index : index + REST_SLICE_SIZE])
        slices.append(Slice(f"rest-{index // REST_SLICE_SIZE:02d}", chunk))
    return slices


def rename_font(font: TTFont, style: str) -> None:
    name_table = font["name"]
    full_name = f"{WEB_FAMILY} {style}"
    postscript = f"{WEB_FAMILY.replace(' ', '')}-{style}"
    values = {
        1: WEB_FAMILY,
        3: full_name,
        4: full_name,
        6: postscript,
        16: WEB_FAMILY,
        17: style,
    }
    for record in list(name_table.names):
        if record.nameID not in NAME_IDS_TO_RENAME:
            continue
        if record.nameID in values:
            record.string = values[record.nameID]
        else:
            name_table.removeNames(nameID=record.nameID)


def subset_options(keep_hinting: bool) -> subset.Options:
    options = subset.Options()
    options.flavor = "woff2"
    options.hinting = keep_hinting
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.name_legacy = True
    options.notdef_outline = True
    options.recalc_timestamp = False
    # FFTM is a FontForge build timestamp; fontTools cannot subset it.
    options.drop_tables = [*options.drop_tables, "FFTM"]
    return options


def build_slice(
    source: Path,
    style: str,
    codepoints: tuple[int, ...],
    out_path: Path,
    keep_hinting: bool,
) -> int:
    font = TTFont(source, recalcTimestamp=False)
    subsetter = subset.Subsetter(subset_options(keep_hinting))
    subsetter.populate(unicodes=codepoints)
    subsetter.subset(font)
    rename_font(font, style)
    font.flavor = "woff2"
    font.save(out_path)
    verify_slice(out_path, codepoints)
    return out_path.stat().st_size


def verify_slice(path: Path, codepoints: tuple[int, ...]) -> None:
    """Fail the build if a declared codepoint would not draw from this slice."""
    font = TTFont(path)
    cmap = font.getBestCmap()
    notdef = font.getGlyphOrder()[0]
    problems = [
        f"U+{cp:04X}"
        for cp in codepoints
        if is_control(cp) or cmap.get(cp, notdef) == notdef
    ]
    if problems:
        raise SystemExit(
            f"{path.name}: control or unmapped codepoints: {', '.join(problems)}"
        )


def font_face_css(weight: int, file_name: str, slice_: Slice) -> str:
    return (
        "@font-face {\n"
        f'  font-family: "{WEB_FAMILY}";\n'
        f'  src: url("{file_name}") format("woff2");\n'
        f"  font-weight: {weight};\n"
        "  font-style: normal;\n"
        "  font-display: swap;\n"
        f"  unicode-range: {format_unicode_range(slice_.codepoints)};\n"
        "}\n"
    )


def build(out_dir: Path, css_out: Path, keep_hinting: bool) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    for stale in out_dir.glob(f"{FILE_PREFIX}-*.woff2"):
        stale.unlink()

    header = (
        "/* Generated by scripts/fonts/build_webfonts.py. Do not edit by hand.\n"
        " * D2Coding (c) NAVER Corporation, SIL Open Font License 1.1\n"
        " * (OFL.txt in this folder). Subset as a Modified Version, so it is\n"
        f' * served under the family name "{WEB_FAMILY}" instead of the\n'
        " * Reserved Font Name. */\n"
    )
    blocks: list[str] = [header]
    for weight, (file_name, style) in WEIGHTS.items():
        source = SOURCE_DIR / file_name
        codepoints = usable_codepoints(TTFont(source))
        slices = plan_slices(codepoints)
        total = 0
        for slice_ in slices:
            out_name = f"{FILE_PREFIX}-{weight}-{slice_.name}.woff2"
            total += build_slice(
                source, style, slice_.codepoints, out_dir / out_name, keep_hinting
            )
            blocks.append(font_face_css(weight, out_name, slice_))
        print(
            f"{style}: {len(codepoints)} codepoints, {len(slices)} slices, {total:,} bytes"
        )

    css_out.write_text("\n".join(blocks), encoding="utf-8")
    # Format with the repo's prettier so `pnpm run format:check` passes.
    subprocess.run(
        [
            "pnpm",
            "exec",
            "prettier",
            "--config",
            ".prettierrc",
            "--write",
            str(css_out),
        ],
        cwd=REPO_ROOT,
        check=True,
    )
    print(f"wrote {css_out}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR)
    parser.add_argument("--css-out", type=Path, default=CSS_OUT)
    parser.add_argument(
        "--no-hinting",
        action="store_true",
        help="drop TrueType hinting (smaller, but Windows rendering may differ)",
    )
    args = parser.parse_args()
    build(args.out_dir, args.css_out, keep_hinting=not args.no_hinting)


if __name__ == "__main__":
    main()
