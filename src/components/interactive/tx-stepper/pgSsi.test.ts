import { describe, expect, test } from "vitest";
import { isDangerousPivot, overlaps, withEdge, type SsiTxTable } from "./pgSsi";

const tx = (
  status: "active" | "committed" | "aborted",
  commitTick: number | null = null,
  snapshotTick: number | null = 1
) => ({ status, commitTick, snapshotTick });

describe("isDangerousPivot", () => {
  test("two-transaction cycle: T2 is the pivot once T1 (T_out) committed", () => {
    const edges = withEdge(withEdge([], "T2", "T1"), "T1", "T2");
    const before: SsiTxTable = { T1: tx("active"), T2: tx("active") };
    const after: SsiTxTable = { T1: tx("committed", 6), T2: tx("active") };
    expect(isDangerousPivot("T2", edges, before)).toBe(false);
    expect(isDangerousPivot("T2", edges, after)).toBe(true);
  });

  test("false positive of section 7: T1 -> T2 -> T3 with T3 committed first", () => {
    const edges = withEdge(withEdge([], "T2", "T3"), "T1", "T2");
    const txs: SsiTxTable = {
      T1: tx("active"),
      T2: tx("active"),
      T3: tx("committed", 4),
    };
    expect(isDangerousPivot("T2", edges, txs)).toBe(true);
  });

  test("not dangerous when T_in committed before T_out", () => {
    const edges = withEdge(withEdge([], "T2", "T3"), "T1", "T2");
    const txs: SsiTxTable = {
      T1: tx("committed", 3),
      T2: tx("active"),
      T3: tx("committed", 4),
    };
    expect(isDangerousPivot("T2", edges, txs)).toBe(false);
  });

  test("rolled-back transactions do not count", () => {
    const edges = withEdge(withEdge([], "T2", "T3"), "T1", "T2");
    const txs: SsiTxTable = {
      T1: tx("aborted"),
      T2: tx("active"),
      T3: tx("committed", 4),
    };
    expect(isDangerousPivot("T2", edges, txs)).toBe(false);
  });
});

test("SIREAD locks of a committed reader still count for writers that overlapped it", () => {
  const txs: SsiTxTable = {
    T1: tx("committed", 6, 2),
    T2: tx("active", null, 4),
    T3: tx("active", null, 8),
  };
  expect(overlaps("T1", "T2", txs)).toBe(true);
  expect(overlaps("T1", "T3", txs)).toBe(false);
});
