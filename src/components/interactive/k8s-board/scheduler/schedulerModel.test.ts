import { describe, expect, test } from "vitest";
import {
  DEFAULT_CPU_REQUEST,
  presetHasTaint,
  simulateScheduling,
  type SchedulerInput,
} from "./schedulerModel";

const ARTICLE: SchedulerInput = {
  preset: "article",
  strategy: "LeastAllocated",
  cpuRequest: DEFAULT_CPU_REQUEST,
  tolerateControlPlane: false,
};

function run(input: Partial<SchedulerInput>) {
  return simulateScheduling({ ...ARTICLE, ...input });
}

function lastSnapshot(input: Partial<SchedulerInput>) {
  const { snapshots } = run(input).scenario;
  return snapshots[snapshots.length - 1];
}

describe("article preset (section 4)", () => {
  test("filters node-c on requests and node-d on the taint", () => {
    const [decision] = run({}).decisions;
    const reasons = Object.fromEntries(
      decision.evaluations.map(e => [
        e.node,
        e.filter.passed ? "pass" : e.filter.reasons.join(", "),
      ])
    );
    expect(reasons).toEqual({
      "node-a": "pass",
      "node-b": "pass",
      "node-c": "Insufficient cpu",
      "node-d":
        "node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }",
    });
  });

  test("picks the busiest node-a because only requests count", () => {
    const [decision] = run({}).decisions;
    expect(decision.chosen).toBe("node-a");
    const cpuScores = decision.evaluations
      .filter(e => e.score)
      .map(e => [e.node, e.score?.cpu.score]);
    expect(cpuScores).toEqual([
      ["node-a", 37],
      ["node-b", 12],
    ]);
  });

  test("steps through Filter, Score, Bind and kubelet", () => {
    const labels = run({}).scenario.snapshots.map(s => s.label);
    expect(labels).toEqual([
      "시작",
      "web Filter",
      "web Score",
      "web Bind",
      "kubelet",
    ]);
    const bound = lastSnapshot({}).nodes.find(node => node.name === "node-a");
    expect(bound?.pods.map(pod => [pod.name, pod.status])).toEqual([
      ["web", "Ready"],
    ]);
  });

  test("tolerating the taint lets the empty node-d win", () => {
    const [decision] = run({ tolerateControlPlane: true }).decisions;
    expect(decision.chosen).toBe("node-d");
  });

  test("MostAllocated picks node-b instead", () => {
    const [decision] = run({ strategy: "MostAllocated" }).decisions;
    expect(decision.chosen).toBe("node-b");
  });

  test("a pod larger than every node stays Pending", () => {
    const result = run({ cpuRequest: 4500 });
    expect(result.decisions[0].chosen).toBeNull();
    expect(result.decisions[0].failureMessage).toBe(
      "0/4 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 3 Insufficient cpu."
    );
    expect(lastSnapshot({ cpuRequest: 4500 }).queue[0].note).toBe(
      "Unschedulable"
    );
  });
});

describe("lab preset (section 3)", () => {
  test("the third 60% pod reproduces the post's message", () => {
    const { decisions } = run({ preset: "lab" });
    expect(decisions.map(d => d.chosen)).toEqual([
      "lab-worker",
      "lab-worker2",
      null,
    ]);
    expect(decisions[2].failureMessage).toBe(
      "0/3 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 Insufficient cpu."
    );
  });
});

describe("greedy preset (section 8)", () => {
  test("LeastAllocated spreads 2 and 2, so 3 does not fit", () => {
    const { decisions } = run({ preset: "greedy" });
    expect(decisions.map(d => d.chosen)).toEqual(["node-1", "node-2", null]);
    expect(decisions[0].tied).toEqual(["node-1", "node-2"]);
    expect(decisions[2].failureMessage).toBe(
      "0/2 nodes are available: 2 Insufficient cpu."
    );
  });

  test("MostAllocated packs 2 and 2 together, so all three fit", () => {
    const { decisions } = run({ preset: "greedy", strategy: "MostAllocated" });
    expect(decisions.map(d => d.chosen)).toEqual([
      "node-1",
      "node-1",
      "node-2",
    ]);
  });
});

describe("presetHasTaint", () => {
  test("only the greedy preset has no tainted node", () => {
    expect(presetHasTaint("article")).toBe(true);
    expect(presetHasTaint("lab")).toBe(true);
    expect(presetHasTaint("greedy")).toBe(false);
  });
});
