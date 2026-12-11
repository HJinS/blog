"""Check that every character the site shows is covered by the web font slices.

Collects characters from the built HTML (dist/) and the post sources
(src/content/posts/), then compares them with the unicode-range union of each
weight in the generated CSS and with the original D2Coding cmap.

  missing  : D2Coding draws the character but no slice covers it -> must be 0
  fallback : D2Coding itself lacks the character (emoji etc.), or has no usable
             glyph for it (see usable_codepoints in build_webfonts.py); the
             browser draws it with a fallback font

Usage (from the repo root, after `pnpm run build`):
  .venv-fonts/bin/python scripts/fonts/check_coverage.py
Exits with status 1 when any character is missing.
"""

from __future__ import annotations

import argparse
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

from build_webfonts import (
    CSS_OUT,
    REPO_ROOT,
    SOURCE_DIR,
    WEIGHTS,
    parse_unicode_range,
    usable_codepoints,
)
from fontTools.ttLib import TTFont

SKIPPED_TAGS = {"script", "style", "noscript"}
FONT_FACE_RE = re.compile(r"@font-face\s*\{(.*?)\}", re.DOTALL)
WEIGHT_RE = re.compile(r"font-weight:\s*(\d+)")
RANGE_RE = re.compile(r"unicode-range:\s*([^;]+);")


class TextCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.chars: set[str] = set()
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in SKIPPED_TAGS:
            self._skip_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in SKIPPED_TAGS and self._skip_depth:
            self._skip_depth -= 1

    def handle_data(self, data: str) -> None:
        if not self._skip_depth:
            self.chars.update(data)


def html_chars(dist: Path) -> set[str]:
    collector = TextCollector()
    for page in dist.rglob("*.html"):
        if "pagefind" in page.parts:
            continue
        collector.feed(page.read_text(encoding="utf-8"))
    return collector.chars


def source_chars(content: Path) -> set[str]:
    chars: set[str] = set()
    for source in content.rglob("*.md*"):
        chars.update(source.read_text(encoding="utf-8"))
    return chars


def css_coverage(css: Path) -> dict[int, set[int]]:
    coverage: dict[int, set[int]] = {}
    for body in FONT_FACE_RE.findall(css.read_text(encoding="utf-8")):
        weight = int(WEIGHT_RE.search(body).group(1))
        ranges = RANGE_RE.search(body).group(1)
        coverage.setdefault(weight, set()).update(parse_unicode_range(ranges))
    return coverage


def visible(codepoint: int) -> bool:
    return codepoint > 0x20 and not (0x7F <= codepoint <= 0xA0)


def describe(codepoints: set[int]) -> str:
    return " ".join(f"U+{cp:04X}({chr(cp)})" for cp in sorted(codepoints))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dist", type=Path, default=REPO_ROOT / "dist")
    parser.add_argument("--content", type=Path, default=REPO_ROOT / "src/content/posts")
    parser.add_argument("--css", type=Path, default=CSS_OUT)
    args = parser.parse_args()

    used = {ord(c) for c in html_chars(args.dist) | source_chars(args.content)}
    used = {cp for cp in used if visible(cp)}
    coverage = css_coverage(args.css)
    print(f"characters used on the site: {len(used)}")

    failed = False
    for weight, (file_name, _style) in WEIGHTS.items():
        font_cmap = usable_codepoints(TTFont(SOURCE_DIR / file_name))
        covered = coverage.get(weight, set())
        missing = (used & font_cmap) - covered
        fallback = used - font_cmap
        print(
            f"weight {weight}: missing {len(missing)}, fallback (not in D2Coding) {len(fallback)}"
        )
        if missing:
            failed = True
            print(f"  missing: {describe(missing)}")
        if fallback:
            print(f"  fallback: {describe(fallback)}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
