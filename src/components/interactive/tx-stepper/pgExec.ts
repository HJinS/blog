/**
 * PostgreSQL statements: snapshot reads, row locks with waits, the
 * "could not serialize access due to concurrent update" check of REPEATABLE
 * READ and SERIALIZABLE, EvalPlanQual re-checks of READ COMMITTED, and SSI.
 * READ UNCOMMITTED behaves as READ COMMITTED.
 */
import { accessPath } from "./innodbLocks";
import {
  newerVersionsByOthers,
  newestLiveVersion,
  visibleVersion,
  type ReadMode,
} from "./mvcc";
import {
  hasEdge,
  isDangerousPivot,
  overlaps,
  sireadCovers,
  withEdge,
} from "./pgSsi";
import {
  acquireLocks,
  addEvent,
  addRead,
  addWrite,
  findRecord,
  rememberRead,
  setTx,
  tableDef,
  tableRecords,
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
  InsertOp,
  Key,
  Lock,
  Row,
  RowRecord,
  SelectOp,
  SireadTarget,
  TableDef,
  UpdateOp,
  Where,
} from "./txTypes";
import { matchesFilter, opSql, rowRef } from "./txValues";

export const PG_CONCURRENT_UPDATE =
  "ERROR: could not serialize access due to concurrent update (40001)";
export const PG_SSI_FAILURE =
  "ERROR: could not serialize access due to read/write dependencies among transactions (40001)";
const PG_DUPLICATE =
  "ERROR: duplicate key value violates unique constraint (23505)";

function usesTxSnapshot(state: EngineState): boolean {
  return state.level === "REPEATABLE READ" || state.level === "SERIALIZABLE";
}

function isSerializable(state: EngineState): boolean {
  return state.level === "SERIALIZABLE";
}

/** Takes the transaction snapshot at the first statement (RR, SERIALIZABLE). */
export function pgPrepare(state: EngineState, session: string): EngineState {
  const tx = state.txs[session];
  if (!usesTxSnapshot(state) || tx.snapshotTick !== null) return state;
  return setTx(state, session, { snapshotTick: state.tick });
}

function statementMode(state: EngineState, session: string): ReadMode {
  const tick = usesTxSnapshot(state)
    ? (state.txs[session].snapshotTick ?? state.tick)
    : state.tick;
  return { kind: "snapshot", tick };
}

function sireadTargets(
  table: TableDef,
  where: Where,
  matched: readonly Key[]
): readonly SireadTarget[] {
  const access = accessPath(table, where);
  if (access.kind === "scan") return [{ kind: "table" }];
  if (where.kind === "key") return [{ kind: "row", key: where.value }];
  const range: SireadTarget =
    where.kind === "eq"
      ? {
          kind: "range",
          column: where.column,
          from: where.value,
          to: where.value,
        }
      : where.kind === "range"
        ? {
            kind: "range",
            column: where.column,
            from: where.from,
            to: where.to,
          }
        : { kind: "table" };
  return [range, ...matched.map(key => ({ kind: "row" as const, key }))];
}

function addSireads(
  state: EngineState,
  session: string,
  table: string,
  targets: readonly SireadTarget[]
): EngineState {
  const fresh = targets
    .filter(
      target =>
        !state.sireads.some(
          item =>
            item.session === session &&
            item.table === table &&
            JSON.stringify(item.target) === JSON.stringify(target)
        )
    )
    .map(target => ({ session, table, target }));
  return { ...state, sireads: [...state.sireads, ...fresh] };
}

function addEdgeEvent(
  state: EngineState,
  from: string,
  to: string,
  why: string
): EngineState {
  if (from === to || hasEdge(state.edges, from, to)) return state;
  const next = { ...state, edges: withEdge(state.edges, from, to) };
  return addEvent(next, {
    source: "SSI",
    text: `rw 의존 ${from} -> ${to} (${why})`,
    tone: "warn",
  });
}

/** Reader saw an old version while a concurrent writer made a newer one. */
function conflictOut(
  state: EngineState,
  session: string,
  examined: readonly ReadRow[],
  records: readonly RowRecord[]
): EngineState {
  return examined.reduce((current, row) => {
    const record = records.find(item => item.key === row.key);
    if (!record) return current;
    const writers = newerVersionsByOthers(
      record,
      row.versionId,
      session,
      current.txs
    ).map(version => version.creator);
    return [...new Set(writers)].reduce(
      (acc, writer) =>
        addEdgeEvent(acc, session, writer, `${writer}의 변경 전 버전을 읽음`),
      current
    );
  }, state);
}

