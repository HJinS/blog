import { describe, expect, test } from "vitest";
import { formatCpu, formatMemory, parseCpu, parseMemory } from "./quantity";

describe("parseCpu", () => {
  test.each([
    ["250m", 250],
    ["0.5", 500],
    ["2", 2000],
    ["0.1", 100],
    ["1.5m", 2],
    ["0.0001", 1],
  ])("reads %s as %i millicores", (raw, milli) => {
    expect(parseCpu(raw)).toEqual({ ok: true, value: milli });
  });

  test("treats an empty field as not specified", () => {
    expect(parseCpu("  ")).toEqual({ ok: true, value: null });
  });

  test.each(["0", "0m", "abc", "1 core", "-1", "1001"])("rejects %s", raw => {
    expect(parseCpu(raw).ok).toBe(false);
  });
});

describe("parseMemory", () => {
  test.each([
    ["64Mi", 64 * 1024 ** 2],
    ["128Mi", 134_217_728],
    ["1Gi", 1024 ** 3],
    ["128M", 128_000_000],
    ["1.5Gi", 1.5 * 1024 ** 3],
    ["1000", 1000],
    ["1k", 1000],
  ])("reads %s as %i bytes", (raw, bytes) => {
    expect(parseMemory(raw)).toEqual({ ok: true, value: bytes });
  });

  test("explains that a lowercase m means millibytes", () => {
    const result = parseMemory("128m");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("128Mi");
  });

  test.each(["0", "64MB", "1Pi", "5Ti", "x"])("rejects %s", raw => {
    expect(parseMemory(raw).ok).toBe(false);
  });
});

describe("format", () => {
  test("formats CPU as cores or millicores", () => {
    expect(formatCpu(2000)).toBe("2");
    expect(formatCpu(250)).toBe("250m");
    expect(formatCpu(1500)).toBe("1500m");
  });

  test("formats memory with the largest exact binary unit", () => {
    expect(formatMemory(134_217_728)).toBe("128Mi");
    expect(formatMemory(8 * 1024 ** 3)).toBe("8Gi");
    expect(formatMemory(128_000_000)).toBe("122.1Mi");
    expect(formatMemory(500)).toBe("500B");
  });
});
