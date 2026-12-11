import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readWoff2Cmap } from "./woff2Cmap";

// Guards the generated unicode-range slices (scripts/fonts/build_webfonts.py).
// The full per-character check against the D2Coding cmap lives in
// scripts/fonts/check_coverage.py; this test keeps the invariants in CI,
// including that every declared codepoint really draws from its slice.

const ROOT = process.cwd();
const FONTS_DIR = path.join(ROOT, "public/fonts");
const CSS_PATH = path.join(FONTS_DIR, "webfont.css");
const LAYOUT_PATH = path.join(ROOT, "src/layouts/Layout.astro");
const POSTS_DIR = path.join(ROOT, "src/content/posts");

const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
const ASCII_FIRST = 0x21;
const ASCII_LAST = 0x7e;
const WEIGHTS = [400, 700] as const;
const NOTDEF_GLYPH_ID = 0;

// Unicode general category Cc: C0 controls, DEL and C1 controls.
const isControl = (cp: number): boolean =>
  cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);

const hex = (cp: number): string =>
  `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

type FontFace = { weight: number; url: string; codepoints: Set<number> };

const parseUnicodeRange = (text: string): number[] =>
  text.split(",").flatMap(part => {
    const token = part.trim().replace(/^U\+/i, "");
    const [first, last = first] = token.split("-");
    const start = parseInt(first, 16);
    const end = parseInt(last, 16);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

const parseFontFaces = (css: string): FontFace[] =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
    weight: Number(/font-weight:\s*(\d+)/.exec(body)?.[1]),
    url: /url\("([^"]+)"\)/.exec(body)?.[1] ?? "",
    codepoints: new Set(
      parseUnicodeRange(/unicode-range:\s*([^;]+);/.exec(body)?.[1] ?? "")
    ),
  }));

const coverageOf = (faces: FontFace[], weight: number): Set<number> =>
  new Set(
    faces.filter(f => f.weight === weight).flatMap(f => [...f.codepoints])
  );

const listFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });

const postCodepoints = (): Set<number> =>
  new Set(
    listFiles(POSTS_DIR)
      .filter(file => /\.mdx?$/.test(file))
      .flatMap(file => [...readFileSync(file, "utf-8")])
      .map(char => char.codePointAt(0) ?? 0)
  );

const inRange = (first: number, last: number) => (cp: number) =>
  cp >= first && cp <= last;

const faces = parseFontFaces(readFileSync(CSS_PATH, "utf-8"));

describe("webfont slices", () => {
  it("has a woff2 file next to the CSS for every @font-face", () => {
    expect(faces.length).toBeGreaterThan(0);
    const missing = faces.filter(f => !existsSync(path.join(FONTS_DIR, f.url)));

    expect(missing.map(f => f.url)).toEqual([]);
  });

  it("does not repeat a codepoint across slices of the same weight", () => {
    for (const weight of WEIGHTS) {
      const sameWeight = faces.filter(f => f.weight === weight);
      const total = sameWeight.reduce((n, f) => n + f.codepoints.size, 0);

      expect(coverageOf(faces, weight).size).toBe(total);
    }
  });

  it("covers every Hangul syllable and printable ASCII in both weights", () => {
    const hangulCount = HANGUL_LAST - HANGUL_FIRST + 1;
    const asciiCount = ASCII_LAST - ASCII_FIRST + 1;

    for (const weight of WEIGHTS) {
      const covered = [...coverageOf(faces, weight)];

      expect(covered.filter(inRange(HANGUL_FIRST, HANGUL_LAST))).toHaveLength(
        hangulCount
      );
      expect(covered.filter(inRange(ASCII_FIRST, ASCII_LAST))).toHaveLength(
        asciiCount
      );
    }
  });

  it("covers the Hangul and ASCII characters used in posts", () => {
    const used = [...postCodepoints()].filter(
      cp =>
        inRange(HANGUL_FIRST, HANGUL_LAST)(cp) ||
        inRange(ASCII_FIRST, ASCII_LAST)(cp)
    );
    const regular = coverageOf(faces, 400);

    expect(used.length).toBeGreaterThan(0);
    expect(used.filter(cp => !regular.has(cp))).toEqual([]);
  });

  it("declares no control characters in any unicode-range", () => {
    const declared = faces.flatMap(f =>
      [...f.codepoints].filter(isControl).map(cp => `${f.url} ${hex(cp)}`)
    );

    expect(declared).toEqual([]);
  });

  it("maps every declared codepoint to a real glyph in its slice", () => {
    const unmapped = faces.flatMap(face => {
      const cmap = readWoff2Cmap(readFileSync(path.join(FONTS_DIR, face.url)));
      return [...face.codepoints]
        .filter(cp => (cmap.get(cp) ?? NOTDEF_GLYPH_ID) === NOTDEF_GLYPH_ID)
        .map(cp => `${face.url} ${hex(cp)}`);
    });

    expect(unmapped).toEqual([]);
  });

  it("is linked from the layout without blocking render", () => {
    const layout = readFileSync(LAYOUT_PATH, "utf-8");

    expect(layout).toContain('getAssetPath("fonts/webfont.css")');
    expect(layout).toMatch(/media="print"\s+onload="this\.media='all'"/);
  });
});
