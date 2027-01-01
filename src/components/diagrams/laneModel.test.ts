import { describe, expect, test } from "vitest";
import { resolveLanes, type Lane } from "./laneModel";

const lanes: Lane[] = [
  {
    label: "Background",
    detail: "소유자 먼저",
    bars: [
      { label: "소유자 제거", start: 0, end: 1, tone: "danger" },
      { label: "GC가 나중에 자식 삭제", start: 1, end: 4 },
    ],
  },
  {
    label: "Orphan",
    bars: [{ label: "자식은 계속 실행", start: 0, end: 4, ongoing: true }],
  },
];

describe("resolveLanes", () => {
  test("keeps lane and bar order and fills in defaults", () => {
    const [background, orphan] = resolveLanes(lanes, 4);
    expect(background).toMatchObject({
      label: "Background",
      detail: "소유자 먼저",
    });
    expect(background.bars.map(bar => bar.label)).toEqual([
      "소유자 제거",
      "GC가 나중에 자식 삭제",
    ]);
    expect(background.bars[1]).toMatchObject({
      tone: "default",
      ongoing: false,
    });
    expect(orphan.bars[0]).toMatchObject({ ongoing: true });
  });

  test("turns half-open slot ranges into CSS grid columns", () => {
    const [background] = resolveLanes(lanes, 4);
    expect(background.bars.map(bar => bar.column)).toEqual(["1 / 2", "2 / 5"]);
  });

  test("describes each bar's span in words for screen readers", () => {
    const [background] = resolveLanes(lanes, 4);
    expect(background.bars.map(bar => bar.span)).toEqual([
      "구간 1",
      "구간 2-4",
    ]);
  });

  test("rejects an empty lane list", () => {
    expect(() => resolveLanes([], 4)).toThrow(/lanes must not be empty/);
  });

  test("rejects a lane without bars", () => {
    expect(() => resolveLanes([{ label: "Foreground", bars: [] }], 4)).toThrow(
      /lane "Foreground" has no bars/
    );
  });

  test("rejects a slot count that is not a positive integer", () => {
    expect(() => resolveLanes(lanes, 0)).toThrow(/slots/);
    expect(() => resolveLanes(lanes, 2.5)).toThrow(/slots/);
  });

  test("rejects bars outside the axis or with no length", () => {
    const lane = (start: number, end: number): Lane[] => [
      { label: "L", bars: [{ label: "막대", start, end }] },
    ];
    expect(() => resolveLanes(lane(-1, 1), 4)).toThrow(/bar "막대"/);
    expect(() => resolveLanes(lane(0, 5), 4)).toThrow(/bar "막대"/);
    expect(() => resolveLanes(lane(2, 2), 4)).toThrow(/bar "막대"/);
    expect(() => resolveLanes(lane(0.5, 2), 4)).toThrow(/bar "막대"/);
  });
});
