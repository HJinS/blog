import { describe, expect, test } from "vitest";
import { buildRebalance, type RebalanceInput } from "./rebalance";

const sec6: RebalanceInput = {
  partitions: 12,
  members: ["C1", "C2", "C3"],
  strategy: "range",
  change: { kind: "add", member: "C4" },
  initial: "range",
};

describe("buildRebalance", () => {
  test("Range moves 6 partitions when C4 joins; EAGER stops all 12", () => {
    const run = buildRebalance(sec6);
    expect(run.protocol).toBe("EAGER");
    expect(run.moved).toEqual([3, 6, 7, 9, 10, 11]);
    expect(run.maxStopped).toBe(12);
    expect(run.steps.map(step => step.label)).toEqual([
      "변경 전",
      "C4 합류",
      "리밸런싱: 전부 반납",
      "새 할당",
    ]);
  });

  test("Sticky moves 3 but still stops all 12 (EAGER)", () => {
    const run = buildRebalance({ ...sec6, strategy: "sticky" });
    expect(run.moved).toEqual([3, 7, 11]);
    expect(run.maxStopped).toBe(12);
  });

  test("CooperativeSticky moves the same 3 and stops only them", () => {
    const run = buildRebalance({ ...sec6, strategy: "cooperative-sticky" });
    expect(run.protocol).toBe("COOPERATIVE");
    expect(run.moved).toEqual([3, 7, 11]);
    expect(run.maxStopped).toBe(3);
    expect(run.stoppedEver).toEqual([3, 7, 11]);
    expect(run.steps).toHaveLength(4);
    const firstRound = run.steps[2];
    expect(
      firstRound.partitions
        .filter(item => item.state === "stopped")
        .map(item => item.partition)
    ).toEqual([3, 7, 11]);
  });

  test("a crash stops the dead member's partitions from the start", () => {
    const run = buildRebalance({
      ...sec6,
      strategy: "cooperative-sticky",
      change: { kind: "remove", member: "C1" },
    });
    const crash = run.steps[1];
    expect(
      crash.partitions.filter(item => item.state === "stopped").length
    ).toBe(4);
    expect(crash.members.find(item => item.id === "C1")?.status).toBe("dead");
    expect(run.movedBetweenLive).toEqual([]);
    expect(run.steps).toHaveLength(3);
  });

  test("Range after C1 crashes moves 6 and 7 between live members", () => {
    const run = buildRebalance({
      ...sec6,
      change: { kind: "remove", member: "C1" },
    });
    expect(run.after).toEqual({
      C2: [0, 1, 2, 3, 4, 5],
      C3: [6, 7, 8, 9, 10, 11],
    });
    expect(run.movedBetweenLive).toEqual([6, 7]);
  });

  test("joining member is drawn only after the change", () => {
    const run = buildRebalance(sec6);
    expect(run.steps[0].members.map(item => item.id)).toEqual([
      "C1",
      "C2",
      "C3",
    ]);
    expect(run.steps[1].members.find(item => item.id === "C4")?.status).toBe(
      "joining"
    );
  });
});
