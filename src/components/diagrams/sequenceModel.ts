/**
 * Data model for <SequenceTimeline>: participants are columns and each item
 * is a row, either a message between two columns or a note over a range of
 * columns. A frame (alt, opt, loop, par) boxes a few rows into labelled
 * sections, like mermaid's alt/else. Positions are column indexes; the
 * component turns them into percentages, so no layout runs in the browser.
 */

export type SequenceTone = "default" | "accent" | "danger";

export type SequenceParticipant = Readonly<{
  id: string;
  label: string;
  /** Small second line under the label. */
  detail?: string;
}>;

export type SequenceMessage = Readonly<{
  from: string;
  to: string;
  text: string;
  /** Dashed line, for responses. */
  reply?: boolean;
  /** Never arrives: a cross instead of an arrowhead (mermaid's `-x`). */
  lost?: boolean;
  tone?: SequenceTone;
}>;

export type SequenceNote = Readonly<{
  note: string;
  /** One participant id, or two ids for a note spanning that range. */
  over: string | readonly string[];
  tone?: SequenceTone;
}>;

export type SequenceFrameKind = "alt" | "opt" | "loop" | "par";

export type SequenceFrame = Readonly<{
  frame: SequenceFrameKind;
  /** alt: one section per case; opt, loop: one section with the condition. */
  sections: readonly Readonly<{
    label: string;
    items: readonly (SequenceMessage | SequenceNote)[];
  }>[];
}>;

export type SequenceItem = SequenceMessage | SequenceNote | SequenceFrame;

export type ResolvedMessage = Readonly<{
  kind: "message";
  number: number;
  text: string;
  fromLabel: string;
  toLabel: string;
  /** Leftmost column the arrow touches. */
  start: number;
  /** Number of column gaps the arrow crosses; 0 for a self message. */
  span: number;
  direction: "right" | "left" | "self";
  /**
   * Side a self message loops out to: left on the last of several columns,
   * where the right side has no room inside the box.
   */
  loopSide: "right" | "left";
  reply: boolean;
  lost: boolean;
  tone: SequenceTone;
}>;

export type ResolvedNote = Readonly<{
  kind: "note";
  text: string;
  start: number;
  span: number;
  tone: SequenceTone;
}>;

export type ResolvedRow = ResolvedMessage | ResolvedNote;

export type ResolvedFrame = Readonly<{
  kind: "frame";
  frame: SequenceFrameKind;
  /** Korean name of the frame kind, shown on the box. */
  title: string;
  sections: readonly Readonly<{
    label: string;
    rows: readonly ResolvedRow[];
  }>[];
}>;

export type ResolvedSequence = Readonly<{
  participants: readonly SequenceParticipant[];
  rows: readonly (ResolvedRow | ResolvedFrame)[];
}>;

const FRAME_TITLE: Record<SequenceFrameKind, string> = {
  alt: "조건 분기",
  opt: "선택",
  loop: "반복",
  par: "병렬",
};

function isNote(item: SequenceItem): item is SequenceNote {
  return "note" in item;
}

function isFrame(item: SequenceItem): item is SequenceFrame {
  return "frame" in item;
}

function columnIndex(columns: Map<string, number>, id: string): number {
  const index = columns.get(id);
  if (index === undefined) {
    throw new Error(`SequenceTimeline: unknown participant "${id}"`);
  }
  return index;
}

function resolveNote(
  note: SequenceNote,
  columns: Map<string, number>
): ResolvedNote {
  const ids = typeof note.over === "string" ? [note.over] : note.over;
  if (ids.length === 0 || ids.length > 2) {
    throw new Error(
      `SequenceTimeline: note "${note.note}" must be over one or two participants`
    );
  }
  const indexes = ids.map(id => columnIndex(columns, id));
  const start = Math.min(...indexes);
  return {
    kind: "note",
    text: note.note,
    start,
    span: Math.max(...indexes) - start,
    tone: note.tone ?? "accent",
  };
}

function resolveMessage(
  message: SequenceMessage,
  number: number,
  columns: Map<string, number>,
  participants: readonly SequenceParticipant[]
): ResolvedMessage {
  const from = columnIndex(columns, message.from);
  const to = columnIndex(columns, message.to);
  const direction = from === to ? "self" : from < to ? "right" : "left";
  if (direction === "self" && message.lost) {
    throw new Error(
      `SequenceTimeline: self message "${message.text}" cannot be lost`
    );
  }
  return {
    kind: "message",
    number,
    text: message.text,
    fromLabel: participants[from].label,
    toLabel: participants[to].label,
    start: Math.min(from, to),
    span: Math.abs(to - from),
    direction,
    loopSide:
      direction === "self" && from > 0 && from === participants.length - 1
        ? "left"
        : "right",
    reply: message.reply ?? false,
    lost: message.lost ?? false,
    tone: message.tone ?? "default",
  };
}

function indexColumns(
  participants: readonly SequenceParticipant[]
): Map<string, number> {
  if (participants.length === 0) {
    throw new Error("SequenceTimeline: participants must not be empty");
  }
  const columns = new Map<string, number>();
  participants.forEach((participant, index) => {
    if (columns.has(participant.id)) {
      throw new Error(
        `SequenceTimeline: duplicate participant id "${participant.id}"`
      );
    }
    columns.set(participant.id, index);
  });
  return columns;
}

type RowResolver = (item: SequenceMessage | SequenceNote) => ResolvedRow;

function resolveFrame(
  frame: SequenceFrame,
  resolveRow: RowResolver
): ResolvedFrame {
  if (frame.sections.length === 0) {
    throw new Error(
      `SequenceTimeline: ${frame.frame} frame needs at least one section`
    );
  }
  return {
    kind: "frame",
    frame: frame.frame,
    title: FRAME_TITLE[frame.frame],
    sections: frame.sections.map(section => {
      if (section.items.length === 0) {
        throw new Error(
          `SequenceTimeline: frame section "${section.label}" is empty`
        );
      }
      return { label: section.label, rows: section.items.map(resolveRow) };
    }),
  };
}

/** Maps participant ids to columns and numbers the messages in order. */
export function resolveSequence(
  participants: readonly SequenceParticipant[],
  items: readonly SequenceItem[]
): ResolvedSequence {
  const columns = indexColumns(participants);
  // Messages are numbered in reading order, inside frames too.
  let messageCount = 0;
  const resolveRow: RowResolver = item => {
    if (isFrame(item)) {
      throw new Error("SequenceTimeline: frames cannot be nested");
    }
    if (isNote(item)) return resolveNote(item, columns);
    messageCount += 1;
    return resolveMessage(item, messageCount, columns, participants);
  };
  const rows = items.map(item =>
    isFrame(item) ? resolveFrame(item, resolveRow) : resolveRow(item)
  );
  return { participants, rows };
}
