import { describe, expect, test } from "vitest";
import {
  clampFrames,
  DEFAULT_REFERENCE,
  describeStep,
  emptyFrames,
  isAlgorithm,
  isBeladyAnomaly,
  MAX_FRAMES,
  MAX_PAGE_LENGTH,
  MAX_REFERENCES,
  parseReferenceString,
  simulate,
  type Algorithm,
  type ReplacementStep,
} from "./pageReplacementModel";

const BELADY = DEFAULT_REFERENCE.split(" ");

function pagesOf(step: ReplacementStep): (string | null)[] {
  return step.frames.map(frame => frame.page);
}

function bitsOf(step: ReplacementStep): boolean[] {
  return step.frames.map(frame => frame.refBit);
}

function results(algorithm: Algorithm, frames: number): string {
  return simulate(algorithm, BELADY, frames)
    .steps.map(step => (step.hit ? "H" : "F"))
    .join("");
}

describe("parseReferenceString", () => {
  test("splits on spaces and commas", () => {
    const result = parseReferenceString(" 1, 2  3,4 ");
    expect(result).toEqual({ ok: true, pages: ["1", "2", "3", "4"] });
  });

  test("rejects an empty string", () => {
    expect(parseReferenceString("  , ").ok).toBe(false);
  });

  test("rejects more than the maximum number of references", () => {
    const raw = Array.from({ length: MAX_REFERENCES + 1 }, () => "1").join(" ");
    expect(parseReferenceString(raw).ok).toBe(false);
  });

  test("rejects a page name that is too long", () => {
    const tooLong = "x".repeat(MAX_PAGE_LENGTH + 1);
    expect(parseReferenceString(`1 ${tooLong}`).ok).toBe(false);
  });
});

describe("clampFrames, isAlgorithm, emptyFrames", () => {
  test("clamps the frame count into range", () => {
    expect(clampFrames(0)).toBe(1);
    expect(clampFrames(99)).toBe(MAX_FRAMES);
    expect(clampFrames(Number.NaN)).toBe(1);
    expect(clampFrames(3.7)).toBe(3);
  });

  test("recognises only known algorithms", () => {
    expect(isAlgorithm("clock")).toBe(true);
    expect(isAlgorithm("lfu")).toBe(false);
  });

  test("returns empty slots before the first access", () => {
    expect(emptyFrames(3).map(slot => slot.page)).toEqual([null, null, null]);
  });
});

describe("FIFO on the post's reference string", () => {
  test("3 frames: 9 faults with hits at accesses 8, 9 and 12", () => {
    expect(simulate("fifo", BELADY, 3).totalFaults).toBe(9);
    expect(results("fifo", 3)).toBe("FFFFFFFHHFFH");
  });

  test("3 frames: queue order matches the post's table", () => {
    const { steps } = simulate("fifo", BELADY, 3);
    expect(steps[3].order).toEqual(["2", "3", "4"]);
    expect(steps[3].evicted).toBe("1");
    expect(steps[6].order).toEqual(["1", "2", "5"]);
    expect(steps[9].order).toEqual(["2", "5", "3"]);
    expect(steps[10].order).toEqual(["5", "3", "4"]);
  });

  test("4 frames: 10 faults with hits only at accesses 5 and 6", () => {
    const run = simulate("fifo", BELADY, 4);
    expect(run.totalFaults).toBe(10);
    expect(results("fifo", 4)).toBe("FFFFHHFFFFFF");
    expect(run.steps[6].order).toEqual(["2", "3", "4", "5"]);
  });

  test("Belady's anomaly: more frames, more faults (9 -> 10)", () => {
    const fewer = simulate("fifo", BELADY, 3);
    const more = simulate("fifo", BELADY, 4);
    expect(isBeladyAnomaly(fewer, more)).toBe(true);
  });

  test("hits do not reorder the FIFO queue", () => {
    const { steps } = simulate("fifo", ["1", "2", "1"], 2);
    expect(steps[2].order).toEqual(["1", "2"]);
  });

  test("a new page reuses the evicted page's frame slot", () => {
    const { steps } = simulate("fifo", BELADY, 3);
    expect(pagesOf(steps[3])).toEqual(["4", "2", "3"]);
    expect(steps[3].slot).toBe(0);
  });
});

