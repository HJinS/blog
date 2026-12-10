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
    expect(rows[0]).toMatchObject({
      direction: "self",
      start: 1,
      span: 0,
      loopSide: "right",
    });
  });

  test("loops a self message on the last column out to the left", () => {
    const { rows } = resolveSequence(participants, [
      { from: "B", to: "B", text: "적용" },
      { from: "C", to: "B", text: "요청" },
    ]);
    expect(rows[0]).toMatchObject({ direction: "self", loopSide: "left" });
    expect(rows[1]).toMatchObject({ loopSide: "right" });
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

  test("resolves a frame's sections and keeps numbering across them", () => {
    const { rows } = resolveSequence(participants, [
      { from: "C", to: "A", text: "요청" },
      {
        frame: "alt",
        sections: [
          {
            label: "태그 일치",
            items: [{ from: "A", to: "A", text: "복호화" }],
          },
          {
            label: "태그 불일치",
            items: [
              { note: "평문 없음", over: "A" },
              { from: "A", to: "C", text: "실패", reply: true },
            ],
          },
        ],
      },
      { from: "C", to: "B", text: "다음" },
    ]);
    expect(rows.map(row => row.kind)).toEqual(["message", "frame", "message"]);
    const frame = rows[1];
    if (frame.kind !== "frame") throw new Error("expected a frame");
    expect(frame.frame).toBe("alt");
    expect(frame.title).toBe("조건 분기");
    expect(frame.sections.map(section => section.label)).toEqual([
      "태그 일치",
      "태그 불일치",
    ]);
    expect(frame.sections[0].rows[0]).toMatchObject({ number: 2 });
    expect(frame.sections[1].rows[1]).toMatchObject({ number: 3 });
    expect(rows[2]).toMatchObject({ number: 4 });
  });

  test("names each frame kind in Korean", () => {
    const titles = (["alt", "opt", "loop", "par"] as const).map(frame => {
      const { rows } = resolveSequence(participants, [
        {
          frame,
          sections: [{ label: "x", items: [{ note: "n", over: "A" }] }],
        },
      ]);
      return rows[0].kind === "frame" ? rows[0].title : "";
    });
    expect(titles).toEqual(["조건 분기", "선택", "반복", "병렬"]);
  });

  test("rejects an empty frame, an empty section and nested frames", () => {
    expect(() =>
      resolveSequence(participants, [{ frame: "alt", sections: [] }])
    ).toThrow("at least one section");
    expect(() =>
      resolveSequence(participants, [
        { frame: "opt", sections: [{ label: "x", items: [] }] },
      ])
    ).toThrow('section "x" is empty');
    expect(() =>
      resolveSequence(participants, [
        {
          frame: "loop",
          sections: [
            {
              label: "x",
              items: [
                {
                  frame: "opt",
                  sections: [{ label: "y", items: [{ note: "n", over: "A" }] }],
                } as never,
              ],
            },
          ],
        },
      ])
    ).toThrow("cannot be nested");
  });
  test("marks a lost message and rejects a lost self message", () => {
    const { rows } = resolveSequence(participants, [
      { from: "B", to: "C", text: "응답 없음", reply: true, lost: true },
      { from: "C", to: "A", text: "PREPARE" },
    ]);
    expect(rows[0]).toMatchObject({ lost: true, direction: "left" });
    expect(rows[1]).toMatchObject({ lost: false });
    expect(() =>
      resolveSequence(participants, [
        { from: "A", to: "A", text: "x", lost: true },
      ])
    ).toThrow('self message "x" cannot be lost');
  });
});
