import { describe, expect, test } from "vitest";
import {
  resolveFenceposts,
  simulateRollingUpdate,
  type RollingUpdateInput,
} from "./rollingUpdateModel";

const ARTICLE: RollingUpdateInput = {
  replicas: 4,
  maxSurge: "1",
  maxUnavailable: "1",
  newPodsBecomeReady: true,
};

function run(input: Partial<RollingUpdateInput>) {
  const result = simulateRollingUpdate({ ...ARTICLE, ...input });
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result;
}

describe("resolveFenceposts", () => {
  test.each([
    // replicas, surge, unavailable, max pods, min available (post's table)
    [4, 1, 1, 5, 3],
    [3, 1, 0, 4, 3],
    [1, 1, 0, 2, 1],
  ])(
    "25%%/25%% with %i replicas -> surge %i, unavailable %i",
    (replicas, surge, unavailable, maxTotal, minAvailable) => {
      const result = run({ replicas, maxSurge: "25%", maxUnavailable: "25%" });
      expect(result.fenceposts).toEqual({ surge, unavailable, bumped: false });
      expect(result.maxTotal).toBe(maxTotal);
      expect(result.minAvailable).toBe(minAvailable);
    }
  );

  test("bumps maxUnavailable to 1 when both round down to 0", () => {
    expect(
      resolveFenceposts(
        { kind: "int", value: 0 },
        { kind: "percent", value: 25 },
        3
      )
    ).toEqual({ surge: 0, unavailable: 1, bumped: true });
  });

  test("caps maxUnavailable at replicas", () => {
    expect(
      resolveFenceposts({ kind: "int", value: 0 }, { kind: "int", value: 9 }, 4)
        .unavailable
    ).toBe(4);
  });
});

describe("simulateRollingUpdate", () => {
  test("reproduces the post's table for 4 replicas, 1/1", () => {
    const result = run({});
    expect(result.outcome).toBe("complete");
    const table = result.rows.map(row => [
      row.label,
      row.oldReplicas,
      row.newReplicas,
    ]);
    expect(table).toEqual([
      ["t0", 4, 0],
      ["t1", 4, 1],
      ["t2", 3, 1],
      ["t3", 3, 2],
      ["t4", 1, 2],
      ["t5", 1, 4],
      ["t6", 0, 4],
      ["완료", 0, 4],
    ]);
  });

  test("never exceeds the upper limit or drops below the lower limit", () => {
    for (const input of [
      {},
      { replicas: 10, maxSurge: "25%", maxUnavailable: "25%" },
      { replicas: 5, maxSurge: "0", maxUnavailable: "2" },
      { replicas: 6, maxSurge: "100%", maxUnavailable: "0" },
      { replicas: 7, maxSurge: "50%", maxUnavailable: "50%" },
    ]) {
      const result = run(input);
      expect(result.outcome).toBe("complete");
      for (const row of result.rows) {
        expect(row.oldReplicas + row.newReplicas).toBeLessThanOrEqual(
          result.maxTotal
        );
        expect(row.available).toBeGreaterThanOrEqual(result.minAvailable);
      }
    }
  });

  test("counts Terminating pods on nodes beyond replicas + maxSurge", () => {
    const result = run({});
    // t3: old 3 + new 2 + one old pod still terminating
    expect(result.rows[3].podsOnNodes).toBe(6);
  });

  test("with 3 replicas a new pod must be available before an old one goes", () => {
    const result = run({ replicas: 3, maxSurge: "25%", maxUnavailable: "25%" });
    const [, first, second] = result.rows;
    expect([first.oldReplicas, first.newReplicas]).toEqual([3, 1]);
    expect([second.oldReplicas, second.newReplicas]).toEqual([2, 1]);
    expect(second.available).toBe(3);
  });

  test("a single replica surges first", () => {
    const result = run({ replicas: 1, maxSurge: "25%", maxUnavailable: "25%" });
    expect(result.rows.map(row => [row.oldReplicas, row.newReplicas])).toEqual([
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 1],
    ]);
  });

  test("stops at old 3 and new 2 when new pods never become Ready", () => {
    const result = run({ newPodsBecomeReady: false });
    expect(result.outcome).toBe("stuck");
    const last = result.rows[result.rows.length - 1];
    expect(last.label).toBe("멈춤");
    expect([last.oldReplicas, last.newReplicas]).toEqual([3, 2]);
    expect(last.available).toBe(3);
    const lastSnapshot =
      result.scenario.snapshots[result.scenario.snapshots.length - 1];
    expect(
      lastSnapshot.events.some(event =>
        event.text.includes("ProgressDeadlineExceeded")
      )
    ).toBe(true);
  });

  test("one snapshot per row, all pods placed on nodes", () => {
    const result = run({ replicas: 10, maxSurge: "25%" });
    expect(result.scenario.snapshots).toHaveLength(result.rows.length);
    for (const snapshot of result.scenario.snapshots) {
      expect(snapshot.queue).toHaveLength(0);
    }
  });

  test("marks pods that changed in a step", () => {
    const result = run({});
    const t1 = result.scenario.snapshots[1];
    const changed = t1.nodes.flatMap(node =>
      node.pods.filter(pod => pod.changed)
    );
    expect(changed).toHaveLength(1);
    expect(changed[0].version).toBe("v2");
  });

  test.each([
    [{ replicas: 0 }, "replicas"],
    [{ replicas: 11 }, "replicas"],
    [{ maxSurge: "1.5" }, "maxSurge"],
    [{ maxUnavailable: "150%" }, "100%"],
    [{ maxSurge: "0", maxUnavailable: "0%" }, "둘 다 0"],
  ])("rejects %j", (input, message) => {
    const result = simulateRollingUpdate({ ...ARTICLE, ...input });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).toContain(message);
  });
});
