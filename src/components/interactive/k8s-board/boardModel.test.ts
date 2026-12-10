import { describe, expect, test } from "vitest";
import {
  allocatedOn,
  buildScenario,
  formatMemory,
  percentOf,
  podSuffix,
  toSnapshot,
  type Frame,
  type PlacedPod,
} from "./boardModel";

const NODES = [
  { name: "n1", allocatable: { cpu: 1000, memory: 1024 } },
  { name: "n2", allocatable: { cpu: 1000, memory: 1024 } },
];

function pod(id: string, nodeName: string | null, extra = {}): PlacedPod {
  return {
    id,
    name: id,
    tone: "primary",
    status: "Ready",
    requests: { cpu: 100, memory: 128 },
    nodeName,
    ...extra,
  };
}

function frame(pods: PlacedPod[]): Frame {
  return { label: "t", summary: "", nodes: NODES, pods };
}

describe("toSnapshot", () => {
  test("groups pods under their nodes and keeps unscheduled ones in the queue", () => {
    const snapshot = toSnapshot(
      frame([pod("a", "n1"), pod("b", null), pod("c", "n1")])
    );
    expect(snapshot.nodes[0].pods.map(p => p.id)).toEqual(["a", "c"]);
    expect(snapshot.nodes[1].pods).toEqual([]);
    expect(snapshot.queue.map(p => p.id)).toEqual(["b"]);
    expect("nodeName" in snapshot.queue[0]).toBe(false);
  });

  test("counts reserved requests and every drawn pod as allocated", () => {
    const snapshot = toSnapshot({
      ...frame([pod("a", "n1"), pod("b", "n1", { status: "Terminating" })]),
      nodes: [{ ...NODES[0], reserved: { cpu: 300, memory: 0 } }],
    });
    expect(allocatedOn(snapshot.nodes[0])).toEqual({ cpu: 500, memory: 256 });
  });
});

describe("buildScenario", () => {
  test("marks new pods and pods whose node, status or note changed", () => {
    const { snapshots } = buildScenario([
      frame([pod("a", "n1"), pod("b", "n1"), pod("c", "n2")]),
      frame([
        pod("a", "n1"),
        pod("b", "n2"),
        pod("c", "n2", { status: "Terminating" }),
        pod("d", null),
      ]),
    ]);
    const changed = [
      ...snapshots[1].nodes.flatMap(node => node.pods),
      ...snapshots[1].queue,
    ]
      .filter(p => p.changed)
      .map(p => p.id)
      .sort();
    expect(changed).toEqual(["b", "c", "d"]);
    expect(snapshots[0].nodes[0].pods.some(p => p.changed)).toBe(false);
  });
});

describe("helpers", () => {
  test("formats memory in Gi only when it divides evenly", () => {
    expect(formatMemory(4096)).toBe("4Gi");
    expect(formatMemory(1536)).toBe("1536Mi");
    expect(formatMemory(256)).toBe("256Mi");
  });

  test("percentOf handles an empty whole", () => {
    expect(percentOf(1, 0)).toBe(0);
    expect(percentOf(1, 3)).toBe(33);
  });

  test("podSuffix is stable and five characters long", () => {
    expect(podSuffix(3)).toBe(podSuffix(3));
    expect(podSuffix(3)).toHaveLength(5);
    const suffixes = new Set(
      Array.from({ length: 200 }, (_, i) => podSuffix(i))
    );
    expect(suffixes.size).toBe(200);
  });
});
