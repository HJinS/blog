/**
 * Builds the mermaid configuration from the site's colour tokens so diagrams
 * use the same palette as the interactive widgets (muted card surfaces, thin
 * borders, accent kept for decisions and notes) in both light and dark themes.
 *
 * Mermaid derives extra shades from these values with its colour library, so
 * every value here must be a concrete colour, not a CSS variable.
 */

/** The CSS custom properties defined in `src/styles/theme.css`. */
export type SiteTokens = Readonly<{
  background: string;
  foreground: string;
  accent: string;
  accentForeground: string;
  muted: string;
  mutedForeground: string;
  fontFamily: string;
  isDark: boolean;
}>;

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Weights used when blending a token over the page background. */
const SURFACE_MUTED_WEIGHT = 0.4;
const SUBTLE_MUTED_WEIGHT = 0.2;
const BORDER_WEIGHT = 0.4;
const LINE_WEIGHT = 0.75;
const ACCENT_SOFT_WEIGHT = 0.12;
const ACCENT_BORDER_WEIGHT = 0.55;

const FONT_SIZE_PX = 14;
const CORNER_RADIUS_PX = 8;
/** Labels wider than this wrap, which keeps decision diamonds small. */
const WRAPPING_WIDTH_PX = 150;

function expandHex(hex: string): string {
  const digits = hex.slice(1);
  return digits.length === 3
    ? digits
        .split("")
        .map(d => d + d)
        .join("")
    : digits;
}

function toRgb(hex: string): readonly [number, number, number] {
  const trimmed = hex.trim();
  if (!HEX_COLOR.test(trimmed)) {
    throw new Error(`Expected a hex colour like #1a2b3c, got "${hex}"`);
  }
  const digits = expandHex(trimmed);
  return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function toHex(channel: number): string {
  return Math.round(channel).toString(16).padStart(2, "0");
}

/**
 * Blends `color` over `base`. `weight` is the share of `color`:
 * 1 returns `color`, 0 returns `base`.
 */
export function mixHex(color: string, base: string, weight: number): string {
  if (!(weight >= 0 && weight <= 1)) {
    throw new Error(`Mix weight must be between 0 and 1, got ${weight}`);
  }
  const top = toRgb(color);
  const bottom = toRgb(base);
  return `#${top.map((c, i) => toHex(c * weight + bottom[i] * (1 - weight))).join("")}`;
}

/** Diagram palette derived from the site tokens. */
export function buildPalette(tokens: SiteTokens) {
  const { background, foreground, accent, muted, mutedForeground } = tokens;
  return {
    background,
    text: foreground,
    mutedText: mutedForeground,
    surface: mixHex(muted, background, SURFACE_MUTED_WEIGHT),
    subtle: mixHex(muted, background, SUBTLE_MUTED_WEIGHT),
    border: mixHex(mutedForeground, background, BORDER_WEIGHT),
    line: mixHex(mutedForeground, background, LINE_WEIGHT),
    accent,
    accentForeground: tokens.accentForeground,
    accentSoft: mixHex(accent, background, ACCENT_SOFT_WEIGHT),
    accentBorder: mixHex(accent, background, ACCENT_BORDER_WEIGHT),
  } as const;
}

type Palette = ReturnType<typeof buildPalette>;

function themeVariables(palette: Palette, tokens: SiteTokens) {
  const p = palette;
  return {
    darkMode: tokens.isDark,
    background: p.background,
    fontFamily: tokens.fontFamily,
    fontSize: `${FONT_SIZE_PX}px`,
    textColor: p.text,
    lineColor: p.line,
    // The widgets are flat cards; mermaid's "neo" look adds a grey shadow.
    dropShadow: "none",
    // Flowchart nodes and subgraphs
    primaryColor: p.surface,
    primaryTextColor: p.text,
    primaryBorderColor: p.border,
    secondaryColor: p.accentSoft,
    secondaryTextColor: p.text,
    secondaryBorderColor: p.accentBorder,
    tertiaryColor: p.subtle,
    tertiaryTextColor: p.text,
    tertiaryBorderColor: p.border,
    mainBkg: p.surface,
    nodeBorder: p.border,
    nodeTextColor: p.text,
    clusterBkg: p.subtle,
    clusterBorder: p.border,
    titleColor: p.text,
    edgeLabelBackground: p.background,
    // Sequence diagrams
    actorBkg: p.surface,
    actorBorder: p.border,
    actorTextColor: p.text,
    actorLineColor: p.border,
    signalColor: p.line,
    signalTextColor: p.text,
    labelBoxBkgColor: p.surface,
    labelBoxBorderColor: p.border,
    labelTextColor: p.text,
    loopTextColor: p.mutedText,
    noteBkgColor: p.accentSoft,
    noteBorderColor: p.accentBorder,
    noteTextColor: p.text,
    activationBkgColor: p.accentSoft,
    activationBorderColor: p.accentBorder,
    sequenceNumberColor: p.accentForeground,
    // State diagrams
    stateBkg: p.surface,
    stateBorder: p.border,
    stateLabelColor: p.text,
    labelColor: p.text,
    transitionColor: p.line,
    transitionLabelColor: p.text,
    labelBackgroundColor: p.background,
    compositeBackground: p.subtle,
    compositeTitleBackground: p.surface,
    altBackground: p.subtle,
    specialStateColor: p.line,
    innerEndBackground: p.line,
  };
}

/**
 * Shape tweaks mermaid has no variable for. Mermaid scopes this CSS to the
 * diagram's own id, so it wins over the theme's default rules.
 */
function themeCss(palette: Palette): string {
  const radius = `${CORNER_RADIUS_PX}px`;
  return `
    .node rect, rect.actor, rect.note, .statediagram-state rect.basic,
    .statediagram-state > rect, .cluster rect { rx: ${radius}; ry: ${radius}; }
    .node polygon { fill: ${palette.accentSoft}; stroke: ${palette.accentBorder}; }
    .node rect, .node polygon, .node path, rect.actor, .statediagram-state rect { stroke-width: 1px; }
    rect.actor, rect.note { filter: none; }
    .cluster rect { stroke-dasharray: 4 3; }
    .edgeLabel, .edgeLabel p, .edgeLabel span { color: ${palette.mutedText}; font-size: 12px; }
    .messageText { font-size: 13px; }
    .actor-line { stroke-dasharray: 3 3; }
    .loopLine { stroke: ${palette.border}; }
  `;
}

/** The object passed to `mermaid.initialize`. */
export function buildMermaidConfig(tokens: SiteTokens) {
  const palette = buildPalette(tokens);
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    layout: "dagre",
    fontFamily: tokens.fontFamily,
    themeVariables: themeVariables(palette, tokens),
    themeCSS: themeCss(palette),
    flowchart: {
      curve: "basis",
      nodeSpacing: 32,
      rankSpacing: 40,
      padding: 12,
      diagramPadding: 8,
      wrappingWidth: WRAPPING_WIDTH_PX,
      useMaxWidth: true,
    },
    sequence: {
      mirrorActors: false,
      wrap: true,
      width: 140,
      height: 44,
      actorMargin: 40,
      boxMargin: 8,
      noteMargin: 10,
      messageMargin: 28,
      diagramMarginX: 8,
      diagramMarginY: 8,
      useMaxWidth: true,
    },
    state: {
      padding: 8,
      nodeSpacing: 32,
      rankSpacing: 40,
      useMaxWidth: true,
    },
  } as const;
}
