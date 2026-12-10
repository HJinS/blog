import { describe, expect, test } from "vitest";
import {
  describeScaling,
  formatIntOrPercent,
  parseIntOrPercent,
  scaledValue,
  type IntOrPercent,
} from "./intOrPercent";

const int = (value: number): IntOrPercent => ({ kind: "int", value });
const pct = (value: number): IntOrPercent => ({ kind: "percent", value });

describe("parseIntOrPercent", () => {
  test.each([
    ["1", int(1)],
    [" 0 ", int(0)],
    ["25%", pct(25)],
    ["100%", pct(100)],
  ])("reads %s", (raw, value) => {
    expect(parseIntOrPercent(raw, "maxSurge")).toEqual({ ok: true, value });
  });

  test.each(["", "-1", "1.5", "25 %", "abc", "%", "1001"])(
    "rejects %j with the field name in the message",
    raw => {
      const result = parseIntOrPercent(raw, "maxSurge");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("maxSurge");
    }
  );
});

describe("scaledValue", () => {
  test("uses an int as is", () => {
    expect(scaledValue(int(2), 10, true)).toBe(2);
    expect(scaledValue(int(2), 10, false)).toBe(2);
  });

  test.each([
    // replicas, percent, rounded up, rounded down
    [4, 25, 1, 1],
    [3, 25, 1, 0],
    [1, 25, 1, 0],
    [10, 25, 3, 2],
    [7, 50, 4, 3],
  ])("%i replicas x %i%%: ceil %i, floor %i", (total, value, up, down) => {
    expect(scaledValue(pct(value), total, true)).toBe(up);
    expect(scaledValue(pct(value), total, false)).toBe(down);
  });
});

describe("formatting", () => {
  test("formats both kinds", () => {
    expect(formatIntOrPercent(int(3))).toBe("3");
    expect(formatIntOrPercent(pct(25))).toBe("25%");
  });

  test("explains percent rounding", () => {
    expect(describeScaling(pct(25), 3, true)).toBe("ceil(25% x 3 = 0.75) = 1");
    expect(describeScaling(pct(25), 3, false)).toBe(
      "floor(25% x 3 = 0.75) = 0"
    );
    expect(describeScaling(int(2), 3, false)).toBe("2");
  });
});
