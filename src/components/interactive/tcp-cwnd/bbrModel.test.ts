import { describe, expect, test } from "vitest";
import { PROBE_RTT_INFLIGHT, STARTUP_GAIN } from "./bbrModel";
import { findCwndPreset } from "./cwndPresets";
import { simulate } from "./cwndModel";

const BBR = findCwndPreset("bbr").settings;

describe("BBR concept model", () => {
  const run = simulate(BBR);
  const points = run.points;

  test("draws the BDP line and has no ssthresh", () => {
    expect(run.bdp).toBe(40);
    expect(points.every(point => point.ssthresh === null)).toBe(true);
  });

  test("startup doubles until the pipe is full, capped at 2/ln2 x BDP", () => {
    expect(points.slice(0, 4).map(point => point.cwnd)).toEqual([
      10, 20, 40, 80,
    ]);
    expect(points[4].cwnd).toBeCloseTo(STARTUP_GAIN * 40, 10);
    expect(points[5].phase).toBe("startup");
    expect(points[5].note).toContain("3/3");
  });

  test("drains the queue, then cycles 1.25, 0.75, 1 x BDP", () => {
    expect(points[6].phase).toBe("drain");
    expect(points[9]).toMatchObject({ phase: "probe-bw", cwnd: 50 });
    expect(points[10].cwnd).toBe(30);
    expect(points.slice(11, 17).every(point => point.cwnd === 40)).toBe(true);
    expect(points[17].cwnd).toBe(50);
  });

  test("enters ProbeRTT once 10 s pass without a new min RTT", () => {
    // 10 s / 200 ms = 50 rounds.
    expect(points[50]).toMatchObject({
      phase: "probe-rtt",
      cwnd: PROBE_RTT_INFLIGHT,
    });
    expect(points[51].phase).toBe("probe-bw");
  });

  test("ignores marked losses but still explains them", () => {
    const lossless = simulate({ ...BBR, losses: [] }).points;
    expect(points.map(point => point.cwnd)).toEqual(
      lossless.map(point => point.cwnd)
    );
    expect(points[3].loss).toBe("dupack");
    expect(points[3].event).toContain("손실을 혼잡 신호로 쓰지 않아");
  });
});
