import { describe, expect, test } from "vitest";
import { findCwndPreset } from "./cwndPresets";
import { simulate } from "./cwndModel";
import {
  CUBIC_ALPHA,
  CUBIC_BETA,
  cubicK,
  cubicStep,
  cubicSsthresh,
  startEpoch,
  wCubic,
} from "./cubicModel";

const RACE = findCwndPreset("cubic").settings;

describe("CUBIC constants (RFC 9438)", () => {
  test("beta is 0.7 and alpha makes the Reno-friendly estimate fair", () => {
    expect(CUBIC_BETA).toBe(0.7);
    expect(CUBIC_ALPHA).toBeCloseTo((3 * 0.3) / 1.7, 10);
  });

  test("ssthresh keeps 70% of cwnd, at least 2", () => {
    expect(cubicSsthresh(80)).toBeCloseTo(56, 10);
    expect(cubicSsthresh(2)).toBe(2);
  });

  test("K is the time W_cubic needs to climb back to W_max", () => {
    const k = cubicK(80, 56);
    expect(k).toBeCloseTo(Math.cbrt(60), 10);
    const epoch = startEpoch(0, 56, 80, false);
    expect(wCubic(epoch, 0)).toBeCloseTo(56, 10);
    expect(wCubic(epoch, k)).toBeCloseTo(80, 10);
  });

  test("after a timeout the first epoch uses K = 0 and W_max = cwnd", () => {
    expect(startEpoch(5, 30, 80, true)).toEqual({
      startRound: 5,
      cwndEpoch: 30,
      wMax: 30,
      k: 0,
    });
  });
});

describe("cubicStep", () => {
  const epoch = startEpoch(0, 56, 80, false);

  test("follows W_cubic(t + RTT) in the concave region", () => {
    const step = cubicStep(epoch, 0, 56, 56, 80, 0.2);
    expect(step.region).toBe("concave");
    expect(step.cwnd).toBeCloseTo(wCubic(epoch, 0.2), 10);
  });

  test("never grows more than 1.5x per RTT", () => {
    const far = startEpoch(0, 10, 200, false);
    expect(cubicStep(far, 0, 10, 10, 200, 0.2).cwnd).toBe(15);
  });

  test("uses W_est when Reno would be ahead", () => {
    const step = cubicStep(epoch, 0, 56, 70, 80, 0.2);
    expect(step.region).toBe("reno-friendly");
    expect(step.cwnd).toBeCloseTo(70 + CUBIC_ALPHA, 10);
  });
});

describe("CUBIC run against Reno", () => {
  const cubic = simulate(RACE).points;
  const reno = simulate({ ...RACE, algorithm: "reno" }).points;

  test("three dup ACKs at 80 keep 56 instead of Reno's 40", () => {
    expect(cubic[3]).toMatchObject({ cwnd: 80, loss: "dupack" });
    expect(cubic[4].cwnd).toBeCloseTo(56, 10);
    expect(cubic[4].phase).toBe("fast-recovery");
    expect(reno[4].cwnd).toBe(40);
  });

  test("climbs back to W_max in about K seconds, then flattens", () => {
    // K = cbrt(60) = 3.9 s = 19.6 rounds of 200 ms.
    expect(cubic[14].cwnd).toBeGreaterThan(75);
    expect(cubic[24].cwnd).toBeCloseTo(80, 0);
    expect(cubic[24].cwnd - cubic[23].cwnd).toBeLessThan(0.2);
    expect(reno[24].cwnd).toBe(60);
  });

  test("probes past W_max in the convex region", () => {
    expect(cubic[34].cwnd).toBeGreaterThan(82);
    expect(cubic[34].cwnd - cubic[33].cwnd).toBeGreaterThan(
      cubic[28].cwnd - cubic[27].cwnd
    );
    expect(cubic[34].note).toContain("볼록");
  });

  test("a timeout drops to 1 and keeps 70% as ssthresh", () => {
    const run = simulate({
      ...RACE,
      losses: [{ round: 3, kind: "timeout" }],
    }).points;
    expect(run[4]).toMatchObject({ cwnd: 1, phase: "slow-start" });
    expect(run[4].ssthresh).toBeCloseTo(56, 10);
  });
});
