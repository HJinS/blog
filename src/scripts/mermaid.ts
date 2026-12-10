/**
 * Renders the ```mermaid blocks that `remarkMermaid` turned into
 * `.mermaid-diagram` placeholders.
 *
 * - mermaid is imported only on pages that have a diagram, so other pages
 *   download nothing extra.
 * - Colours come from the site tokens (`buildMermaidConfig`), and every
 *   diagram is drawn again when the light/dark theme changes. The old SVG
 *   stays on screen until the new one replaces it, so there is no flash.
 */
import type { Mermaid } from "mermaid";
import {
  MERMAID_BLOCK_CLASS,
  MERMAID_SOURCE_CLASS,
} from "@/utils/remarkMermaid";
import { buildMermaidConfig, type SiteTokens } from "@/utils/mermaidTheme";

const BLOCK_SELECTOR = `.${MERMAID_BLOCK_CLASS}`;
const CANVAS_CLASS = "mermaid-canvas";
/**
 * A diagram shrinks to fit the column, but never below this share of its
 * natural width; past that it scrolls inside its box so text stays readable.
 */
const MIN_RENDER_SCALE = 0.75;

let mermaidModule: Promise<Mermaid> | undefined;
let renderQueue: Promise<void> = Promise.resolve();
let renderCount = 0;

function loadMermaid(): Promise<Mermaid> {
  mermaidModule ??= import("mermaid").then(module => module.default);
  return mermaidModule;
}

function readTokens(): SiteTokens {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    background: token("--background"),
    foreground: token("--foreground"),
    accent: token("--accent"),
    accentForeground: token("--accent-foreground"),
    muted: token("--muted"),
    mutedForeground: token("--muted-foreground"),
    fontFamily: getComputedStyle(document.body).fontFamily,
    isDark: root.dataset.theme === "dark",
  };
}

function canvasOf(block: HTMLElement): HTMLElement {
  const existing = block.querySelector<HTMLElement>(`.${CANVAS_CLASS}`);
  if (existing) return existing;
  const canvas = document.createElement("div");
  canvas.className = CANVAS_CLASS;
  block.append(canvas);
  return canvas;
}

/** Lets a wide diagram scroll in its box instead of shrinking to tiny text. */
function setMinimumWidth(svg: SVGSVGElement | null): void {
  const naturalWidth = svg?.viewBox.baseVal?.width;
  if (!svg || !naturalWidth) return;
  svg.style.minWidth = `${Math.round(naturalWidth * MIN_RENDER_SCALE)}px`;
}

async function renderBlock(mermaid: Mermaid, block: HTMLElement) {
  const source =
    block.querySelector(`.${MERMAID_SOURCE_CLASS}`)?.textContent ?? "";
  try {
    renderCount += 1;
    const { svg } = await mermaid.render(`mermaid-svg-${renderCount}`, source);
    const canvas = canvasOf(block);
    // The SVG comes from the post's own source and mermaid sanitizes labels
    // with DOMPurify under securityLevel "strict".
    canvas.innerHTML = svg;
    setMinimumWidth(canvas.querySelector("svg"));
    block.dataset.state = "rendered";
  } catch (error) {
    markFailed(block, error);
  }
}

/**
 * Shows the diagram source with a notice instead of the SVG (see
 * diagrams.css) and keeps the reason in data-error for debugging. The site's
 * lint rules forbid console output, so the failure is surfaced in the page.
 */
function markFailed(block: HTMLElement, error: unknown): void {
  block.dataset.state = "error";
  block.dataset.error = error instanceof Error ? error.message : String(error);
  block.querySelector(`.${CANVAS_CLASS}`)?.remove();
}

function blocksOnPage(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)];
}

async function renderAll(): Promise<void> {
  const blocks = blocksOnPage();
  if (blocks.length === 0) return;
  // Labels are measured while rendering, so wait for the web font.
  const [mermaid] = await Promise.all([loadMermaid(), document.fonts.ready]);
  mermaid.initialize(buildMermaidConfig(readTokens()));
  // mermaid.render is not safe to run concurrently.
  for (const block of blocks) {
    await renderBlock(mermaid, block);
  }
}

/** Queues a full render so a theme toggle never overlaps a page render. */
function scheduleRender(): void {
  renderQueue = renderQueue.then(renderAll).catch(error => {
    // mermaid itself failed to load (e.g. offline): show every source and
    // let the next navigation try the import again.
    mermaidModule = undefined;
    blocksOnPage().forEach(block => markFailed(block, error));
  });
}

// Initial load and every ClientRouter navigation.
document.addEventListener("astro:page-load", scheduleRender);

// Redraw with the new palette when theme.ts flips data-theme on <html>.
new MutationObserver(scheduleRender).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});
