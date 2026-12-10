/**
 * MySQL InnoDB statements. Plain SELECT is a consistent read (READ
 * UNCOMMITTED reads the newest version, READ COMMITTED takes a new read view
 * per statement, REPEATABLE READ keeps the view of its first consistent
 * read). Locking reads, UPDATE and INSERT read the newest committed version
 * and take record, gap and next-key locks; there is no "concurrent update"
 * error. SERIALIZABLE turns plain SELECT into SELECT ... FOR SHARE
 * (autocommit off).
 */
import {
  indexEntries,
  nextPos,
  planInsert,
  planLockingRead,
  PRIMARY,
  comparePos,
} from "./innodbLocks";
import { isCommitted, newestLiveVersion, type ReadMode } from "./mvcc";
import {
  acquireLocks,
  addRead,
  addWrite,
  findRecord,
  readRows,
  rememberRead,
  setTx,
  tableDef,
  writeVersion,
  type EngineState,
  type ReadRow,
} from "./txState";
import {
  done,
  examinedRecords,
  fail,
  newValue,
  rowLock,
  selectText,
  updateText,
  type ChangedRow,
  type ExecOutcome,
} from "./txExec";
import type {
  IndexPos,
  InsertOp,
  Key,
  Lock,
  Row,
  SelectOp,
  TableDef,
  UpdateOp,
} from "./txTypes";
import { matchesFilter, opSql, rowRef } from "./txValues";

const MYSQL_DUPLICATE = "ERROR 1062 (23000): Duplicate entry";

function consistentMode(
  state: EngineState,
  session: string
): {
  state: EngineState;
  mode: ReadMode;
} {
  if (state.level === "READ UNCOMMITTED") {
    return { state, mode: { kind: "dirty" } };
  }
  if (state.level === "READ COMMITTED") {
    return { state, mode: { kind: "snapshot", tick: state.tick } };
  }
  const tx = state.txs[session];
  if (tx.snapshotTick !== null) {
    return { state, mode: { kind: "snapshot", tick: tx.snapshotTick } };
  }
  const next = setTx(state, session, { snapshotTick: state.tick });
  return { state: next, mode: { kind: "snapshot", tick: state.tick } };
}

/** Rows as a locking read sees them: newest committed version or its own. */
function currentRows(state: EngineState, table: string, session: string) {
  return readRows(state, table, session, { kind: "latest" });
}

/** Rows on the statement's index range (all rows for a scan) as `mode` sees them. */
function examinedRows(
  state: EngineState,
  table: TableDef,
  op: SelectOp,
  session: string,
  mode: ReadMode
): readonly ReadRow[] {
  const keys = new Set(
    examinedRecords(state, table, op.where).map(record => record.key)
  );
  return readRows(state, table.name, session, mode).filter(row =>
    keys.has(row.key)
  );
}

function matched(
  rows: readonly ReadRow[],
  table: TableDef,
  op: SelectOp | UpdateOp
): readonly ReadRow[] {
  return rows.filter(
    row => row.values && matchesFilter(row.values, op.where, op.also, table.key)
  );
}

function recordSelect(
  state: EngineState,
  session: string,
  step: number,
  op: SelectOp,
  examined: readonly ReadRow[],
  result: readonly ReadRow[],
  dirtyFrom: readonly string[]
): EngineState {
  const withRead = addRead(state, {
    session,
    step,
    table: op.table,
    signature: opSql(op, state.scenario.tables),
    rows: examined,
    matched: result,
    dirtyFrom,
  });
  return rememberRead(withRead, session, op.table, result);
}

function dirtyCreators(
  state: EngineState,
  session: string,
  table: string,
  rows: readonly ReadRow[]
): readonly string[] {
  const creators = rows.flatMap(row => {
    const version = findRecord(state, table, row.key)?.versions.find(
      item => item.id === row.versionId
    );
    if (!version || version.creator === session) return [];
    return isCommitted(version.creator, state.txs) ? [] : [version.creator];
  });
  return [...new Set(creators)];
}

export function mysqlSelect(
  state: EngineState,
  session: string,
  step: number,
  op: SelectOp,
  waitedBefore: readonly Lock[]
): ExecOutcome {
  const table = tableDef(state, op.table);
  const lock =
    op.lock ?? (state.level === "SERIALIZABLE" ? "share" : undefined);
  if (!lock) {
    const view = consistentMode(state, session);
    const rows = examinedRows(view.state, table, op, session, view.mode);
    const result = matched(rows, table, op);
    const dirty = dirtyCreators(view.state, session, table.name, result);
    const next = recordSelect(
      view.state,
      session,
      step,
      op,
      rows,
      result,
      dirty
    );
    return done(next, selectText(op, result));
  }
  const plan = planLockingRead({
    table,
    where: op.where,
    also: op.also,
    mode: lock === "update" ? "X" : "S",
    level: state.level,
    records: state.records,
    txs: state.txs,
  });
  const acquired = acquireLocks(
    state,
    session,
    table.name,
    plan.requests,
    waitedBefore
  );
  if (acquired.kind === "wait") return acquired;
  const rows = examinedRows(acquired.state, table, op, session, {
    kind: "latest",
  });
  const result = matched(rows, table, op);
  const next = recordSelect(
    acquired.state,
    session,
    step,
    op,
    rows,
    result,
    []
  );
  return done(next, selectText(op, result));
}