/** Writer touched a row another concurrent transaction has a SIREAD lock on. */
function conflictIn(
  state: EngineState,
  session: string,
  table: string,
  key: Key,
  values: readonly Row[]
): EngineState {
  const readers = state.sireads
    .filter(
      item =>
        item.session !== session &&
        sireadCovers(item, table, key, values) &&
        overlaps(item.session, session, state.txs)
    )
    .map(item => item.session);
  return [...new Set(readers)].reduce(
    (acc, reader) =>
      addEdgeEvent(acc, reader, session, `${reader}의 SIREAD 범위에 씀`),
    state
  );
}

/**
 * After new rw edges: the running session fails if it became a pivot whose
 * T_out committed first; other such pivots are doomed and fail at their
 * next statement.
 */
function checkSsi(state: EngineState, session: string): ExecOutcome | null {
  if (!isSerializable(state)) return null;
  const txs = state.txs;
  if (isDangerousPivot(session, state.edges, txs)) {
    return fail(state, PG_SSI_FAILURE, true);
  }
  const committedPivotAfterMe = Object.keys(txs).some(
    id =>
      txs[id].status === "committed" &&
      hasEdge(state.edges, session, id) &&
      isDangerousPivot(id, state.edges, txs)
  );
  if (committedPivotAfterMe) return fail(state, PG_SSI_FAILURE, true);
  return null;
}

export function doomPivots(state: EngineState, except: string): EngineState {
  if (!isSerializable(state)) return state;
  return Object.values(state.txs).reduce((current, tx) => {
    const running = tx.status === "active" || tx.status === "waiting";
    if (tx.id === except || !running || tx.doomed) return current;
    if (!isDangerousPivot(tx.id, current.edges, current.txs)) return current;
    const marked = setTx(current, tx.id, { doomed: true });
    return addEvent(marked, {
      source: "SSI",
      text: `${tx.id}: 위험 구조의 pivot이라 다음 문장이나 커밋에서 실패하도록 표시`,
      tone: "warn",
    });
  }, state);
}

function finishSsi(outcome: ExecOutcome, session: string): ExecOutcome {
  if (outcome.kind !== "done") return outcome;
  const failure = checkSsi(outcome.state, session);
  if (failure) return failure;
  return { ...outcome, state: doomPivots(outcome.state, session) };
}

function candidates(
  state: EngineState,
  session: string,
  table: TableDef,
  op: SelectOp | UpdateOp
): readonly { record: RowRecord; row: ReadRow }[] {
  const mode = statementMode(state, session);
  return tableRecords(state, table.name).flatMap(record => {
    const version = visibleVersion(record, session, mode, state.txs);
    if (!version?.values) return [];
    if (!matchesFilter(version.values, op.where, op.also, table.key)) return [];
    return [
      {
        record,
        row: { key: record.key, versionId: version.id, values: version.values },
      },
    ];
  });
}

/** Row locks for `keys`; a wait stops the statement before it changes anything. */
function lockRows(
  state: EngineState,
  session: string,
  table: string,
  keys: readonly Key[],
  mode: "S" | "X",
  waitedBefore: readonly Lock[]
) {
  return acquireLocks(
    state,
    session,
    table,
    keys.map(key => rowLock(key, mode)),
    waitedBefore
  );
}

type Locked = { readonly key: Key; readonly row: ReadRow };

/**
 * After the row locks: REPEATABLE READ and SERIALIZABLE fail when another
 * transaction committed a newer version; READ COMMITTED re-checks the WHERE
 * clause on the newest version (EvalPlanQual) and works on it.
 */
function recheckLatest(
  state: EngineState,
  session: string,
  table: TableDef,
  op: SelectOp | UpdateOp,
  found: readonly { record: RowRecord; row: ReadRow }[]
): { kind: "ok"; rows: readonly Locked[] } | { kind: "conflict" } {
  const rows: Locked[] = [];
  for (const { record, row } of found) {
    const current = findRecord(state, table.name, record.key) ?? record;
    const latest = visibleVersion(
      current,
      session,
      { kind: "latest" },
      state.txs
    );
    if (!latest?.values) continue;
    const moved = latest.id !== row.versionId && latest.creator !== session;
    if (moved && usesTxSnapshot(state)) return { kind: "conflict" };
    if (!matchesFilter(latest.values, op.where, op.also, table.key)) continue;
    rows.push({
      key: record.key,
      row: { key: record.key, versionId: latest.id, values: latest.values },
    });
  }
  return { kind: "ok", rows };
}

