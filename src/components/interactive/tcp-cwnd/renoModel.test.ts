import { describe, expect, test } from "vitest";
import { findCwndPreset } from "./cwndPresets";
import { simulate } from "./cwndModel";
import { RWND_SEGMENTS, type CwndSettings, type LossEvent } from "./cwndTypes";
import { growOneRound, halvedSsthresh } from "./renoModel";

const BASE: CwndSettings = {
  algorithm: "reno",
  initialCwnd: 4,
  initialSsthresh: 32,
  rounds: 30,
  losses: [],
  rttMs: 200,
  bdp: 40,
};

function cwnds(settings: CwndSettings): number[] {
  return simulate(settings).points.map(point => point.cwnd);
}

function withLosses(losses: LossEvent[], extra: Partial<CwndSettings> = {}) {
  return { ...BASE, ...extra, losses };
}

describe("article example (section 4)", () => {
  const run = simulate(findCwndPreset("article").settings);
  const at = (round: number) => run.points[round];

  test("slow start doubles 4, 8, 16, 32 and stops at ssthresh 32", () => {
    expect(run.points.slice(0, 4).map(point => point.cwnd)).toEqual([
      4, 8, 16, 32,
    ]);
    expect(at(2).phase).toBe("slow-start");
    expect(at(3).phase).toBe("congestion-avoidance");
  });

  test("congestion avoidance adds one segment per round up to 48", () => {
    expect(at(4).cwnd).toBe(33);
    expect(at(19).cwnd).toBe(48);
    expect(at(19).loss).toBe("dupack");
  });

  test("three dup ACKs at 48 halve ssthresh and cwnd to 24 (Reno)", () => {
    expect(at(20)).toMatchObject({
      cwnd: 24,
      ssthresh: 24,
      phase: "fast-recovery",
    });
    expect(at(21)).toMatchObject({
      cwnd: 25,
      phase: "congestion-avoidance",
    });
  });

  test("a timeout at 48 sets ssthresh 24 and restarts from cwnd 1", () => {
    expect(at(44)).toMatchObject({ cwnd: 48, loss: "timeout" });
    expect(run.points.slice(45, 50).map(point => point.cwnd)).toEqual([
      1, 2, 4, 8, 16,
    ]);
    expect(at(45)).toMatchObject({ ssthresh: 24, phase: "slow-start" });
  });

  test("slow start from 16 stops at ssthresh 24, then grows linearly", () => {
    expect(at(50)).toMatchObject({
      cwnd: 24,
      phase: "congestion-avoidance",
    });
    expect(at(51).cwnd).toBe(25);
    expect(at(52).cwnd).toBe(26);
  });
});

describe("growOneRound", () => {
  test("ACKs left after reaching ssthresh count toward the next +1", () => {
    expect(growOneRound(16, 24, 0)).toEqual({ cwnd: 24, credit: 8 });
    expect(growOneRound(24, 24, 8)).toEqual({ cwnd: 25, credit: 8 });
  });

  test("never exceeds the receive window", () => {
    expect(growOneRound(100, 1000, 0).cwnd).toBe(RWND_SEGMENTS);
  });
});

describe("ssthresh update", () => {
  test("is half the flight size, rounded down, but at least 2", () => {
    expect(halvedSsthresh(48)).toBe(24);
    expect(halvedSsthresh(25)).toBe(12);
    expect(halvedSsthresh(3)).toBe(2);
  });

  test("Reno keeps at least 2 segments after three dup ACKs", () => {
    const run = simulate(withLosses([{ round: 1, kind: "dupack" }]));
    // IW 4 -> 8 at round 1, loss -> ssthresh = cwnd = 4.
    expect(run.points[2]).toMatchObject({ cwnd: 4, ssthresh: 4 });
  });
});

describe("loss reactions", () => {
  test("Tahoe restarts from 1 even on three dup ACKs", () => {
    const run = simulate(
      withLosses([{ round: 3, kind: "dupack" }], { algorithm: "tahoe" })
    );
    expect(run.points[3].cwnd).toBe(32);
    expect(run.points[4]).toMatchObject({
      cwnd: 1,
      ssthresh: 16,
      phase: "slow-start",
    });
  });

  test("Reno and Tahoe react the same to a timeout", () => {
    const losses = [{ round: 5, kind: "timeout" as const }];
    expect(cwnds(withLosses(losses, { algorithm: "tahoe" }))).toEqual(
      cwnds(withLosses(losses))
    );
  });

  test("with fewer than 4 segments three dup ACKs cannot happen", () => {
    const run = simulate(
      withLosses([{ round: 0, kind: "dupack" }], { initialCwnd: 3 })
    );
    expect(run.points[0].loss).toBe("timeout");
    expect(run.points[0].event).toContain("타임아웃으로 처리");
    expect(run.points[1]).toMatchObject({ cwnd: 1, ssthresh: 2 });
  });

  test("an initial ssthresh as high as rwnd keeps doubling up to rwnd", () => {
    const run = simulate({
      ...BASE,
      initialCwnd: 10,
      initialSsthresh: RWND_SEGMENTS,
    });
    expect(run.points.slice(0, 6).map(point => point.cwnd)).toEqual([
      10, 20, 40, 80, 128, 128,
    ]);
  });
});