describe("LRU on the post's reference string", () => {
  test("3 frames: 10 faults, recency order matches the post's table", () => {
    const run = simulate("lru", BELADY, 3);
    expect(run.totalFaults).toBe(10);
    expect(run.steps[7].order).toEqual(["2", "5", "1"]);
    expect(run.steps[8].order).toEqual(["5", "1", "2"]);
    expect(run.steps[9].evicted).toBe("5");
    expect(run.steps[11].order).toEqual(["3", "4", "5"]);
  });

  test("4 frames: 8 faults, so no anomaly", () => {
    const fewer = simulate("lru", BELADY, 3);
    const more = simulate("lru", BELADY, 4);
    expect(more.totalFaults).toBe(8);
    expect(isBeladyAnomaly(fewer, more)).toBe(false);
  });

  test("stack property: 3-frame contents stay inside the 4-frame contents", () => {
    const three = simulate("lru", BELADY, 3).steps;
    const four = simulate("lru", BELADY, 4).steps;
    three.forEach((step, index) => {
      const bigger = new Set(pagesOf(four[index]));
      const missing = pagesOf(step).filter(
        page => page !== null && !bigger.has(page)
      );
      expect(missing).toEqual([]);
    });
  });
});

describe("Clock", () => {
  test("fills empty frames in order and returns the hand to F0", () => {
    const { steps } = simulate("clock", ["1", "2", "3"], 3);
    expect(pagesOf(steps[2])).toEqual(["1", "2", "3"]);
    expect(bitsOf(steps[2])).toEqual([true, true, true]);
    expect(steps[2].hand).toBe(0);
  });

  test("when every bit is 1 the hand clears all of them and evicts like FIFO", () => {
    const fault = simulate("clock", ["1", "2", "3", "4"], 3).steps[3];
    expect(fault.clearedSlots).toEqual([0, 1, 2]);
    expect(fault.evicted).toBe("1");
    expect(fault.slot).toBe(0);
    expect(fault.hand).toBe(1);
    expect(bitsOf(fault)).toEqual([true, false, false]);
  });

  test("a hit sets the bit and leaves the hand where it was", () => {
    const { steps } = simulate("clock", ["1", "2", "3", "4", "2"], 3);
    expect(steps[4].hit).toBe(true);
    expect(bitsOf(steps[4])).toEqual([true, true, false]);
    expect(steps[4].hand).toBe(steps[3].hand);
  });

  test("a page with bit 1 gets a second chance, the next bit-0 page goes", () => {
    // A B C D fill, X clears all four and replaces A in F0 (hand -> F1).
    // B and D hit, so bits are X1 B1 C0 D1 with the hand on B.
    const references = ["A", "B", "C", "D", "X", "B", "D", "E"];
    const fault = simulate("clock", references, 4).steps[7];
    expect(fault.clearedSlots).toEqual([1]);
    expect(fault.evicted).toBe("C");
    expect(pagesOf(fault)).toEqual(["X", "B", "E", "D"]);
    expect(bitsOf(fault)).toEqual([true, false, true, true]);
    expect(fault.hand).toBe(3);
  });

  test("on the post's reference string: 9 faults with 3 frames, 10 with 4", () => {
    expect(simulate("clock", BELADY, 3).totalFaults).toBe(9);
    expect(simulate("clock", BELADY, 4).totalFaults).toBe(10);
  });
});

