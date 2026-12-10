/**
 * Data model of the transaction stepper.
 *
 * A scenario is plain data: sessions, tables and the statements in the order
 * they run. `runScenario` (txEngine.ts) replays it under one DBMS and one
 * isolation level and returns one frame per statement, so a post adds a
 * scenario, not a renderer.
 */

export type Dbms = "postgres" | "mysql";

export const ISOLATION_LEVELS = [
  "READ UNCOMMITTED",
  "READ COMMITTED",
  "REPEATABLE READ",
  "SERIALIZABLE",
] as const;
export type IsolationLevel = (typeof ISOLATION_LEVELS)[number];

export type Key = number | string;
export type Value = number | string | boolean | null;
export type Row = Readonly<Record<string, Value>>;

export type IndexDef = {
  readonly column: string;
  readonly unique?: boolean;
};

export type TableDef = {
  readonly name: string;
  /** Primary key column (the clustered index in InnoDB). */
  readonly key: string;
  /** Columns shown in the version chain, the key first. */
  readonly columns: readonly string[];
  /** Secondary indexes. Locking reads use them in InnoDB. */
  readonly indexes?: readonly IndexDef[];
  readonly rows: readonly Row[];
};

export type CompareOp = "=" | "<>" | ">" | ">=" | "<" | "<=";

export type Condition = {
  readonly column: string;
  readonly op: CompareOp;
  readonly value: Value;
};

/** How a statement finds rows; decides the index and the locked range. */
export type Where =
  | { readonly kind: "key"; readonly value: Key }
  | { readonly kind: "eq"; readonly column: string; readonly value: Value }
  | {
      readonly kind: "range";
      readonly column: string;
      readonly from: Value;
      readonly to: Value;
    }
  | { readonly kind: "all" };

/**
 * New value of an UPDATE. A literal; `read`: what this session last read
 * for the row plus `delta` (the application computes it, e.g. stock 10 -> 9);
 * `row`: the row's current value plus `delta` (`SET stock = stock - 1`).
 */
export type ValueExpr =
  | Value
  | { readonly from: "read"; readonly delta: number }
  | { readonly from: "row"; readonly delta: number };

export type SelectOp = {
  readonly kind: "select";
  readonly table: string;
  readonly where: Where;
  /** Extra filter that no index can use, e.g. `on_call = true`. */
  readonly also?: Condition;
  readonly columns: readonly string[];
  readonly count?: boolean;
  readonly lock?: "update" | "share";
};

export type UpdateOp = {
  readonly kind: "update";
  readonly table: string;
  readonly where: Where;
  readonly also?: Condition;
  readonly column: string;
  readonly value: ValueExpr;
};

export type InsertOp = {
  readonly kind: "insert";
  readonly table: string;
  readonly row: Row;
};

export type Op =
  | { readonly kind: "begin" }
  | SelectOp
  | UpdateOp
  | InsertOp
  | { readonly kind: "commit" }
  | { readonly kind: "rollback" };

/**
 * Application check before a statement: it runs only when the session's
 * last SELECT returned at least `minRows` rows (or a count of at least it).
 */
export type StepGuard = {
  readonly minRows: number;
  /** e.g. "당직 2명 이상". */
  readonly label: string;
};

export type ScriptStep = {
  readonly session: string;
  readonly op: Op;
  /** Overrides the generated SQL text. */
  readonly sql?: string;
  readonly guard?: StepGuard;
};

export type SessionDef = {
  readonly id: string;
  /** e.g. "Alice" or "주문 #1". */
  readonly label?: string;
};

export type InvariantResult = { readonly ok: boolean; readonly text: string };

export type Invariant = {
  /** e.g. "당직 1명 이상". */
  readonly label: string;
  /** Gets committed rows by table name and the committed session ids. */
  readonly check: (
    tables: ReadonlyMap<string, readonly Row[]>,
    committed: ReadonlySet<string>
  ) => InvariantResult;
};

export type TxScenario = {
  readonly id: string;
  readonly label: string;
  /** One or two sentences shown above the steps. */
  readonly summary: string;
  readonly sessions: readonly SessionDef[];
  readonly tables: readonly TableDef[];
  readonly steps: readonly ScriptStep[];
  readonly invariant?: Invariant;
  /** DBMS choices, the first is the default. */
  readonly dbms: readonly Dbms[];
  readonly level: IsolationLevel;
  /** Isolation levels offered; all four when omitted. */
  readonly levels?: readonly IsolationLevel[];
};

// ----- engine output -----

export type TxStatus =
  | "idle"
  | "active"
  | "waiting"
  | "committed"
  | "rolledback"
  | "aborted";

export type Version = {
  readonly id: string;
  /** `null` means deleted. */
  readonly values: Row | null;
  /** Session id, or "init" for the initial data. */
  readonly creator: string;
};

export type RowRecord = {
  readonly table: string;
  readonly key: Key;
  /** Oldest first. */
  readonly versions: readonly Version[];
};

export type LockKind = "record" | "gap" | "next-key" | "insert-intention";
export type LockMode = "S" | "X";

/** A position in an index: a record or the supremum after the last one. */
export type IndexPos =
  | { readonly kind: "rec"; readonly value: Value; readonly pk: Key }
  | { readonly kind: "sup" };

export type Lock = {
  readonly session: string;
  readonly table: string;
  /** "PRIMARY" or the indexed column. */
  readonly index: string;
  readonly pos: IndexPos;
  readonly mode: LockMode;
  readonly kind: LockKind;
  readonly waiting: boolean;
};

/** PostgreSQL SIREAD lock: a row, a key range of an index, or a table. */
export type SireadTarget =
  | { readonly kind: "row"; readonly key: Key }
  | {
      readonly kind: "range";
      readonly column: string;
      readonly from: Value;
      readonly to: Value;
    }
  | { readonly kind: "table" };

export type Siread = {
  readonly session: string;
  readonly table: string;
  readonly target: SireadTarget;
};

export type StepResultStatus =
  | "pending"
  | "queued"
  | "waiting"
  | "done"
  | "error"
  | "skipped";

export type StepResult = {
  readonly status: StepResultStatus;
  /** e.g. "-> 10", "ERROR 40001 ...". */
  readonly text: string;
};

export type EventTone = "info" | "ok" | "warn" | "error";

export type TxEvent = {
  readonly source: string;
  readonly text: string;
  readonly tone: EventTone;
};

export type AnomalyKind =
  | "dirty-read"
  | "non-repeatable-read"
  | "phantom"
  | "lost-update"
  | "write-skew";

export type Anomaly = {
  readonly kind: AnomalyKind;
  readonly text: string;
};
