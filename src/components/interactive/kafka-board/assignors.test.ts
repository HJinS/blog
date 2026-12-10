import { describe, expect, test } from "vitest";
import {
  cooperativeAssign,
  rangeAssign,
  roundRobinAssign,
  stickyAssign,
} from "./assignors";

const three = ["C1", "C2", "C3"];
const rangeLayout = rangeAssign(12, three);

describe("RangeAssignor and RoundRobinAssignor (section 6)", () => {
  test("12 partitions over 3 members", () => {
    expect(rangeLayout).toEqual({
      C1: [0, 1, 2, 3],
      C2: [4, 5, 6, 7],
      C3: [8, 9, 10, 11],
    });
    expect(roundRobinAssign(12, three)).toEqual({
      C1: [0, 3, 6, 9],
      C2: [1, 4, 7, 10],
      C3: [2, 5, 8, 11],
    });
  });

  test("uneven split: the first members get one extra", () => {
    expect(rangeAssign(7, three)).toEqual({
      C1: [0, 1, 2],
      C2: [3, 4],
      C3: [5, 6],
    });
  });

  test("more members than partitions leaves some idle", () => {
    expect(rangeAssign(2, three)).toEqual({ C1: [0], C2: [1], C3: [] });
  });
});

describe("StickyAssignor (constrained path)", () => {
  test("section 6: adding C4 takes one partition from each", () => {
    const { assignment, transferring } = stickyAssign(
      12,
      [...three, "C4"],
      rangeLayout
    );
    expect(assignment).toEqual({
      C1: [0, 1, 2],
      C2: [4, 5, 6],
      C3: [8, 9, 10],
      C4: [3, 7, 11],
    });
    expect([...transferring.keys()]).toEqual([3, 7, 11]);
  });

  test("section 5: C1 crashes, its partitions go round robin to C2 and C3", () => {
    // The post shows C2 + [0, 1] and C3 + [2, 3]; the client alternates.
    const { assignment } = stickyAssign(12, ["C2", "C3"], {
      C2: [4, 5, 6, 7],
      C3: [8, 9, 10, 11],
    });
    expect(assignment).toEqual({
      C2: [4, 5, 6, 7, 0, 2],
      C3: [8, 9, 10, 11, 1, 3],
    });
  });

  test("section 3: C1 of four crashes, 0, 4 and 8 spread over the rest", () => {
    const { assignment } = stickyAssign(
      12,
      ["C2", "C3", "C4"],
      roundRobinAssign(12, ["C1", "C2", "C3", "C4"])
    );
    expect(assignment).toEqual({
      C2: [1, 5, 9, 0],
      C3: [2, 6, 10, 4],
      C4: [3, 7, 11, 8],
    });
  });

  test("a fresh group without owners gets a round-robin layout", () => {
    expect(stickyAssign(7, three, {}).assignment).toEqual({
      C1: [0, 3, 6],
      C2: [1, 4],
      C3: [2, 5],
    });
  });

  test("uneven quotas: only one member may keep the larger share", () => {
    const { assignment } = stickyAssign(7, three, {
      C1: [0, 1, 2, 3],
      C2: [4, 5, 6],
    });
    expect(assignment).toEqual({ C1: [0, 1, 2], C2: [4, 5], C3: [3, 6] });
  });
});

describe("CooperativeStickyAssignor", () => {
  test("first round holds back the partitions that change owner", () => {
    const { assignment, transferring } = cooperativeAssign(
      12,
      [...three, "C4"],
      rangeLayout
    );
    expect(assignment).toEqual({
      C1: [0, 1, 2],
      C2: [4, 5, 6],
      C3: [8, 9, 10],
      C4: [],
    });
    expect(transferring.size).toBe(3);
    const second = cooperativeAssign(12, [...three, "C4"], assignment);
    expect(second.assignment.C4).toEqual([3, 7, 11]);
    expect(second.transferring.size).toBe(0);
  });

  test("partitions of a crashed member are not held back", () => {
    const { assignment, transferring } = cooperativeAssign(12, ["C2", "C3"], {
      C2: [4, 5, 6, 7],
      C3: [8, 9, 10, 11],
    });
    expect(transferring.size).toBe(0);
    expect(assignment.C2).toHaveLength(6);
  });
});
