import { describe, expect, test } from "vitest";
import {
  conflicts,
  describeLock,
  indexEntries,
  planInsert,
  planLockingRead,
  PRIMARY,
  type LockRequest,
} from "./innodbLocks";
import type {
  IsolationLevel,
  Lock,
  RowRecord,
  TableDef,
  Where,
} from "./txTypes";

const orders: TableDef = {
  name: "orders",
  key: "id",
  columns: ["id", "amount"],
  indexes: [{ column: "amount" }],
  rows: [],
};

const ids: TableDef = { name: "t", key: "id", columns: ["id"], rows: [] };

function records(table: TableDef, rows: readonly Record<string, number>[]) {
  return rows.map(
    (row, index): RowRecord => ({
      table: table.name,
      key: row[table.key],
      versions: [{ id: `v${index}`, values: row, creator: "init" }],
    })
  );
}

const orderRows = records(orders, [
  { id: 1, amount: 10 },
  { id: 2, amount: 20 },
  { id: 3, amount: 30 },
]);
const idRows = records(ids, [{ id: 10 }, { id: 20 }, { id: 30 }]);

function plan(
  table: TableDef,
  rows: readonly RowRecord[],
  where: Where,
  level: IsolationLevel = "REPEATABLE READ"
): string[] {
  const { requests } = planLockingRead({
    table,
    where,
    also: undefined,
    mode: "X",
    level,
    records: rows,
    txs: {},
  });
  return requests.map(request => {
    const entries = indexEntries(table, request.index, rows, {});
    const lock: Lock = {
      session: "T1",
      table: table.name,
      ...request,
      waiting: false,
    };
    return `${request.index}: ${describeLock(lock, entries)}`;
  });
}

describe("planLockingRead (article section 3)", () => {
  test("unique index, existing row: record lock only", () => {
    expect(plan(ids, idRows, { kind: "key", value: 20 })).toEqual([
      "PRIMARY: X 레코드 [20]",
    ]);
  });

  test("unique index, missing value: gap lock where it would go", () => {
    expect(plan(ids, idRows, { kind: "key", value: 15 })).toEqual([
      "PRIMARY: X 갭 (10, 20)",
    ]);
    expect(
      plan(ids, idRows, { kind: "key", value: 15 }, "READ COMMITTED")
    ).toEqual([]);
  });

  test("non-unique equality: next-key (10, 20] and gap (20, 30)", () => {
    expect(
      plan(orders, orderRows, { kind: "eq", column: "amount", value: 20 })
    ).toEqual([
      "amount: X 넥스트 키 (10, 20]",
      "PRIMARY: X 레코드 [2]",
      "amount: X 갭 (20, 30)",
    ]);
  });

  test("range BETWEEN 10 AND 30 locks up to the supremum", () => {
    const where: Where = { kind: "range", column: "amount", from: 10, to: 30 };
    expect(
      plan(orders, orderRows, where).filter(line => line.startsWith("amount"))
    ).toEqual([
      "amount: X 넥스트 키 (-∞, 10]",
      "amount: X 넥스트 키 (10, 20]",
      "amount: X 넥스트 키 (20, 30]",
      "amount: X 넥스트 키 (30, +∞)",
    ]);
    expect(plan(orders, orderRows, where, "READ COMMITTED")).toEqual([
      "amount: X 레코드 [10]",
      "PRIMARY: X 레코드 [1]",
      "amount: X 레코드 [20]",
      "PRIMARY: X 레코드 [2]",
      "amount: X 레코드 [30]",
      "PRIMARY: X 레코드 [3]",
    ]);
  });

  test("no usable index: every record and the supremum", () => {
    expect(plan(ids, idRows, { kind: "all" })).toEqual([
      "PRIMARY: X 넥스트 키 (-∞, 10]",
      "PRIMARY: X 넥스트 키 (10, 20]",
      "PRIMARY: X 넥스트 키 (20, 30]",
      "PRIMARY: X 넥스트 키 (30, +∞)",
    ]);
  });
});

describe("conflicts (article section 4 table)", () => {
  const at = { kind: "rec", value: 10, pk: 10 } as const;
  const held = (kind: Lock["kind"], mode: Lock["mode"] = "X"): Lock => ({
    session: "T1",
    table: "t",
    index: PRIMARY,
    pos: at,
    mode,
    kind,
    waiting: false,
  });
  const ask = (
    kind: LockRequest["kind"],
    mode: LockRequest["mode"] = "X"
  ): LockRequest => ({ index: PRIMARY, pos: at, mode, kind });

  test("gap locks never conflict with each other", () => {
    expect(conflicts("T2", "t", ask("gap"), held("gap"))).toBe(false);
    expect(conflicts("T2", "t", ask("gap", "S"), held("next-key"))).toBe(false);
  });

  test("insert intention waits for a gap or next-key lock", () => {
    expect(conflicts("T2", "t", ask("insert-intention"), held("gap"))).toBe(
      true
    );
    expect(
      conflicts("T2", "t", ask("insert-intention"), held("next-key"))
    ).toBe(true);
    expect(conflicts("T2", "t", ask("insert-intention"), held("record"))).toBe(
      false
    );
  });

  test("insert intention locks do not block each other", () => {
    expect(
      conflicts("T2", "t", ask("insert-intention"), held("insert-intention"))
    ).toBe(false);
  });

  test("record parts: S and S share, X excludes", () => {
    expect(
      conflicts("T2", "t", ask("record", "S"), held("next-key", "S"))
    ).toBe(false);
    expect(conflicts("T2", "t", ask("record"), held("next-key", "S"))).toBe(
      true
    );
  });

  test("own locks never block; waiting locks only when queued ahead", () => {
    const waiting = { ...held("record"), waiting: true };
    expect(conflicts("T1", "t", ask("record"), held("record"))).toBe(false);
    expect(conflicts("T2", "t", ask("record"), waiting)).toBe(false);
    expect(conflicts("T2", "t", ask("record"), waiting, true)).toBe(true);
  });
});

test("planInsert asks for an insert intention lock on the next record", () => {
  const rows = records(ids, [{ id: 3 }, { id: 10 }]);
  const { requests } = planInsert(ids, { id: 7 }, rows, {});
  expect(requests).toEqual([
    {
      index: PRIMARY,
      pos: { kind: "rec", value: 10, pk: 10 },
      mode: "X",
      kind: "insert-intention",
    },
  ]);
});
