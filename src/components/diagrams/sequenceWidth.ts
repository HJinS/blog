/**
 * Minimum column width for <SequenceTimeline>, worked out from the text at
 * build time. Every column gets the same width (the arrows are percentages
 * of the column count), so the widest need wins: a participant name must fit
 * one piece per line (a word, or the part of a word up to a hyphen, so
 * `kube-apiserver` may wrap as `kube-` / `apiserver`), a message label should
 * fit in three lines across the columns it spans, and a self message in three
 * lines inside its column. Labels can also wrap more lines instead, so they
 * never widen the board past the text column; only a name piece that cannot
 * fit makes the box scroll. When the columns fit, the board stretches to the
 * full width; otherwise the box scrolls sideways.
 *
 * Widths are estimates for the site font (D2Coding): Latin characters are
 * half an em and Hangul and other wide characters a full em.
 */
import type { ResolvedRow, ResolvedSequence } from "./sequenceModel";

/** Smallest column, as before this estimate existed (rem). */
export const MIN_COLUMN_REM = 6.5;
/**
 * Width of the board inside the text column (rem): the 768px column minus
 * its 1rem side padding, the card's 1.25rem padding and its border is
 * 694px, and a little is kept back for rounding.
 */
export const BOARD_REM = 43.25;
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
/**
 * Self messages lose half a rem to the column inset (rem). Their text may
 * run 1.6 columns past the loop, so fitting one column is a safe estimate.
 */
const SELF_CHROME_REM = 2.4;
/** Note inset and padding (rem). */
const NOTE_CHROME_REM = 1.5;

const MESSAGE_LINES = 3;
const SELF_LINES = 3;
const NOTE_LINES = 2;

const STEP_REM = 0.25;

const roundUp = (rem: number) => Math.ceil(rem / STEP_REM) * STEP_REM;
const roundDown = (rem: number) => Math.floor(rem / STEP_REM) * STEP_REM;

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

/**
 * A participant name as words, each split after its inner hyphens. The
 * header keeps every piece on one line and may wrap only between pieces.
 */
export function headWords(label: string): string[][] {
  return label
    .split(/\s+/)
    .filter(word => word.length > 0)
    .map(word => word.match(/[^-]*(?:-+|$)/g)?.filter(Boolean) ?? [word])
    .map(pieces => mergeBareHyphens(pieces));
}

/** Keeps a leading hyphen ("-x") with the piece after it. */
function mergeBareHyphens(pieces: readonly string[]): string[] {
  return pieces.reduce<string[]>((merged, piece) => {
    const previous = merged.at(-1);
    return previous !== undefined && /^-+$/.test(previous)
      ? [...merged.slice(0, -1), previous + piece]
      : [...merged, piece];
  }, []);
}

function headNeed(label: string): number {
  const longestPiece = Math.max(
    ...headWords(label)
      .flat()
      .map(piece => textWidthEm(piece))
  );
  return longestPiece * HEAD_FONT_REM + HEAD_CHROME_REM;
}

/**
 * A message or note label as words, each split after its slashes
 * (`pods/web-a/eviction`). Labels wrap only between words and after a
 * slash; never at a hyphen, which would split `web-a` or an arrow `->`.
 */
export function labelWords(text: string): string[][] {
  return text
    .split(/\s+/)
    .filter(word => word.length > 0)
    .map(word => word.match(/[^/]*(?:\/+|$)/g)?.filter(Boolean) ?? [word]);
}

/** A piece of a label, or the gap after it: a space or a <wbr>. */
export type LabelToken = { piece: string } | { gap: " " | "wbr" };

/** Words of pieces flattened into pieces and the gaps between them. */
function toTokens(words: readonly (readonly string[])[]): LabelToken[] {
  return words.flatMap((pieces, wordIndex) =>
    pieces.flatMap((piece, pieceIndex): LabelToken[] => {
      if (pieceIndex > 0) return [{ gap: "wbr" }, { piece }];
      return wordIndex > 0 ? [{ gap: " " }, { piece }] : [{ piece }];
    })
  );
}

/** A message or note label as tokens (`labelWords`). */
export function labelTokens(text: string): LabelToken[] {
  return toTokens(labelWords(text));
}

/** A participant name as tokens (`headWords`). */
export function headTokens(label: string): LabelToken[] {
  return toTokens(headWords(label));
}

function longestPieceEm(words: readonly (readonly string[])[]): number {
  return Math.max(0, ...words.flat().map(piece => textWidthEm(piece)));
}

/** How wide a column must be for a label: wrapped text and longest piece. */
type LabelNeed = { text: number; piece: number };

function labelNeed(row: ResolvedRow): LabelNeed {
  const text = textWidthEm(row.text) * LABEL_FONT_REM;
  // A piece cannot wrap, so the label is at least as wide as its longest
  // piece. For messages the chrome counts the number badge, which stays on
  // the first line with the first piece.
  const piece = longestPieceEm(labelWords(row.text)) * LABEL_FONT_REM;
  if (row.kind === "note") {
    const columns = row.span + 1;
    return {
      text: (text / NOTE_LINES + NOTE_CHROME_REM) / columns,
      piece: (piece + NOTE_CHROME_REM) / columns,
    };
  }
  if (row.direction === "self") {
    return {
      text: text / SELF_LINES + SELF_CHROME_REM,
      piece: piece + SELF_CHROME_REM,
    };
  }
  return {
    text: (text / MESSAGE_LINES + MESSAGE_CHROME_REM) / row.span,
    piece: (piece + MESSAGE_CHROME_REM) / row.span,
  };
}

/**
 * Wrapping text widens a column up to the label cap; an unbreakable piece
 * may go further, up to the text column's share, so it is not cut.
 */
function rowNeed(row: ResolvedRow, labelCap: number, fitRem: number): number {
  const need = labelNeed(row);
  return Math.max(Math.min(labelCap, need.text), Math.min(fitRem, need.piece));
}

function allRows(sequence: ResolvedSequence): ResolvedRow[] {
  return sequence.rows.flatMap(row =>
    row.kind === "frame"
      ? row.sections.flatMap(section => [...section.rows])
      : [row]
  );
}

/**
 * Minimum width of one column in rem, between the min and max bounds. The
 * floor and the label needs stay within the text column's share per column;
 * participant names can go past it, and then the box scrolls.
 */
export function columnMinRem(sequence: ResolvedSequence): number {
  const fitRem = roundDown(BOARD_REM / sequence.participants.length);
  const floor = Math.min(MIN_COLUMN_REM, fitRem);
  const labelCap = Math.min(MAX_LABEL_COLUMN_REM, fitRem);
  const needs = [
    ...sequence.participants.map(participant => headNeed(participant.label)),
    ...allRows(sequence).map(row => rowNeed(row, labelCap, fitRem)),
  ];
  const widest = Math.max(floor, ...needs);
  return Math.min(MAX_COLUMN_REM, roundUp(widest));
}

/**
 * Columns narrower than the usual minimum (many participants squeezed into
 * the text column) get tighter message label padding (SequenceRow.astro).
 */
export function isCompact(columnRem: number): boolean {
  return columnRem < MIN_COLUMN_REM;
}
