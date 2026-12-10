import { describe, expect, test } from "vitest";
import {
  computeNodeTimes,
  findNodePreset,
  passAtOrAfter,
  simulateNodeHeartbeat,
  type NodePresetId,
  type NodeSettings,
} from "./nodeHeartbeatModel";

function times(id: NodePresetId, overrides: Partial<NodeSettings> = {}) {
  return computeNodeTimes({ ...findNodePreset(id).settings, ...overrides });
}

describe("defaults (글의 타임라인)", () => {
  const result = times("article");

  test("Unknown, taint and Pod Ready=False at 50s", () => {
    expect(result.unknownAt).toBe(50);
    expect(result.oldPodReady).toEqual([{ start: 0, end: 50 }]);
  });

  test("Pod deleted at 50 + 300 = 350s and replaced at once", () => {
    expect(result.evictAt).toBe(350);
    expect(result.replacementCreatedAt).toBe(350);
    expect(result.replacementReadyAt).toBe(361);
  });

  test("traffic reaches the dead Pod until kube-proxy drops it at 52s", () => {
    expect(result.oldRouted).toEqual([{ start: 0, end: 52 }]);
    expect(result.deadTraffic).toEqual([{ start: 0, end: 52 }]);
    expect(result.duplicate).toEqual([]);
  });

  test("the old Pod stays Terminating without a kubelet", () => {
    expect(result.oldPodGoneAt).toBeNull();
  });
});

describe("node-monitor-period rounds the decision to a pass", () => {
  test.each([
    [50, 5, 50],
    [45, 10, 50],
    [50, 15, 60],
    [40, 5, 40],
  ])("grace %is with period %is -> Unknown at %is", (grace, period, at) => {
    expect(passAtOrAfter(grace, period)).toBe(at);
    expect(
      times("article", {
        gracePeriodSeconds: grace,
        monitorPeriodSeconds: period,
      }).unknownAt
    ).toBe(at);
  });
});

describe("tolerationSeconds", () => {
  test("0 evicts in the same pass as the taint", () => {
    expect(times("article", { tolerationSeconds: 0 }).evictAt).toBe(50);
  });

  test("600 doubles the wait to 650s", () => {
    expect(times("article", { tolerationSeconds: 600 }).evictAt).toBe(650);
  });

  test("taint removed exactly at 350s cancels the eviction", () => {
    const back = times("flap", { recoverAtSeconds: 346 });
    expect(back.taintRemovedAt).toBe(350);
    expect(back.evictAt).toBeNull();
  });

  test("a kubelet back one pass later is too late", () => {
    const late = times("flap", { recoverAtSeconds: 351 });
    expect(late.taintRemovedAt).toBe(355);
    expect(late.evictAt).toBe(350);
    expect(late.oldPodGoneAt).toBe(352);
  });
});

describe("kubelet only stops (7절 실습)", () => {
  const result = times("kubelet-stop");

  test("containers keep serving, so no dead traffic", () => {
    expect(result.deadTraffic).toEqual([]);
  });

  test("old and new Pod run together until the kubelet returns", () => {
    expect(result.duplicate).toEqual([{ start: 351, end: 421 }]);
    expect(result.oldPodGoneAt).toBe(421);
  });
});

describe("comes back before eviction", () => {
  const result = times("flap");

  test("taint is removed and the Pod is never deleted", () => {
    expect(result.unknownAt).toBe(50);
    expect(result.taintRemovedAt).toBe(120);
    expect(result.evictAt).toBeNull();
    expect(result.replacementCreatedAt).toBeNull();
  });

  test("endpoint leaves at 52s and returns at 122s", () => {
    expect(result.oldRouted).toEqual([
      { start: 0, end: 52 },
      { start: 122, end: Infinity },
    ]);
  });

  test("a return before the grace period hides the failure", () => {
    const quick = times("flap", { recoverAtSeconds: 50 });
    expect(quick.unknownAt).toBeNull();
    expect(quick.oldRouted).toEqual([{ start: 0, end: Infinity }]);
  });

  test("a rebooted node is not ready while its containers restart", () => {
    const reboot = times("article", { recoverAtSeconds: 30 });
    expect(reboot.unknownAt).toBeNull();
    expect(reboot.oldPodReady).toEqual([
      { start: 0, end: 30 },
      { start: 40, end: Infinity },
    ]);
    expect(reboot.deadTraffic).toEqual([{ start: 0, end: 32 }]);
  });
});

describe("StatefulSet", () => {
  test("no replacement while the old Pod is Terminating", () => {
    const stuck = times("statefulset");
    expect(stuck.evictAt).toBe(350);
    expect(stuck.replacementCreatedAt).toBeNull();
  });

  test("replacement only after the old Pod object is gone", () => {
    const back = times("statefulset", { recoverAtSeconds: 420 });
    expect(back.oldPodGoneAt).toBe(420);
    expect(back.replacementCreatedAt).toBe(420);
    expect(back.duplicate).toEqual([]);
  });
});

describe("timeline", () => {
  test("lanes and danger zones fit in the axis", () => {
    const { scenario } = simulateNodeHeartbeat(
      findNodePreset("article").settings
    );
    expect(scenario.duration).toBe(391);
    expect(scenario.dangers).toEqual([
      {
        start: 0,
        end: 52,
        label: "kube-proxy가 응답 없는 Pod로 트래픽을 보냄",
      },
    ]);
    expect(scenario.stops).toContain(350);
    for (const lane of scenario.lanes) {
      expect(lane.segments.at(-1)?.end).toBe(scenario.duration);
    }
  });
});
