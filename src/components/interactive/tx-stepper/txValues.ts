import type {
  Condition,
  Key,
  Op,
  Row,
  TableDef,
  Value,
  ValueExpr,
  Where,
} from "./txTypes";

/** Orders NULL first, then numbers, then strings, like a B+tree key. */
export function compareValues(a: Value, b: Value): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a) < String(b) ? -1 : 1;
}

export function evalCondition(row: Row, condition: Condition): boolean {
  const order = compareValues(row[condition.column] ?? null, condition.value);
  switch (condition.op) {
    case "=":
      return order === 0;
    case "<>":
      return order !== 0;
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
  }
}

export function matchesWhere(row: Row, where: Where, keyColumn: string) {
  switch (where.kind) {
    case "key":
      return compareValues(row[keyColumn] ?? null, where.value) === 0;
    case "eq":
      return compareValues(row[where.column] ?? null, where.value) === 0;
    case "range": {
      const value = row[where.column] ?? null;
      return (
        compareValues(value, where.from) >= 0 &&
        compareValues(value, where.to) <= 0
      );
    }
    case "all":
      return true;
  }
}

export function matchesFilter(
  row: Row,
  where: Where,
  also: Condition | undefined,
  keyColumn: string
): boolean {
  return (
    matchesWhere(row, where, keyColumn) &&
    (also === undefined || evalCondition(row, also))
  );
}

export function formatValue(value: Value): string {
  if (value === null) return "NULL";
  if (typeof value === "string") return `'${value}'`;
  return String(value);
}

/** Value without quotes, for result text such as "-> Alice". */
export function displayValue(value: Value): string {
  return value === null ? "NULL" : String(value);
}

export function rowRef(table: string, key: Key): string {
  return `${table}|${String(key)}`;
}

function whereSql(where: Where, also: Condition | undefined, key: string) {
  const parts: string[] = [];
  if (where.kind === "key") parts.push(`${key} = ${formatValue(where.value)}`);
  if (where.kind === "eq") {
    parts.push(`${where.column} = ${formatValue(where.value)}`);
  }
  if (where.kind === "range") {
    parts.push(
      `${where.column} BETWEEN ${formatValue(where.from)} AND ${formatValue(where.to)}`
    );
  }
  if (also) {
    parts.push(`${also.column} ${also.op} ${formatValue(also.value)}`);
  }
  return parts.length === 0 ? "" : ` WHERE ${parts.join(" AND ")}`;
}

export function valueExprSql(column: string, value: ValueExpr): string {
  if (value === null || typeof value !== "object") return formatValue(value);
  const sign = value.delta < 0 ? "-" : "+";
  const amount = Math.abs(value.delta);
  if (value.from === "row") return `${column} ${sign} ${amount}`;
  return `(읽은 값 ${sign} ${amount})`;
}

/** SQL text of a statement, generated from its operation. */
export function opSql(op: Op, tables: readonly TableDef[]): string {
  const keyOf = (name: string) =>
    tables.find(table => table.name === name)?.key ?? "id";
  switch (op.kind) {
    case "begin":
      return "BEGIN";
    case "commit":
      return "COMMIT";
    case "rollback":
      return "ROLLBACK";
    case "select": {
      const columns = op.count ? "COUNT(*)" : op.columns.join(", ");
      const lock =
        op.lock === "update"
          ? " FOR UPDATE"
          : op.lock === "share"
            ? " FOR SHARE"
            : "";
      return `SELECT ${columns} FROM ${op.table}${whereSql(op.where, op.also, keyOf(op.table))}${lock}`;
    }
    case "update":
      return `UPDATE ${op.table} SET ${op.column} = ${valueExprSql(op.column, op.value)}${whereSql(op.where, op.also, keyOf(op.table))}`;
    case "insert": {
      const columns = Object.keys(op.row);
      const values = columns.map(column => formatValue(op.row[column]));
      return `INSERT INTO ${op.table} (${columns.join(", ")}) VALUES (${values.join(", ")})`;
    }
  }
}