export function mysqlUpdate(
  state: EngineState,
  session: string,
  step: number,
  op: UpdateOp,
  waitedBefore: readonly Lock[]
): ExecOutcome {
  const table = tableDef(state, op.table);
  const plan = planLockingRead({
    table,
    where: op.where,
    also: op.also,
    mode: "X",
    level: state.level,
    records: state.records,
    txs: state.txs,
  });
  const acquired = acquireLocks(
    state,
    session,
    table.name,
    plan.requests,
    waitedBefore
  );
  if (acquired.kind === "wait") return acquired;

  let current = acquired.state;
  const changed: ChangedRow[] = [];
  const targets = matched(currentRows(current, table.name, session), table, op);
  for (const row of targets) {
    const base = row.values as Row;
    const lastRead =
      current.txs[session].lastReads[rowRef(table.name, row.key)];
    const next = newValue(op, base, lastRead);
    const record = findRecord(current, table.name, row.key);
    const baseCreator =
      record?.versions.find(version => version.id === row.versionId)?.creator ??
      null;
    const written = writeVersion(current, table.name, row.key, session, {
      ...base,
      [op.column]: next.value,
    });
    current = addWrite(written.state, {
      session,
      step,
      table: table.name,
      key: row.key,
      baseVersionId: row.versionId,
      baseCreator,
      readVersionId: lastRead?.versionId ?? null,
      newVersionId: written.versionId,
      source: next.source,
    });
    changed.push({
      key: row.key,
      before: base[op.column] ?? null,
      after: next.value,
    });
  }
  return done(current, updateText(op, changed));
}

function usesGapLocks(state: EngineState): boolean {
  return state.level === "REPEATABLE READ" || state.level === "SERIALIZABLE";
}

/**
 * A new record takes over the gap locks of the record after it, so a gap
 * lock keeps covering both halves of the split gap.
 */
function inheritGapLocks(
  state: EngineState,
  table: TableDef,
  row: Row,
  key: Key,
  before: EngineState
): EngineState {
  const indexes = [PRIMARY, ...(table.indexes ?? []).map(item => item.column)];
  const inherited = indexes.flatMap(index => {
    const entries = indexEntries(table, index, before.records, before.txs);
    const pos: IndexPos = {
      kind: "rec",
      value: index === PRIMARY ? key : (row[index] ?? null),
      pk: key,
    };
    const next = nextPos(entries, pos);
    return state.locks
      .filter(
        lock =>
          lock.table === table.name &&
          lock.index === index &&
          !lock.waiting &&
          (lock.kind === "gap" || lock.kind === "next-key") &&
          comparePos(lock.pos, next) === 0
      )
      .map(lock => ({ ...lock, pos, kind: "gap" as const }));
  });
  return { ...state, locks: [...state.locks, ...inherited] };
}

export function mysqlInsert(
  state: EngineState,
  session: string,
  step: number,
  op: InsertOp,
  waitedBefore: readonly Lock[]
): ExecOutcome {
  const table = tableDef(state, op.table);
  const key = op.row[table.key] as Key;
  const existing = findRecord(state, table.name, key);
  const live = existing ? newestLiveVersion(existing, state.txs) : null;
  let current = state;
  if (live?.values) {
    const settled =
      live.creator === session || isCommitted(live.creator, state.txs);
    if (settled) return fail(state, MYSQL_DUPLICATE, false);
    const check = rowLock(key, "S");
    const duplicateCheck = acquireLocks(
      state,
      session,
      table.name,
      [{ ...check, kind: usesGapLocks(state) ? "next-key" : "record" }],
      waitedBefore
    );
    if (duplicateCheck.kind === "wait") return duplicateCheck;
    current = duplicateCheck.state;
  }
  const plan = planInsert(table, op.row, current.records, current.txs);
  const acquired = acquireLocks(
    current,
    session,
    table.name,
    plan.requests,
    waitedBefore
  );
  if (acquired.kind === "wait") return acquired;
  const written = writeVersion(
    acquired.state,
    table.name,
    key,
    session,
    op.row
  );
  const recordLock: Lock = {
    session,
    table: table.name,
    ...rowLock(key, "X"),
    waiting: false,
  };
  const withLock = {
    ...written.state,
    locks: [...written.state.locks, recordLock],
  };
  const inherited = inheritGapLocks(
    withLock,
    table,
    op.row,
    key,
    acquired.state
  );
  const next = addWrite(inherited, {
    session,
    step,
    table: table.name,
    key,
    baseVersionId: null,
    baseCreator: null,
    readVersionId: null,
    newVersionId: written.versionId,
    source: "insert",
  });
  return done(next, "1행 삽입");
}

/** What a plain SELECT by `session` would see now, for the version chain. */
export function mysqlViewMode(state: EngineState, session: string): ReadMode {
  if (state.level === "READ UNCOMMITTED") return { kind: "dirty" };
  if (state.level === "SERIALIZABLE") return { kind: "latest" };
  const tick = state.txs[session].snapshotTick;
  if (state.level === "REPEATABLE READ" && tick !== null) {
    return { kind: "snapshot", tick };
  }
  return { kind: "latest" };
}
