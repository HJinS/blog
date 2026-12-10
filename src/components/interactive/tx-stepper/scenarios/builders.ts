/**
 * Short constructors for scenario steps, so a scenario reads like the
 * timeline in the post.
 */
import type {
  Condition,
  Key,
  Row,
  ScriptStep,
  SelectOp,
  StepGuard,
  UpdateOp,
  ValueExpr,
  Where,
} from "../txTypes";

export const byKey = (value: Key): Where => ({ kind: "key", value });
export const allRows: Where = { kind: "all" };
export const eq = (column: string, value: Key | boolean): Where => ({
  kind: "eq",
  column,
  value,
});
export const between = (column: string, from: Key, to: Key): Where => ({
  kind: "range",
  column,
  from,
  to,
});

export const begin = (session: string): ScriptStep => ({
  session,
  op: { kind: "begin" },
});
export const commit = (session: string): ScriptStep => ({
  session,
  op: { kind: "commit" },
});
export const rollback = (session: string): ScriptStep => ({
  session,
  op: { kind: "rollback" },
});

type SelectOptions = Partial<Pick<SelectOp, "also" | "count" | "lock">> & {
  readonly sql?: string;
};

export function select(
  session: string,
  table: string,
  columns: readonly string[],
  where: Where,
  options: SelectOptions = {}
): ScriptStep {
  const { sql, ...rest } = options;
  return {
    session,
    sql,
    op: { kind: "select", table, columns, where, ...rest },
  };
}

type UpdateOptions = {
  readonly also?: Condition;
  readonly guard?: StepGuard;
  readonly sql?: string;
};

export function update(
  session: string,
  table: string,
  column: string,
  value: ValueExpr,
  where: Where,
  options: UpdateOptions = {}
): ScriptStep {
  const op: UpdateOp = {
    kind: "update",
    table,
    column,
    value,
    where,
    also: options.also,
  };
  return { session, op, guard: options.guard, sql: options.sql };
}

export function insert(session: string, table: string, row: Row): ScriptStep {
  return { session, op: { kind: "insert", table, row } };
}

/** The application computes the new value from what it read. */
export const fromRead = (delta: number): ValueExpr => ({ from: "read", delta });
/** The database computes it from the row, e.g. `stock - 1`. */
export const fromRow = (delta: number): ValueExpr => ({ from: "row", delta });
