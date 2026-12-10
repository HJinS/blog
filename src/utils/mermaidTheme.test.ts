import { describe, expect, test } from "vitest";
import {
  buildMermaidConfig,
  buildPalette,
  mixHex,
  type SiteTokens,
} from "./mermaidTheme";

const light: SiteTokens = {
  background: "#fdfdfd",
  foreground: "#282728",
  accent: "#16a34a",
  accentForeground: "#ffffff",
  muted: "#e6e6e6",
  mutedForeground: "#6b7280",
  fontFamily: '"D2Coding", monospace',
  isDark: false,
};

const dark: SiteTokens = {
  ...light,
  background: "#1a2318",
  foreground: "#eaedf3",
  accent: "#4ade80",
  muted: "#2a3a28",
  mutedForeground: "#91b08a",
  isDark: true,
};

describe("mixHex", () => {
  test("returns either colour at the ends of the weight range", () => {
    expect(mixHex("#ff0000", "#0000ff", 1)).toBe("#ff0000");
    expect(mixHex("#ff0000", "#0000ff", 0)).toBe("#0000ff");
  });

  test("blends each channel and rounds", () => {
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixHex("#16a34a", "#fdfdfd", 0.12)).toBe("#e1f2e8");
  });

  test("accepts short hex and surrounding whitespace", () => {
    expect(mixHex(" #fff ", "#000", 1)).toBe("#ffffff");
  });

  test("rejects values that are not hex colours", () => {
    expect(() => mixHex("var(--accent)", "#000000", 0.5)).toThrow(
      "Expected a hex colour"
    );
    expect(() => mixHex("", "#000000", 0.5)).toThrow("Expected a hex colour");
  });

  test("rejects weights outside 0..1", () => {
    expect(() => mixHex("#000000", "#ffffff", 1.5)).toThrow("between 0 and 1");
    expect(() => mixHex("#000000", "#ffffff", Number.NaN)).toThrow(
      "between 0 and 1"
    );
  });
});

describe("buildPalette", () => {
  test("keeps text and background from the tokens", () => {
    const palette = buildPalette(dark);
    expect(palette.text).toBe("#eaedf3");
    expect(palette.background).toBe("#1a2318");
  });

  test("derives surfaces between the background and the muted colour", () => {
    const palette = buildPalette(light);
    expect(palette.surface).toBe(mixHex("#e6e6e6", "#fdfdfd", 0.4));
    expect(palette.accentSoft).toBe(mixHex("#16a34a", "#fdfdfd", 0.12));
  });
});

describe("buildMermaidConfig", () => {
  test("uses the base theme with strict security and no auto start", () => {
    const config = buildMermaidConfig(light);
    expect(config.theme).toBe("base");
    expect(config.securityLevel).toBe("strict");
    expect(config.startOnLoad).toBe(false);
  });

  test("passes the dark flag and body font to mermaid", () => {
    const config = buildMermaidConfig(dark);
    expect(config.themeVariables.darkMode).toBe(true);
    expect(config.fontFamily).toBe('"D2Coding", monospace');
  });

  test("gives light and dark themes different node colours", () => {
    expect(buildMermaidConfig(light).themeVariables.primaryColor).not.toBe(
      buildMermaidConfig(dark).themeVariables.primaryColor
    );
  });

  test("styles decision diamonds with the soft accent", () => {
    const config = buildMermaidConfig(light);
    expect(config.themeCSS).toContain(
      `.node polygon { fill: ${buildPalette(light).accentSoft};`
    );
  });
});