function recordSelect(
  state: EngineState,
  session: string,
  step: number,
  op: SelectOp,
  table: TableDef,
  matched: readonly ReadRow[]
): EngineState {
  const mode = statementMode(state, session);
  const examined = examinedRecords(state, table, op.where).map(record => {
    const version = visibleVersion(record, session, mode, state.txs);
    return {
      key: record.key,
      versionId: version?.id ?? null,
      values: version?.values ?? null,
    };
  });
  const withRead = addRead(state, {
    session,
    step,
    table: table.name,
    signature: opSql(op, state.scenario.tables),
    rows: examined,
    matched,
    dirtyFrom: [],
  });
  const remembered = rememberRead(withRead, session, table.name, matched);
  if (!isSerializable(state)) return remembered;
  const locked = addSireads(
    remembered,
    session,
    table.name,
    sireadTargets(
      table,
      op.where,
      matched.map(row => row.key)
    )
  );
  return conflictOut(
    locked,
    session,
    examined,
    examinedRecords(locked, table, op.where)
  );
}

export function pgSelect(
  state: EngineState,
  session: string,
  step: number,
  op: SelectOp,
  waitedBefore: readonly Lock[]
): ExecOutcome {
  const table = tableDef(state, op.table);
  const found = candidates(state, session, table, op);
  if (!op.lock) {
    const matched = found.map(item => item.row);
    const next = recordSelect(state, session, step, op, table, matched);
    return finishSsi(done(next, selectText(op, matched)), session);
  }
  const mode = op.lock === "update" ? "X" : "S";
  const keys = found.map(item => item.record.key);
  const acquired = lockRows(
    state,
    session,
    table.name,
    keys,
    mode,
    waitedBefore
  );
  if (acquired.kind === "wait") return acquired;
  const checked = recheckLatest(acquired.state, session, table, op, found);
  if (checked.kind === "conflict") {
    return fail(acquired.state, PG_CONCURRENT_UPDATE, true);
  }
  const matched = checked.rows.map(item => item.row);
  const next = recordSelect(acquired.state, session, step, op, table, matched);
  return finishSsi(done(next, selectText(op, matched)), session);
}

export function pgUpdate(
  state: EngineState,
  session: string,
  step: number,
  op: UpdateOp,
  waitedBefore: readonly Lock[]
): ExecOutcome {
  const table = tableDef(state, op.table);
  const found = candidates(state, session, table, op);
  const keys = found.map(item => item.record.key);
  const acquired = lockRows(
    state,
    session,
    table.name,
    keys,
    "X",
    waitedBefore
  );
  if (acquired.kind === "wait") return acquired;
  const checked = recheckLatest(acquired.state, session, table, op, found);
  if (checked.kind === "conflict") {
    return fail(acquired.state, PG_CONCURRENT_UPDATE, true);
  }

  let current = acquired.state;
  const changed: ChangedRow[] = [];
  for (const { key, row } of checked.rows) {
    const base = row.values as Row;
    const lastRead = current.txs[session].lastReads[rowRef(table.name, key)];
    const next = newValue(op, base, lastRead);
    const values = { ...base, [op.column]: next.value };
    if (isSerializable(current)) {
      current = conflictIn(current, session, table.name, key, [base, values]);
      const failure = checkSsi(current, session);
      if (failure) return failure;
    }
    const written = writeVersion(current, table.name, key, session, values);
    current = addWrite(written.state, {
      session,
      step,
      table: table.name,
      key,
      baseVersionId: row.versionId,
      baseCreator:
        findRecord(current, table.name, key)?.versions.find(
          version => version.id === row.versionId
        )?.creator ?? null,
      readVersionId: lastRead?.versionId ?? null,
      newVersionId: written.versionId,
      source: next.source,
    });
    changed.push({ key, before: base[op.column] ?? null, after: next.value });
  }
  return finishSsi(done(current, updateText(op, changed)), session);
}

export function pgInsert(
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
  if (live?.values) {
    const other =
      live.creator !== session &&
      state.txs[live.creator]?.status !== "committed" &&
      live.creator !== "init";
    if (!other) return fail(state, PG_DUPLICATE, true);
    const waited = lockRows(
      state,
      session,
      table.name,
      [key],
      "X",
      waitedBefore
    );
    if (waited.kind === "wait") return waited;
  }
  const locked = lockRows(state, session, table.name, [key], "X", waitedBefore);
  if (locked.kind === "wait") return locked;
  let current = locked.state;
  if (isSerializable(current)) {
    current = conflictIn(current, session, table.name, key, [op.row]);
    const failure = checkSsi(current, session);
    if (failure) return failure;
  }
  const written = writeVersion(current, table.name, key, session, op.row);
  current = addWrite(written.state, {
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
  return finishSsi(done(current, "1행 삽입"), session);
}
