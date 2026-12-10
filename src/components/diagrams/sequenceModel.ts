/**
 * Data model for <SequenceTimeline>: participants are columns and each item
 * is a row, either a message between two columns or a note over a range of
 * columns. Positions are column indexes; the component turns them into
 * percentages, so no layout runs in the browser.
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
  tone?: SequenceTone;
}>;

export type SequenceNote = Readonly<{
  note: string;
  /** One participant id, or two ids for a note spanning that range. */
  over: string | readonly string[];
  tone?: SequenceTone;
}>;

export type SequenceItem = SequenceMessage | SequenceNote;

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
  reply: boolean;
  tone: SequenceTone;
}>;

export type ResolvedNote = Readonly<{
  kind: "note";
  text: string;
  start: number;
  span: number;
  tone: SequenceTone;
}>;

export type ResolvedSequence = Readonly<{
  participants: readonly SequenceParticipant[];
  rows: readonly (ResolvedMessage | ResolvedNote)[];
}>;

function isNote(item: SequenceItem): item is SequenceNote {
  return "note" in item;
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
  return {
    kind: "message",
    number,
    text: message.text,
    fromLabel: participants[from].label,
    toLabel: participants[to].label,
    start: Math.min(from, to),
    span: Math.abs(to - from),
    direction,
    reply: message.reply ?? false,
    tone: message.tone ?? "default",
  };
}

/** Maps participant ids to columns and numbers the messages in order. */
export function resolveSequence(
  participants: readonly SequenceParticipant[],
  items: readonly SequenceItem[]
): ResolvedSequence {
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

  let messageCount = 0;
  const rows = items.map(item => {
    if (isNote(item)) return resolveNote(item, columns);
    messageCount += 1;
    return resolveMessage(item, messageCount, columns, participants);
  });
  return { participants, rows };
}
