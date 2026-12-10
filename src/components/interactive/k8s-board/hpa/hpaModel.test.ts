import { describe, expect, test } from "vitest";
import {
  applyRateAndBounds,
  calculateReplicas,
  isWithinTolerance,
  scaleUpLimit,
  stabilize,
  utilizationOf,
  type PodSample,
} from "./hpaAlgorithm";
import { simulateHpa, type HpaInput } from "./hpaModel";
import { findHpaPreset, type HpaPresetId } from "./hpaPresets";

const TOLERANCE = { up: 0.1, down: 0.1 };

function pods(count: number, usage: number | null, request = 100): PodSample[] {
  return Array.from({ length: count }, () => ({ request, usage }));
}

function input(id: HpaPresetId, overrides: Partial<HpaInput> = {}): HpaInput {
  const preset = findHpaPreset(id);
  return { ...preset.settings, preset, requestsMissing: false, ...overrides };
}

function run(id: HpaPresetId, overrides: Partial<HpaInput> = {}) {
  const result = simulateHpa(input(id, overrides));
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result;
}

describe("calculateReplicas", () => {
  test("4 pods at 90% with target 50% -> ceil(4 x 1.8) = 8", () => {
    const calc = calculateReplicas(4, pods(4, 90), 50, TOLERANCE);
    expect(calc.ratio).toBe(1.8);
    expect(calc.desiredReplicas).toBe(8);
  });

  test("1 pod at 200% with target 50% -> 4", () => {
    expect(
      calculateReplicas(1, pods(1, 200), 50, TOLERANCE).desiredReplicas
    ).toBe(4);
  });

  test("truncates utilization to an integer percent", () => {
    expect(utilizationOf([{ request: 300, usage: 100 }])).toBe(33);
  });

  test.each([
    [0.9, true],
    [1.1, true],
    [1.05, true],
    [0.89, false],
    [1.11, false],
  ])("ratio %d inside the default band: %s", (ratio, inside) => {
    expect(isWithinTolerance(ratio, TOLERANCE)).toBe(inside);
  });

  test("ratio 1.04 keeps 4 pods", () => {
    const calc = calculateReplicas(4, pods(4, 52), 50, TOLERANCE);
    expect(calc.reason).toBe("within-tolerance");
    expect(calc.desiredReplicas).toBe(4);
  });

  test("per-direction tolerance: 5% up makes 1.08 a scale-up", () => {
    const calc = calculateReplicas(4, pods(4, 54), 50, {
      up: 0.05,
      down: 0.1,
    });
    expect(calc.desiredReplicas).toBe(5);
  });

  test("missing pods count as 0% on a scale-up (post's step 2)", () => {
    const samples = [...pods(1, 200), ...pods(3, null)];
    const calc = calculateReplicas(4, samples, 50, TOLERANCE);
    expect(calc.ratio).toBe(4);
    expect(calc.assumedPercent).toBe(0);
    expect(calc.adjustedUtilization).toBe(50);
    expect(calc.desiredReplicas).toBe(4);
    expect(calc.reason).toBe("within-tolerance");
  });

  test("missing pods count as 100% of the request on a scale-down", () => {
    const samples = [...pods(4, 30), ...pods(4, null)];
    const calc = calculateReplicas(8, samples, 50, TOLERANCE);
    expect(calc.assumedPercent).toBe(100);
    // (4 x 30 + 4 x 100) / 800 = 65% -> ratio 1.3, direction flipped
    expect(calc.adjustedUtilization).toBe(65);
    expect(calc.reason).toBe("direction-flipped");
    expect(calc.desiredReplicas).toBe(8);
  });

  test("with a target above 100% missing pods count as the target", () => {
    const samples = [...pods(2, 50), ...pods(2, null)];
    const calc = calculateReplicas(4, samples, 150, TOLERANCE);
    expect(calc.assumedPercent).toBe(150);
    // (2 x 50 + 2 x 150) / 400 = 100% -> ratio 0.67 -> ceil(4 x 0.67) = 3
    expect(calc.adjustedUtilization).toBe(100);
    expect(calc.desiredReplicas).toBe(3);
  });

  test("multiplies by Ready pods with metrics, not by replicas", () => {
    // replicas is 5, but only 2 pods have metrics and none is missing
    const calc = calculateReplicas(5, pods(2, 100), 50, TOLERANCE);
    expect(calc.readyPodCount).toBe(2);
    expect(calc.desiredReplicas).toBe(4);
  });
});

describe("stabilize", () => {
  test("the post's table keeps 10 while 10 is in the 300 s window", () => {
    const history = [10, 8, 6, 9, 5].map((replicas, index) => ({
      time: -250 + index * 50,
      replicas,
    }));
    const result = stabilize(0, 10, 4, history, 0, 300);
    expect(result.downLimit).toBe(10);
    expect(result.replicas).toBe(10);
  });

  test("a recommendation exactly window seconds old is outside", () => {
    const history = [{ time: -300, replicas: 10 }];
    expect(stabilize(0, 10, 4, history, 0, 300).replicas).toBe(4);
  });

  test("scale-up is immediate with the default 0 s window", () => {
    const history = [{ time: -15, replicas: 2 }];
    expect(stabilize(0, 2, 8, history, 0, 300).replicas).toBe(8);
  });
});

