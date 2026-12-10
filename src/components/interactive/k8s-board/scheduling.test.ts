import { describe, expect, test } from "vitest";
import {
  CONTROL_PLANE_TAINT_KEY,
  failedSchedulingMessage,
  filterNode,
  pickNode,
  schedulePod,
  scoreNode,
  UNSCHEDULABLE_TAINT_KEY,
  type ClusterNode,
  type SchedulingNode,
  type SchedulingPod,
} from "./scheduling";
import type { PlacedPod } from "./boardModel";

const CPU_4 = { cpu: 4000, memory: 8192 };

function node(
  name: string,
  cpuRequested: number,
  extra: Partial<SchedulingNode> = {}
): SchedulingNode {
  return {
    name,
    allocatable: CPU_4,
    requested: { cpu: cpuRequested, memory: 2048 },
    ...extra,
  };
}

const pod: SchedulingPod = { requests: { cpu: 1500, memory: 1024 } };

describe("filterNode", () => {
  test("passes when requests fit", () => {
    expect(filterNode(node("a", 1000), pod)).toEqual({ passed: true });
  });

  test("fails on requests, not on actual use", () => {
    expect(filterNode(node("c", 3000), pod)).toEqual({
      passed: false,
      plugin: "NodeResourcesFit",
      reasons: ["Insufficient cpu"],
    });
  });

  test("a pod that fits exactly passes", () => {
    expect(filterNode(node("x", 2500), pod).passed).toBe(true);
  });

  test("reports every insufficient resource", () => {
    const full = node("full", 4000, { requested: { cpu: 4000, memory: 8000 } });
    const outcome = filterNode(full, pod);
    expect(outcome.passed).toBe(false);
    if (!outcome.passed) {
      expect(outcome.reasons).toEqual([
        "Insufficient cpu",
        "Insufficient memory",
      ]);
    }
  });

  test("a pod without requests always fits (BestEffort)", () => {
    const bestEffort = { requests: { cpu: 0, memory: 0 } };
    expect(filterNode(node("full", 4000), bestEffort).passed).toBe(true);
  });

  test("untolerated NoSchedule taint wins over resources", () => {
    const tainted = node("d", 3900, {
      taints: [{ key: CONTROL_PLANE_TAINT_KEY, effect: "NoSchedule" }],
    });
    expect(filterNode(tainted, pod)).toEqual({
      passed: false,
      plugin: "TaintToleration",
      reasons: [
        "node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }",
      ],
    });
    const tolerant = { ...pod, tolerations: [CONTROL_PLANE_TAINT_KEY] };
    const emptyTainted = node("d", 0, { taints: tainted.taints });
    expect(filterNode(emptyTainted, tolerant).passed).toBe(true);
  });

  test("PreferNoSchedule does not filter", () => {
    const soft = node("s", 0, {
      taints: [{ key: "spot", effect: "PreferNoSchedule" }],
    });
    expect(filterNode(soft, pod).passed).toBe(true);
  });

  test("a cordoned node is filtered first", () => {
    const cordoned = node("c", 0, { unschedulable: true });
    expect(filterNode(cordoned, pod)).toMatchObject({
      plugin: "NodeUnschedulable",
      reasons: ["node(s) were unschedulable"],
    });
    const daemon = { ...pod, tolerations: [UNSCHEDULABLE_TAINT_KEY] };
    expect(filterNode(cordoned, daemon).passed).toBe(true);
  });

  test("nodeSelector must match labels", () => {
    const picky = { ...pod, nodeSelector: { disktype: "ssd" } };
    expect(filterNode(node("a", 0), picky)).toMatchObject({
      plugin: "NodeAffinity",
    });
    const labeled = node("a", 0, { labels: { disktype: "ssd" } });
    expect(filterNode(labeled, picky).passed).toBe(true);
  });
});

describe("scoreNode", () => {
  test("LeastAllocated truncates the post's 37.5 and 12.5", () => {
    expect(scoreNode(node("a", 1000), pod, "LeastAllocated").cpu.score).toBe(
      37
    );
    expect(scoreNode(node("b", 2000), pod, "LeastAllocated").cpu.score).toBe(
      12
    );
  });

  test("averages cpu and memory with integer division", () => {
    // memory: (8192 - 3072) * 100 / 8192 = 62.5 -> 62
    const score = scoreNode(node("a", 1000), pod, "LeastAllocated");
    expect(score.memory.score).toBe(62);
    expect(score.total).toBe(49);
  });

  test("MostAllocated prefers the fuller node", () => {
    const score = scoreNode(node("b", 2000), pod, "MostAllocated");
    expect(score.cpu.score).toBe(87);
  });

  test("scores a pod without requests with the non-zero defaults", () => {
    const empty = { requests: { cpu: 0, memory: 0 } };
    const score = scoreNode(node("a", 0), empty, "LeastAllocated");
    expect(score.cpu.requested).toBe(100);
    expect(score.memory.requested).toBe(2048 + 200);
  });
});

describe("schedulePod", () => {
  test("picks the least allocated node of the post's example", () => {
    const nodes = [
      node("a", 1000),
      node("b", 2000),
      node("c", 3000),
      node("d", 0, {
        taints: [{ key: CONTROL_PLANE_TAINT_KEY, effect: "NoSchedule" }],
      }),
    ];
    const decision = schedulePod(nodes, pod);
    expect(decision.chosen).toBe("a");
    expect(decision.tied).toEqual(["a"]);
    expect(decision.failureMessage).toBeNull();
  });

  test("reports ties and picks the first node", () => {
    const decision = schedulePod([node("n1", 0), node("n2", 0)], pod);
    expect(decision.tied).toEqual(["n1", "n2"]);
    expect(decision.chosen).toBe("n1");
  });

  test("builds the FailedScheduling message of the post", () => {
    const nodes = [
      node("lab-control-plane", 0, {
        taints: [{ key: CONTROL_PLANE_TAINT_KEY, effect: "NoSchedule" }],
      }),
      node("lab-worker", 2400),
      node("lab-worker2", 2400),
    ];
    const decision = schedulePod(nodes, {
      requests: { cpu: 2400, memory: 0 },
    });
    expect(decision.chosen).toBeNull();
    expect(decision.failureMessage).toBe(
      "0/3 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 Insufficient cpu."
    );
  });

  test("sorts the reason histogram as strings", () => {
    const message = failedSchedulingMessage([
      {
        node: "x",
        filter: { passed: false, plugin: "p", reasons: ["b reason"] },
        score: null,
      },
      {
        node: "y",
        filter: { passed: false, plugin: "p", reasons: ["a reason"] },
        score: null,
      },
    ]);
    expect(message).toBe("0/2 nodes are available: 1 a reason, 1 b reason.");
  });
});

describe("pickNode", () => {
  test("counts requests of pods already placed on board nodes", () => {
    const nodes: ClusterNode[] = [
      { name: "n1", allocatable: CPU_4 },
      { name: "n2", allocatable: CPU_4 },
    ];
    const placed: PlacedPod[] = [
      {
        id: "p",
        name: "p",
        tone: "neutral",
        status: "Ready",
        requests: { cpu: 1000, memory: 512 },
        nodeName: "n1",
      },
    ];
    expect(pickNode(nodes, placed, pod).chosen).toBe("n2");
  });
});
