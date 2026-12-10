import { describe, expect, test } from "vitest";
import { resolveSequence, type SequenceParticipant } from "./sequenceModel";

const participants: SequenceParticipant[] = [
  { id: "C", label: "코디네이터" },
  { id: "A", label: "참여자 A" },
  { id: "B", label: "참여자 B" },
];

describe("resolveSequence", () => {
  test("maps a message to its leftmost column and span", () => {
    const { rows } = resolveSequence(participants, [
      { from: "C", to: "B", text: "PREPARE" },
      { from: "B", to: "C", text: "YES", reply: true },
    ]);
    expect(rows[0]).toMatchObject({
      kind: "message",
      start: 0,
      span: 2,
      direction: "right",
      reply: false,
      fromLabel: "코디네이터",
      toLabel: "참여자 B",
    });
    expect(rows[1]).toMatchObject({
      start: 0,
      span: 2,
      direction: "left",
      reply: true,
    });
  });

  test("marks a message to the same participant as a self message", () => {
    const { rows } = resolveSequence(participants, [
      { from: "A", to: "A", text: "로그 기록" },
    ]);
    expect(rows[0]).toMatchObject({ direction: "self", start: 1, span: 0 });
  });

  test("numbers messages only, skipping notes", () => {
    const { rows } = resolveSequence(participants, [
      { from: "C", to: "A", text: "1" },
      { note: "메모", over: "C" },
      { from: "C", to: "B", text: "2" },
    ]);
    expect(rows.map(r => (r.kind === "message" ? r.number : null))).toEqual([
      1,
      null,
      2,
    ]);
  });

  test("spans a note over one or two participants, accent by default", () => {
    const { rows } = resolveSequence(participants, [
      { note: "하나", over: "A" },
      { note: "둘", over: ["B", "A"] },
      { note: "경고", over: "C", tone: "danger" },
    ]);
    expect(rows).toEqual([
      { kind: "note", text: "하나", start: 1, span: 0, tone: "accent" },
      { kind: "note", text: "둘", start: 1, span: 1, tone: "accent" },
      { kind: "note", text: "경고", start: 0, span: 0, tone: "danger" },
    ]);
  });

  test("rejects unknown participants", () => {
    expect(() =>
      resolveSequence(participants, [{ from: "C", to: "X", text: "?" }])
    ).toThrow('unknown participant "X"');
    expect(() =>
      resolveSequence(participants, [{ note: "?", over: ["A", "Z"] }])
    ).toThrow('unknown participant "Z"');
  });

  test("rejects a note over zero or three participants", () => {
    expect(() =>
      resolveSequence(participants, [{ note: "?", over: [] }])
    ).toThrow("one or two participants");
    expect(() =>
      resolveSequence(participants, [{ note: "?", over: ["A", "B", "C"] }])
    ).toThrow("one or two participants");
  });

  test("rejects empty or duplicate participants", () => {
    expect(() => resolveSequence([], [])).toThrow("must not be empty");
    expect(() =>
      resolveSequence(
        [
          { id: "A", label: "a" },
          { id: "A", label: "b" },
        ],
        []
      )
    ).toThrow('duplicate participant id "A"');
  });
});
