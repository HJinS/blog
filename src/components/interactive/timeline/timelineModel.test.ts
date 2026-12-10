import { describe, expect, test } from "vitest";
import {
  buildTimeline,
  chooseTickStep,
  computeStops,
  describeIntervals,
  eventsAt,
  intersectIntervals,
  lastEventAtOrBefore,
  mergeIntervals,
  segmentAt,
  segmentsFromChanges,
  statesAt,
  subtractIntervals,
  tickTimes,
  type Lane,
} from "./timelineModel";

const LANE: Lane = {
  id: "a",
  label: "A",
  segments: [
    { start: 0, end: 5, label: "one", tone: "ok" },
    { start: 5, end: 10, label: "two", tone: "warn" },
  ],
  events: [
    { time: 2, label: "first", tone: "ok" },
    { time: 5, label: "second", tone: "warn" },
  ],
};

describe("segmentsFromChanges", () => {
  test("turns changes into back-to-back segments", () => {
    expect(
      segmentsFromChanges(
        [
          { time: 0, label: "a", tone: "ok" },
          { time: 3, label: "b", tone: "warn" },
        ],
        10
      )
    ).toEqual([
      { start: 0, end: 3, label: "a", tone: "ok" },
      { start: 3, end: 10, label: "b", tone: "warn" },
    ]);
  });

  test("a later change at the same time wins and repeats merge", () => {
    expect(
      segmentsFromChanges(
        [
          { time: 0, label: "a", tone: "ok" },
          { time: 4, label: "x", tone: "error" },
          { time: 4, label: "a", tone: "ok" },
          { time: 6, label: "b", tone: "warn" },
        ],
        8
      )
    ).toEqual([
      { start: 0, end: 6, label: "a", tone: "ok" },
      { start: 6, end: 8, label: "b", tone: "warn" },
    ]);
  });
});

describe("lookups at the cursor", () => {
  test("segmentAt uses [start, end) and keeps the last one at its end", () => {
    expect(segmentAt(LANE, 4.9)?.label).toBe("one");
    expect(segmentAt(LANE, 5)?.label).toBe("two");
    expect(segmentAt(LANE, 10)?.label).toBe("two");
    expect(segmentAt(LANE, 11)).toBeNull();
  });

  test("eventsAt and lastEventAtOrBefore", () => {
    expect(eventsAt(LANE, 5).map(event => event.label)).toEqual(["second"]);
    expect(lastEventAtOrBefore(LANE, 4)?.label).toBe("first");
    expect(lastEventAtOrBefore(LANE, 1)).toBeNull();
  });
});

describe("buildTimeline", () => {
  test("clips to the axis and collects stops", () => {
    const scenario = buildTimeline({
      duration: 8,
      pixelsPerSecond: 10,
      facts: [],
      lanes: [
        {
          ...LANE,
          events: [...LANE.events, { time: 9, label: "late", tone: "ok" }],
        },
      ],
      dangers: [{ start: 6, end: Infinity, label: "bad" }],
    });
    expect(scenario.lanes[0].segments.at(-1)).toMatchObject({ end: 8 });
    expect(scenario.lanes[0].events).toHaveLength(2);
    expect(scenario.dangers).toEqual([{ start: 6, end: 8, label: "bad" }]);
    expect(scenario.stops).toEqual([0, 2, 5, 6, 8]);
  });

  test("computeStops rounds floating point noise", () => {
    const lane: Lane = {
      ...LANE,
      segments: [],
      events: [{ time: 0.1 + 0.2, label: "x", tone: "ok" }],
    };
    expect(computeStops(1, [lane], [])).toEqual([0, 0.3, 1]);
  });
});

describe("intervals", () => {
  test("merge, intersect and subtract", () => {
    expect(
      mergeIntervals([
        { start: 3, end: 5 },
        { start: 0, end: 2 },
        { start: 2, end: 3 },
      ])
    ).toEqual([{ start: 0, end: 5 }]);
    expect(
      intersectIntervals([{ start: 0, end: 10 }], [{ start: 5, end: 15 }])
    ).toEqual([{ start: 5, end: 10 }]);
    expect(
      subtractIntervals(
        [{ start: 0, end: 10 }],
        [
          { start: 2, end: 3 },
          { start: 8, end: Infinity },
        ]
      )
    ).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 8 },
    ]);
  });

  test("describeIntervals", () => {
    expect(describeIntervals([])).toBe("없음");
    expect(
      describeIntervals([
        { start: 0, end: 2 },
        { start: 5, end: 6.5 },
      ])
    ).toBe("0~2초, 5~6.5초 (3.5초)");
  });

  test("statesAt evaluates at 0 and finite points once", () => {
    expect(
      statesAt([3, Infinity, 3], time => ({
        label: time < 3 ? "a" : "b",
        tone: "ok",
      }))
    ).toEqual([
      { time: 0, label: "a", tone: "ok" },
      { time: 3, label: "b", tone: "ok" },
    ]);
  });
});

describe("axis ticks", () => {
  test("keeps labels at least 44px apart", () => {
    expect(chooseTickStep(18)).toBe(5);
    expect(chooseTickStep(7.5)).toBe(10);
    expect(chooseTickStep(2.5)).toBe(30);
    expect(tickTimes(25, 10)).toEqual([0, 10, 20]);
  });
});
