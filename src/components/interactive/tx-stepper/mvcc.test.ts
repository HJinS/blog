import { describe, expect, test } from "vitest";
import { newestLiveVersion, visibleVersion, type TxTable } from "./mvcc";
import type { RowRecord } from "./txTypes";

/** Section 3 of the MVCC post: 120 changed 100 to 70 and committed at tick 5. */
const record: RowRecord = {
  table: "account",
  key: 1,
  versions: [
    { id: "v1", values: { id: 1, balance: 100 }, creator: "init" },
    { id: "v2", values: { id: 1, balance: 70 }, creator: "T120" },
  ],
};

const committed: TxTable = { T120: { status: "committed", commitTick: 5 } };
const running: TxTable = { T120: { status: "active", commitTick: null } };
const rolledBack: TxTable = { T120: { status: "aborted", commitTick: null } };

const balance = (
  txs: TxTable,
  reader: string,
  mode: Parameters<typeof visibleVersion>[2]
) => visibleVersion(record, reader, mode, txs)?.values?.balance;

describe("visibleVersion", () => {
  test("a snapshot taken before the commit sees the old version", () => {
    expect(balance(committed, "T110", { kind: "snapshot", tick: 3 })).toBe(100);
  });

  test("a snapshot taken after the commit sees the new version", () => {
    expect(balance(committed, "T130", { kind: "snapshot", tick: 7 })).toBe(70);
  });

  test("uncommitted versions are hidden except from their writer and dirty reads", () => {
    expect(balance(running, "T110", { kind: "latest" })).toBe(100);
    expect(balance(running, "T120", { kind: "snapshot", tick: 1 })).toBe(70);
    expect(balance(running, "T110", { kind: "dirty" })).toBe(70);
  });

  test("rolled-back versions are invisible even to dirty reads", () => {
    expect(balance(rolledBack, "T110", { kind: "dirty" })).toBe(100);
    expect(newestLiveVersion(record, rolledBack)?.id).toBe("v1");
  });
});
