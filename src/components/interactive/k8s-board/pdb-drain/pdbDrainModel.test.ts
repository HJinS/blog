import { describe, expect, test } from "vitest";
import {
  computeBudget,
  disruptionsAllowed,
  simulateDrain,
  type PdbDrainInput,
} from "./pdbDrainModel";

const ARTICLE: PdbDrainInput = {
  replicas: 3,
  budgetField: "minAvailable",
  budgetValue: "2",
  unhealthyPods: 0,
  policy: "IfHealthyBudget",
  replacementsPending: false,
};

function run(input: Partial<PdbDrainInput>) {
  const result = simulateDrain({ ...ARTICLE, ...input });
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result;
}

function passedAt(input: Partial<PdbDrainInput>) {
  return run(input)
    .attempts.filter(attempt => attempt.code !== 429)
    .map(attempt => [attempt.time, attempt.pod]);
}

describe("computeBudget", () => {
  test.each([
    // field, value, replicas, desiredHealthy
    ["minAvailable", { kind: "int", value: 2 }, 3, 2],
    ["minAvailable", { kind: "percent", value: 50 }, 7, 4],
    ["minAvailable", { kind: "percent", value: 50 }, 3, 2],
    ["maxUnavailable", { kind: "int", value: 1 }, 3, 2],
    ["maxUnavailable", { kind: "percent", value: 50 }, 3, 1],
    ["maxUnavailable", { kind: "int", value: 0 }, 3, 3],
    ["maxUnavailable", { kind: "int", value: 5 }, 3, 0],
  ] as const)(
    "%s %j of %i -> desiredHealthy %i",
    (field, value, replicas, desired) => {
      expect(
        computeBudget(field, value, replicas, replicas).desiredHealthy
      ).toBe(desired);
    }
  );

  test("an int minAvailable counts the matching pods as expectedPods", () => {
    expect(
      computeBudget("minAvailable", { kind: "int", value: 2 }, 3, 4)
    ).toEqual({ expectedPods: 4, desiredHealthy: 2 });
  });
});

describe("disruptionsAllowed", () => {
  test.each([
    [3, 2, 1],
    [2, 2, 0],
    [1, 2, 0],
    [4, 2, 2],
  ])("healthy %i, desired %i -> %i", (healthy, desired, allowed) => {
    expect(
      disruptionsAllowed({ expectedPods: 3, desiredHealthy: desired }, healthy)
    ).toBe(allowed);
  });

  test("no expected pods means no disruption", () => {
    expect(disruptionsAllowed({ expectedPods: 0, desiredHealthy: 0 }, 2)).toBe(
      0
    );
  });
});

describe("simulateDrain", () => {
  test("the post's lab: one eviction per replacement Ready", () => {
    const result = run({});
    expect(result.initialStatus.disruptionsAllowed).toBe(1);
    expect(result.outcome).toBe("drained");
    expect(passedAt({})).toEqual([
      [0, "web-a"],
      [10, "web-b"],
      [20, "web-c"],
    ]);
    const firstRound = result.attempts.filter(attempt => attempt.time === 0);
    expect(firstRound.map(attempt => attempt.code)).toEqual([201, 429, 429]);
  });

  test("retries every 5 seconds while the budget is 0", () => {
    const retries = run({})
      .attempts.filter(attempt => attempt.pod === "web-b")
      .map(attempt => [attempt.time, attempt.code]);
    expect(retries).toEqual([
      [0, 429],
      [5, 429],
      [10, 201],
    ]);
  });

  test("a percent maxUnavailable rounds up and allows two at once", () => {
    const input = {
      budgetField: "maxUnavailable" as const,
      budgetValue: "50%",
    };
    expect(run(input).initialStatus.disruptionsAllowed).toBe(2);
    expect(passedAt(input)).toEqual([
      [0, "web-a"],
      [0, "web-b"],
      [10, "web-c"],
    ]);
  });

  test.each([
    [{ replicas: 1, budgetValue: "1" }],
    [{ budgetField: "maxUnavailable" as const, budgetValue: "0" }],
    [{ budgetValue: "100%" }],
  ])("never drains with %j", input => {
    const result = run(input);
    expect(result.initialStatus.disruptionsAllowed).toBe(0);
    expect(result.outcome).toBe("stuck");
    expect(result.attempts.every(attempt => attempt.code === 429)).toBe(true);
    const { snapshots } = result.scenario;
    expect(snapshots[snapshots.length - 1].label).toBe("멈춤");
  });

  test("stops after one eviction when replacements stay Pending", () => {
    const result = run({ replacementsPending: true });
    expect(result.outcome).toBe("stuck");
    expect(passedAt({ replacementsPending: true })).toEqual([[0, "web-a"]]);
    const events = result.scenario.snapshots.flatMap(s => s.events);
    expect(
      events.some(event =>
        event.text.includes(
          "0/3 nodes are available: 1 node(s) were unschedulable, 2 Insufficient cpu."
        )
      )
    ).toBe(true);
  });

  test("IfHealthyBudget blocks broken pods when healthy < desired", () => {
    const result = run({ unhealthyPods: 2 });
    expect(result.initialStatus.currentHealthy).toBe(1);
    expect(result.outcome).toBe("stuck");
    expect(result.attempts.every(attempt => attempt.code === 429)).toBe(true);
  });

  test("AlwaysAllow deletes broken pods without using the budget", () => {
    const result = run({ unhealthyPods: 2, policy: "AlwaysAllow" });
    expect(result.outcome).toBe("drained");
    const first = result.attempts.filter(attempt => attempt.time === 0);
    expect(first.map(attempt => [attempt.pod, attempt.code])).toEqual([
      ["web-a", 200],
      ["web-b", 200],
      ["web-c", 429],
    ]);
  });

  test("IfHealthyBudget lets a broken pod go when healthy >= desired", () => {
    const result = run({ unhealthyPods: 1 });
    const first = result.attempts.filter(attempt => attempt.time === 0);
    expect(first.map(attempt => [attempt.pod, attempt.code])).toEqual([
      ["web-a", 200],
      ["web-b", 429],
      ["web-c", 429],
    ]);
  });

  test("shows disruptedPods only until the deletion is observed", () => {
    const { snapshots } = run({}).scenario;
    const disrupted = snapshots.map(
      snapshot =>
        snapshot.facts.find(fact => fact.label === "disruptedPods")?.value
    );
    expect(disrupted.slice(0, 4)).toEqual(["-", "-", "web-a", "-"]);
  });

  test.each([
    [{ replicas: 0 }, "replicas"],
    [{ replicas: 7 }, "replicas"],
    [{ budgetValue: "two" }, "minAvailable"],
    [{ budgetValue: "120%" }, "100%"],
    [{ unhealthyPods: 4 }, "Ready"],
  ])("rejects %j", (input, message) => {
    const result = simulateDrain({ ...ARTICLE, ...input });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).toContain(message);
  });
});