describe("applyRateAndBounds", () => {
  test("from 1 the default policies allow 5", () => {
    expect(scaleUpLimit(1)).toBe(5);
    expect(applyRateAndBounds(1, 4, 1, 8)).toMatchObject({
      replicas: 4,
      reason: "DesiredWithinRange",
    });
    expect(applyRateAndBounds(1, 16, 1, 10)).toMatchObject({
      replicas: 5,
      reason: "ScaleUpLimit",
    });
  });

  test("from 4 +4 and +100% both give 8, so maxReplicas 8 wins", () => {
    expect(scaleUpLimit(4)).toBe(8);
    expect(applyRateAndBounds(4, 16, 1, 8)).toMatchObject({
      replicas: 8,
      reason: "TooManyReplicas",
    });
  });

  test("scale-down 100% goes straight to minReplicas", () => {
    expect(applyRateAndBounds(8, 0, 1, 8)).toMatchObject({
      replicas: 1,
      reason: "TooFewReplicas",
    });
  });
});

describe("simulateHpa", () => {
  test("the lab: 1 -> 4, hold, 8 (TooManyReplicas), then 1 after the window", () => {
    const { ticks } = run("lab");
    expect(ticks.map(tick => tick.replicasAfter)).toEqual([
      4, 4, 8, 8, 8, 8, 8, 8, 8, 1, 1, 1,
    ]);
    expect(ticks[2].reason).toBe("TooManyReplicas");
    expect(ticks[9]).toMatchObject({ time: 135, reason: "TooFewReplicas" });
  });

  test("a 0 s window scales down at the first idle sync", () => {
    const { ticks } = run("lab", { scaleDownWindowSeconds: 0 });
    expect(ticks[6]).toMatchObject({ time: 90, replicasAfter: 1 });
  });

  test("section 3: 4 -> 8, then 45% stays inside the tolerance", () => {
    const { ticks } = run("ratio");
    expect(ticks.map(tick => tick.replicasAfter)).toEqual([8, 8, 8, 8, 8]);
    expect(ticks[0].desired).toBe(8);
    expect(ticks[2].utilization).toBe(45);
    expect(ticks[2].desired).toBe(8);
  });

  test("section 4: ratio 1.04 keeps 4, ratio 1.2 goes to 5", () => {
    const { ticks } = run("tolerance");
    expect(ticks.map(tick => tick.replicasAfter)).toEqual([
      4, 4, 4, 5, 5, 5, 5,
    ]);
    expect(ticks[0].utilization).toBe(52);
  });

  test("section 6: recommendations 10, 8, 6, 9, 5, 4 keep 10 for 300 s", () => {
    const { ticks } = run("stabilize");
    expect(ticks.slice(0, 7).map(tick => tick.desired)).toEqual([
      10, 10, 8, 6, 9, 5, 4,
    ]);
    const firstDrop = ticks.find(tick => tick.replicasAfter < 10);
    // the last 10 was recommended at 15 s, so it leaves the window at 315 s
    expect(firstDrop?.time).toBe(315);
    expect(firstDrop?.replicasAfter).toBe(9);
  });

  test("without requests nothing scales and TARGETS is <unknown>", () => {
    const result = run("lab", { requestsMissing: true });
    expect(result.ticks.every(tick => tick.replicasAfter === 1)).toBe(true);
    const last =
      result.scenario.snapshots[result.scenario.snapshots.length - 1];
    expect(last.facts[0].value).toBe("<unknown>/50%");
    expect(last.events[0].text).toContain("missing request for cpu");
  });

  test("new pods show ContainerCreating, then no metrics, then usage", () => {
    const { snapshots } = run("lab").scenario;
    const notesOf = (index: number) =>
      snapshots[index].nodes.flatMap(node =>
        node.pods.map(pod => `${pod.status}:${pod.note ?? ""}`)
      );
    expect(
      notesOf(1).filter(note => note.startsWith("ContainerCreating"))
    ).toHaveLength(3);
    expect(
      notesOf(2).filter(note => note.includes("메트릭 없음"))
    ).toHaveLength(3);
    expect(notesOf(3).filter(note => note.includes("CPU 200%"))).toHaveLength(
      4
    );
  });

  test.each([
    [{ maxReplicas: 11 }, "maxReplicas"],
    [{ minReplicas: 0 }, "minReplicas"],
    [{ targetUtilization: 0 }, "목표"],
  ])("rejects %j", (overrides, message) => {
    const result = simulateHpa(input("lab", overrides));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join(" ")).toContain(message);
  });
});
