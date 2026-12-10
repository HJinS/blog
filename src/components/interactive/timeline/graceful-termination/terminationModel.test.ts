import { describe, expect, test } from "vitest";
import {
  computeTerminationTimes,
  findTerminationPreset,
  simulateTermination,
  TERMINATION_PRESETS,
  type TerminationPresetId,
  type TerminationSettings,
} from "./terminationModel";

function times(
  id: TerminationPresetId,
  overrides: Partial<TerminationSettings> = {}
) {
  return computeTerminationTimes({
    ...findTerminationPreset(id).settings,
    ...overrides,
  });
}

describe("3절 실습: preStop 8, grace 20, 앱 정리 5", () => {
  const result = times("article");

  test("SIGTERM after preStop, exit at 13s without SIGKILL", () => {
    expect(result).toMatchObject({
      sigtermAt: 8,
      exitAt: 13,
      killed: false,
      sigkillAt: 20,
    });
  });

  test("endpoints are gone before SIGTERM, so no failures", () => {
    expect(result).toMatchObject({
      endpointSliceAt: 1,
      kubeProxyAt: 2,
      lbAt: 6,
    });
    expect(result.clusterFailures).toEqual([]);
    expect(result.lbFailures).toEqual([]);
  });
});

describe("preStop 없음", () => {
  const result = times("no-prestop");

  test("SIGTERM at 0 races the endpoint path and loses", () => {
    expect(result.sigtermAt).toBe(0);
    expect(result.clusterFailures).toEqual([{ start: 0, end: 2 }]);
    expect(result.lbFailures).toEqual([{ start: 0, end: 6 }]);
  });

  test("a slower LB widens the 502 window", () => {
    const slow = times("no-prestop", { lbDelaySeconds: 30 });
    expect(slow.lbFailures).toEqual([{ start: 0, end: 31 }]);
  });

  test("preStop longer than the LB delay closes the window", () => {
    const covered = times("no-prestop", { preStopSeconds: 8 });
    expect(covered.lbFailures).toEqual([]);
  });
});

describe("5절 grace 예산", () => {
  test("good: 10 + 15 fits 30, exit at 25s", () => {
    expect(times("budget-good")).toMatchObject({
      sigtermAt: 10,
      exitAt: 25,
      killed: false,
    });
  });

  test("bad: 20 + 15 does not fit 30, SIGKILL at 30s", () => {
    expect(times("budget-bad")).toMatchObject({
      sigtermAt: 20,
      sigkillAt: 30,
      exitAt: 30,
      killed: true,
    });
  });

  test("grace 45 fixes the bad case", () => {
    expect(times("budget-bad", { gracePeriodSeconds: 45 }).killed).toBe(false);
  });

  test("drain exactly equal to the remaining grace still exits", () => {
    expect(times("budget-good", { drainSeconds: 20 })).toMatchObject({
      exitAt: 30,
      killed: false,
    });
  });
});

describe("preStop longer than the grace period", () => {
  const result = times("prestop-over-grace");

  test("preStop is cut at the grace period and SIGTERM goes out then", () => {
    expect(result.preStopCut).toBe(true);
    expect(result.sigtermAt).toBe(30);
  });

  test("the kubelet still gives 2 more seconds before SIGKILL", () => {
    expect(result.sigkillAt).toBe(32);
    expect(result.killed).toBe(true);
  });

  test("a preStop that leaves 1 second also gets the 2 second minimum", () => {
    expect(
      times("budget-good", { preStopSeconds: 29, drainSeconds: 1 })
    ).toMatchObject({ sigtermAt: 29, sigkillAt: 31, killed: false });
  });
});

describe("6절 PID 1", () => {
  test("SIGTERM is ignored and SIGKILL comes at the grace period", () => {
    expect(times("pid1")).toMatchObject({
      sigtermAt: 0,
      sigkillAt: 15,
      exitAt: 15,
      killed: true,
    });
  });
});

describe("timeline", () => {
  test("every preset builds lanes that cover the axis", () => {
    for (const preset of TERMINATION_PRESETS) {
      const { scenario } = simulateTermination(preset.settings);
      expect(scenario.lanes).toHaveLength(6);
      for (const lane of scenario.lanes) {
        expect(lane.segments[0].start).toBe(0);
        expect(lane.segments.at(-1)?.end).toBe(scenario.duration);
      }
    }
  });

  test("danger zones match the failure windows", () => {
    const { scenario } = simulateTermination(
      findTerminationPreset("no-prestop").settings
    );
    expect(scenario.dangers.map(zone => [zone.start, zone.end])).toEqual([
      [0, 2],
      [0, 6],
    ]);
    expect(scenario.duration).toBe(10);
  });
});
