/**
 * Minimum column width for <SequenceTimeline>, worked out from the text at
 * build time. Every column gets the same width (the arrows are percentages
 * of the column count), so the widest need wins: a participant name must fit
 * on its own line per word, a message label should fit in three lines across
 * the columns it spans, and a self message in three lines inside its column.
 * When the columns fit the page the board stretches to the full width;
 * otherwise the box scrolls sideways.
 *
 * Widths are estimates for the site font (D2Coding): Latin characters are
 * half an em and Hangul and other wide characters a full em.
 */
import type { ResolvedRow, ResolvedSequence } from "./sequenceModel";

/** Smallest column, as before this estimate existed (rem). */
export const MIN_COLUMN_REM = 6.5;
/** Largest column, so one long name cannot blow up the whole board (rem). */
export const MAX_COLUMN_REM = 11;
/**
 * Largest column a message or note label may ask for (rem). Labels can wrap
 * one more line instead, which keeps five columns inside the normal text
 * width (5 x 8.5rem = 680px) without a scrollbar.
 */
export const MAX_LABEL_COLUMN_REM = 8.5;

/** Font sizes in rem: participant names are text-sm, labels text-xs. */
const HEAD_FONT_REM = 0.875;
const LABEL_FONT_REM = 0.75;

/** Cell padding, border and the gap between header cells (rem). */
const HEAD_CHROME_REM = 1.6;
/** Message padding, number badge and label padding (rem). */
const MESSAGE_CHROME_REM = 2.9;
/** Self messages lose half a rem to the column inset (rem). */
const SELF_CHROME_REM = 2.4;
/** Note inset and padding (rem). */
const NOTE_CHROME_REM = 1.5;

const MESSAGE_LINES = 3;
const SELF_LINES = 3;
const NOTE_LINES = 2;

const STEP_REM = 0.25;

function isWide(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x11ff) ||
    (codePoint >= 0x2e80 && codePoint <= 0x9fff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60)
  );
}

/** Width of `text` in em for a font where Latin is half as wide as Hangul. */
export function textWidthEm(text: string): number {
  return [...text].reduce(
    (sum, char) => sum + (isWide(char.codePointAt(0) ?? 0) ? 1 : 0.5),
    0
  );
}

function headNeed(label: string): number {
  const longestWord = Math.max(
    ...label.split(/\s+/).map(word => textWidthEm(word))
  );
  return longestWord * HEAD_FONT_REM + HEAD_CHROME_REM;
}

function labelNeed(row: ResolvedRow): number {
  const text = textWidthEm(row.text) * LABEL_FONT_REM;
  if (row.kind === "note") {
    return (text / NOTE_LINES + NOTE_CHROME_REM) / (row.span + 1);
  }
  if (row.direction === "self") {
    return text / SELF_LINES + SELF_CHROME_REM;
  }
  return (text / MESSAGE_LINES + MESSAGE_CHROME_REM) / row.span;
}

function rowNeed(row: ResolvedRow): number {
  return Math.min(MAX_LABEL_COLUMN_REM, labelNeed(row));
}

function allRows(sequence: ResolvedSequence): ResolvedRow[] {
  return sequence.rows.flatMap(row =>
    row.kind === "frame"
      ? row.sections.flatMap(section => [...section.rows])
      : [row]
  );
}

/** Minimum width of one column in rem, between the min and max bounds. */
export function columnMinRem(sequence: ResolvedSequence): number {
  const needs = [
    ...sequence.participants.map(participant => headNeed(participant.label)),
    ...allRows(sequence).map(rowNeed),
  ];
  const widest = Math.max(MIN_COLUMN_REM, ...needs);
  const rounded = Math.ceil(widest / STEP_REM) * STEP_REM;
  return Math.min(MAX_COLUMN_REM, rounded);
}