describe("OPT", () => {
  test("3 frames: 7 faults, the lower bound for this string", () => {
    expect(simulate("opt", BELADY, 3).totalFaults).toBe(7);
    expect(results("opt", 3)).toBe("FFFFHHFHHFFH");
  });

  test("evicts the page used furthest in the future", () => {
    const { steps } = simulate("opt", BELADY, 3);
    // Access 4 (page 4): 1 is next used at 5, 2 at 6, 3 at 10 -> evict 3.
    expect(steps[3].evicted).toBe("3");
    expect(steps[3].nextUse).toEqual([5, 6, 11]);
    // Access 7 (page 5): 1 at 8, 2 at 9, 4 at 11 -> evict 4.
    expect(steps[6].evicted).toBe("4");
  });

  test("pages never used again go first, lowest slot on a tie", () => {
    const step = simulate("opt", BELADY, 3).steps[9];
    // Access 10 (page 3): neither 1 nor 2 is used again -> F0 (page 1).
    expect(step.evicted).toBe("1");
    expect(step.slot).toBe(0);
    expect(step.nextUse).toEqual([null, null, 12]);
  });

  test("4 frames: 6 faults, no anomaly", () => {
    const fewer = simulate("opt", BELADY, 3);
    const more = simulate("opt", BELADY, 4);
    expect(more.totalFaults).toBe(6);
    expect(isBeladyAnomaly(fewer, more)).toBe(false);
  });

  test("no algorithm has fewer faults than OPT", () => {
    const others: Algorithm[] = ["fifo", "lru", "clock"];
    for (const frames of [1, 2, 3, 4, 5]) {
      const best = simulate("opt", BELADY, frames).totalFaults;
      const worse = others.filter(
        algorithm => simulate(algorithm, BELADY, frames).totalFaults < best
      );
      expect(worse).toEqual([]);
    }
  });
});

describe("simulate bookkeeping", () => {
  test("counts faults and hits cumulatively", () => {
    const { steps } = simulate("fifo", ["1", "1", "2"], 2);
    expect(steps.map(step => [step.faults, step.hits])).toEqual([
      [1, 0],
      [1, 1],
      [2, 1],
    ]);
  });

  test("works on a frozen reference array and keeps earlier steps intact", () => {
    const references = Object.freeze(["1", "2", "3", "1"]);
    const { steps } = simulate("lru", references, 2);
    expect(pagesOf(steps[1])).toEqual(["1", "2"]);
    expect(pagesOf(steps[3])).toEqual(["3", "1"]);
  });

  test("an empty reference string has no steps and no faults", () => {
    const run = simulate("fifo", [], 3);
    expect(run.steps).toEqual([]);
    expect(run.totalFaults).toBe(0);
  });

  test("a single frame faults on every change of page", () => {
    expect(simulate("clock", ["1", "2", "2", "1"], 1).totalFaults).toBe(3);
  });

  test("only Clock reports a hand, only OPT reports next uses", () => {
    const first = (algorithm: Algorithm) =>
      simulate(algorithm, ["1"], 2).steps[0];
    expect(first("clock").hand).toBe(1);
    expect(first("fifo").hand).toBeNull();
    expect(first("opt").nextUse).toEqual([null, null]);
    expect(first("lru").nextUse).toBeNull();
    expect(first("opt").order).toBeNull();
  });
});

describe("describeStep", () => {
  test("describes a hit", () => {
    const step = simulate("fifo", BELADY, 3).steps[7];
    expect(describeStep(step)).toBe(
      "8번째 접근, 페이지 1: 적중, 이미 F1에 있음"
    );
  });

  test("describes a fault into an empty frame", () => {
    const step = simulate("fifo", BELADY, 3).steps[0];
    expect(describeStep(step)).toBe(
      "1번째 접근, 페이지 1: 폴트, 빈 프레임 F0에 적재"
    );
  });

  test("describes a Clock sweep with cleared bits", () => {
    const step = simulate("clock", BELADY, 3).steps[3];
    expect(describeStep(step)).toBe(
      "4번째 접근, 페이지 4: 폴트, 바늘이 F0, F1, F2의 참조 비트를 0으로 지움, F0의 페이지 1 퇴출 후 적재"
    );
  });

  test("mentions the reference bit on a Clock hit", () => {
    const step = simulate("clock", ["1", "1"], 2).steps[1];
    expect(describeStep(step)).toBe(
      "2번째 접근, 페이지 1: 적중, 이미 F0에 있음, 참조 비트 1"
    );
  });
});
