import { describe, expect, test } from "vitest";
import { murmur2, partitionForKey, toPositive, utf8 } from "./murmur2";

describe("murmur2", () => {
  // Expected values from UtilsTest.testMurmur2 in the Kafka client.
  test.each([
    ["21", -973932308],
    ["foobar", -790332482],
    ["a-little-bit-long-string", -985981536],
    ["a-little-bit-longer-string", -1486304829],
    ["lkjh234lh9fiuh90y23oiuhsafujhadof229phr9h19h89h8", -58897971],
    ["abc", 479470107],
  ])("murmur2(%s) = %i", (text, expected) => {
    expect(murmur2(utf8(text))).toBe(expected);
  });

  test("empty input still hashes", () => {
    expect(Number.isInteger(murmur2(new Uint8Array()))).toBe(true);
  });
});

describe("partitionForKey", () => {
  test("toPositive clears the sign bit instead of taking abs", () => {
    expect(toPositive(-1)).toBe(0x7fffffff);
    expect(toPositive(-973932308)).toBe(-973932308 & 0x7fffffff);
  });

  test("same key, same partition; partition is within range", () => {
    const first = partitionForKey("user_123", 4);
    expect(partitionForKey("user_123", 4)).toEqual(first);
    expect(first.partition).toBeGreaterThanOrEqual(0);
    expect(first.partition).toBeLessThan(4);
  });

  test("article keys with 4 partitions (the post's 2 and 1 are illustrative)", () => {
    expect(partitionForKey("user_123", 4)).toEqual({
      key: "user_123",
      hash: -1159050033,
      positive: 988433615,
      partition: 3,
    });
    expect(partitionForKey("user_456", 4).partition).toBe(2);
  });
});
