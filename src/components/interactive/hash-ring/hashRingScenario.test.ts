import { describe, expect, test } from "vitest";
import { findHashRingPreset } from "./hashRingPresets";
import { buildHashRingScenario } from "./hashRingScenario";

describe("buildHashRingScenario", () => {
  test("ring preset: adding D moves keys only onto D", () => {
    const scenario = buildHashRingScenario(findHashRingPreset("ring").state);
    const move = scenario.move;
    expect(move?.label).toBe("D 추가");
    expect(move?.ideal).toBe(0.25);
    expect(move?.moved.size).toBeGreaterThan(0);
    scenario.assignments
      .filter(item => move?.moved.has(item.key))
      .forEach(item => expect(item.server).toBe("D"));
  });

  test("modulo preset: 4 -> 5 moves about 80% under hash % N", () => {
    const { move } = buildHashRingScenario(findHashRingPreset("modulo").state);
    expect(move?.modulo.ratio).toBeGreaterThan(0.75);
    expect(move?.ratio).toBeLessThan(0.3);
  });

  test("removing one of 4 servers ideally moves 1/4 of the keys", () => {
    const scenario = buildHashRingScenario({
      ...findHashRingPreset("modulo").state,
      servers: ["A", "C", "D"],
      previous: { servers: ["A", "B", "C", "D"], vnodes: 100, label: "B 제거" },
    });
    expect(scenario.move?.ideal).toBe(0.25);
  });

  test("bounded preset caps every server at 32 of 100 keys", () => {
    const scenario = buildHashRingScenario(findHashRingPreset("bounded").state);
    expect(scenario.capacity).toBe(32);
    expect(Math.max(...scenario.counts)).toBeLessThanOrEqual(32);
    expect(scenario.overflowCount).toBeGreaterThan(0);
    expect(scenario.move).toBeNull();
  });
});
