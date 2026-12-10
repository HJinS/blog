/**
 * Pieces shared by the PostgreSQL and MySQL statement executors.
 */
import { accessPath, PRIMARY, type LockRequest } from "./innodbLocks";
import {
  tableRecords,
  type EngineState,
  type LastRead,
  type ReadRow,
  type WriteSource,
} from "./txState";
import type {
  Key,
  LockMode,
  Row,
  RowRecord,
  SelectOp,
  TableDef,
  UpdateOp,
  Value,
  ValueExpr,
  Where,
} from "./txTypes";
import { displayValue, matchesWhere } from "./txValues";

export type ExecOutcome =
  | {
      readonly kind: "done";
      readonly state: EngineState;
      readonly text: string;
    }
  | {
      readonly kind: "wait";
      readonly state: EngineState;
      readonly holders: readonly string[];
      readonly text: string;
    }
  | {
      readonly kind: "error";
      readonly state: EngineState;
      readonly text: string;
      /** The whole transaction is rolled back (not only the statement). */
      readonly abort: boolean;
    };

export function done(state: EngineState, text: string): ExecOutcome {
  return { kind: "done", state, text };
}

export function fail(
  state: EngineState,
  text: string,
  abort: boolean
): ExecOutcome {
  return { kind: "error", state, text, abort };
}

/** A lock on the clustered record of `key` (PostgreSQL row locks too). */
export function rowLock(key: Key, mode: LockMode): LockRequest {
  return {
    index: PRIMARY,
    pos: { kind: "rec", value: key, pk: key },
    mode,
    kind: "record",
  };
}

export function selectText(op: SelectOp, matched: readonly ReadRow[]) {
  if (op.count) return `-> ${matched.length}`;
  if (matched.length === 0) return "-> 0행";
  const cells = matched.map(row =>
    op.columns.length === 1
      ? displayValue(row.values?.[op.columns[0]] ?? null)
      : op.columns
          .map(
            column => `${column}=${displayValue(row.values?.[column] ?? null)}`
          )
          .join(", ")
  );
  if (matched.length === 1) return `-> ${cells[0]}`;
  return `-> ${matched.length}행: ${cells.join(" | ")}`;
}

function numeric(value: Value): number {
  return typeof value === "number" ? value : Number(value);
}

export type NewValue = { readonly value: Value; readonly source: WriteSource };

/** Value an UPDATE writes, given the row it updates and what was read. */
export function newValue(
  op: UpdateOp,
  base: Row,
  lastRead: LastRead | undefined
): NewValue {
  const expr: ValueExpr = op.value;
  if (expr === null || typeof expr !== "object") {
    return { value: expr, source: "literal" };
  }
  if (expr.from === "row") {
    return {
      value: numeric(base[op.column] ?? 0) + expr.delta,
      source: "row",
    };
  }
  const read = lastRead?.values[op.column] ?? base[op.column] ?? 0;
  return { value: numeric(read) + expr.delta, source: "read" };
}

export type ChangedRow = {
  readonly key: Key;
  readonly before: Value;
  readonly after: Value;
};

export function updateText(op: UpdateOp, changed: readonly ChangedRow[]) {
  if (changed.length === 0) return "0행 변경";
  if (changed.length > 1) return `${changed.length}행 변경`;
  const [row] = changed;
  return `1행 변경 (${op.column} ${displayValue(row.before)} -> ${displayValue(row.after)})`;
}

export function keyText(table: TableDef, key: Key): string {
  return `${table.key}=${displayValue(key)}`;
}

/** Rows the statement looks at: all rows for a scan, else rows on its index range. */
export function examinedRecords(
  state: EngineState,
  table: TableDef,
  where: Where
): readonly RowRecord[] {
  const records = tableRecords(state, table.name);
  if (accessPath(table, where).kind === "scan") return records;
  return records.filter(record =>
    record.versions.some(
      version =>
        version.values && matchesWhere(version.values, where, table.key)
    )
  );
}
