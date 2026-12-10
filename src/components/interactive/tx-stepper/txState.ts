/**
 * Engine state of one scenario run and small immutable updaters on it.
 */
import {
  conflicts,
  covers,
  describeLock,
  indexEntries,
  samePos,
  type LockRequest,
} from "./innodbLocks";
import { visibleVersion, type ReadMode } from "./mvcc";
import type { RwEdge } from "./pgSsi";
import type {
  Dbms,
  IsolationLevel,
  Key,
  Lock,
  Row,
  RowRecord,
  ScriptStep,
  Siread,
  StepResult,
  TableDef,
  TxEvent,
  TxScenario,
  TxStatus,
} from "./txTypes";
import { compareValues, rowRef } from "./txValues";

export type LastRead = { readonly versionId: string; readonly values: Row };

export type TxRecord = {
  readonly id: string;
  readonly status: TxStatus;
  readonly snapshotTick: number | null;
  readonly commitTick: number | null;
  readonly lastReads: Readonly<Record<string, LastRead>>;
  /** Step indexes not run yet; the head is the blocked statement. */
  readonly queue: readonly number[];
  readonly waitingSince: number | null;
  readonly waitText: string | null;
  /** PostgreSQL SSI marked it as a pivot to roll back at its next statement. */
  readonly doomed: boolean;
  readonly error: string | null;
  /** Step that took the snapshot (read view), for the session card. */
  readonly snapshotStep: number | null;
};

export type ReadRow = {
  readonly key: Key;
  readonly versionId: string | null;
  readonly values: Row | null;
};

export type ReadRecord = {
  readonly session: string;
  readonly step: number;
  /** Engine clock when it ran; a queued statement runs after later steps. */
  readonly tick: number;
  readonly table: string;
  /** Same statement text = same question, used for repeat-read checks. */
  readonly signature: string;
  /** Rows the statement looked at (for read-write dependencies). */
  readonly rows: readonly ReadRow[];
  /** Rows it returned. */
  readonly matched: readonly ReadRow[];
  /** Writers whose uncommitted versions it returned. */
  readonly dirtyFrom: readonly string[];
};

export type WriteSource = "read" | "literal" | "row" | "insert";

export type WriteRecord = {
  readonly session: string;
  readonly step: number;
  readonly tick: number;
  readonly table: string;
  readonly key: Key;
  /** The version this write replaced. */
  readonly baseVersionId: string | null;
  readonly baseCreator: string | null;
  /** The version this session had read before writing. */
  readonly readVersionId: string | null;
  readonly newVersionId: string;
  readonly source: WriteSource;
};

export type EngineState = {
  readonly scenario: TxScenario;
  readonly dbms: Dbms;
  readonly level: IsolationLevel;
  readonly tick: number;
  readonly versionSeq: number;
  readonly records: readonly RowRecord[];
  readonly txs: Readonly<Record<string, TxRecord>>;
  readonly locks: readonly Lock[];
  readonly sireads: readonly Siread[];
  readonly edges: readonly RwEdge[];
  readonly results: readonly StepResult[];
  readonly reads: readonly ReadRecord[];
  readonly writes: readonly WriteRecord[];
  /** Events of the step being built. */
  readonly events: readonly TxEvent[];
};

export function initialState(
  scenario: TxScenario,
  dbms: Dbms,
  level: IsolationLevel
): EngineState {
  let versionSeq = 0;
  const records = scenario.tables.flatMap(table =>
    table.rows.map(row => {
      versionSeq += 1;
      return {
        table: table.name,
        key: row[table.key] as Key,
        versions: [{ id: `v${versionSeq}`, values: row, creator: "init" }],
      };
    })
  );
  const txs = Object.fromEntries(
    scenario.sessions.map(session => [
      session.id,
      {
        id: session.id,
        status: "idle" as const,
        snapshotTick: null,
        commitTick: null,
        lastReads: {},
        queue: [],
        waitingSince: null,
        waitText: null,
        doomed: false,
        error: null,
        snapshotStep: null,
      },
    ])
  );
  return {
    scenario,
    dbms,
    level,
    tick: 0,
    versionSeq,
    records,
    txs,
    locks: [],
    sireads: [],
    edges: [],
    results: scenario.steps.map(() => ({ status: "pending", text: "" })),
    reads: [],
    writes: [],
    events: [],
  };
}

export function stepOf(state: EngineState, index: number): ScriptStep {
  return state.scenario.steps[index];
}

export function tableDef(state: EngineState, name: string): TableDef {
  const table = state.scenario.tables.find(item => item.name === name);
  if (!table) throw new Error(`unknown table ${name}`);
  return table;
}

export function tableRecords(
  state: EngineState,
  table: string
): readonly RowRecord[] {
  return state.records
    .filter(record => record.table === table)
    .slice()
    .sort((a, b) => compareValues(a.key, b.key));
}

export function findRecord(
  state: EngineState,
  table: string,
  key: Key
): RowRecord | undefined {
  return state.records.find(
    record => record.table === table && compareValues(record.key, key) === 0
  );
}

export function setTx(
  state: EngineState,
  id: string,
  patch: Partial<TxRecord>
): EngineState {
  return {
    ...state,
    txs: { ...state.txs, [id]: { ...state.txs[id], ...patch } },
  };
}

export function setResult(
  state: EngineState,
  index: number,
  result: StepResult
): EngineState {
  const results = state.results.map((item, at) =>
    at === index ? result : item
  );
  return { ...state, results };
}

export function addEvent(state: EngineState, event: TxEvent): EngineState {
  return { ...state, events: [...state.events, event] };
}

export function bumpTick(state: EngineState): EngineState {
  return { ...state, tick: state.tick + 1 };
}

/** Writes a new version, or replaces this session's own uncommitted head. */
export function writeVersion(
  state: EngineState,
  table: string,
  key: Key,
  session: string,
  values: Row
): { state: EngineState; versionId: string } {
  const record = findRecord(state, table, key);
  const head = record?.versions[record.versions.length - 1];
  if (record && head && head.creator === session) {
    const versions = [...record.versions.slice(0, -1), { ...head, values }];
    return {
      state: replaceRecord(state, { ...record, versions }),
      versionId: head.id,
    };
  }
  const versionSeq = state.versionSeq + 1;
  const version = { id: `v${versionSeq}`, values, creator: session };
  const next = record
    ? replaceRecord(state, {
        ...record,
        versions: [...record.versions, version],
      })
    : {
        ...state,
        records: [...state.records, { table, key, versions: [version] }],
      };
  return { state: { ...next, versionSeq }, versionId: version.id };
}

function replaceRecord(state: EngineState, record: RowRecord): EngineState {
  return {
    ...state,
    records: state.records.map(item =>
      item.table === record.table && item.key === record.key ? record : item
    ),
  };
}

export function rememberRead(
  state: EngineState,
  session: string,
  table: string,
  rows: readonly ReadRow[]
): EngineState {
  const tx = state.txs[session];
  const updates = Object.fromEntries(
    rows
      .filter(row => row.values !== null && row.versionId !== null)
      .map(row => [
        rowRef(table, row.key),
        { versionId: row.versionId as string, values: row.values as Row },
      ])
  );
  return setTx(state, session, {
    lastReads: { ...tx.lastReads, ...updates },
  });
}

export function addRead(
  state: EngineState,
  read: Omit<ReadRecord, "tick">
): EngineState {
  return { ...state, reads: [...state.reads, { ...read, tick: state.tick }] };
}

export function addWrite(
  state: EngineState,
  write: Omit<WriteRecord, "tick">
): EngineState {
  return {
    ...state,
    writes: [...state.writes, { ...write, tick: state.tick }],
  };
}

/** Rows of `table` as `reader` sees them under `mode`, in key order. */
export function readRows(
  state: EngineState,
  table: string,
  reader: string,
  mode: ReadMode
): readonly ReadRow[] {
  return tableRecords(state, table).map(record => {
    const version = visibleVersion(record, reader, mode, state.txs);
    return {
      key: record.key,
      versionId: version?.id ?? null,
      values: version?.values ?? null,
    };
  });
}

export type AcquireResult =
  | { readonly kind: "granted"; readonly state: EngineState }
  | {
      readonly kind: "wait";
      readonly state: EngineState;
      readonly holders: readonly string[];
      readonly text: string;
    };

/**
 * Takes `requests` in order. Stops at the first one another session blocks
 * and leaves a waiting lock for it; locks already granted stay held.
 * Insert intention locks are only kept when the session had to wait for one,
 * like `performance_schema.data_locks` shows them.
 */
export function acquireLocks(
  state: EngineState,
  session: string,
  table: string,
  requests: readonly LockRequest[],
  waitedBefore: readonly Lock[]
): AcquireResult {
  let current = state;
  for (const request of requests) {
    const own = current.locks.filter(lock => lock.session === session);
    if (own.some(lock => covers(lock, table, request))) continue;
    const blockers = blockersOf(current, session, table, request);
    const lock: Lock = { session, table, ...request, waiting: false };
    if (blockers.length > 0) {
      const holders = [...new Set(blockers.map(item => item.session))];
      const entries = indexEntries(
        tableDef(current, table),
        request.index,
        current.records,
        current.txs
      );
      const text = `${holders.join(", ")}의 락 때문에 ${describeLock(lock, entries)} 대기`;
      return {
        kind: "wait",
        state: {
          ...current,
          locks: [...current.locks, { ...lock, waiting: true }],
        },
        holders,
        text,
      };
    }
    const keep =
      request.kind !== "insert-intention" ||
      waitedBefore.some(
        item =>
          item.index === request.index &&
          item.kind === request.kind &&
          samePos(item.pos, request.pos)
      );
    if (keep) current = { ...current, locks: [...current.locks, lock] };
  }
  return { kind: "granted", state: current };
}

/**
 * Locks `request` must wait for: granted locks of others, and waiting locks
 * of sessions that started waiting earlier (InnoDB and PostgreSQL queue lock
 * requests, so a newcomer does not jump ahead of a waiting writer).
 */
export function blockersOf(
  state: EngineState,
  session: string,
  table: string,
  request: LockRequest
): readonly Lock[] {
  const since = state.txs[session].waitingSince ?? Number.POSITIVE_INFINITY;
  return state.locks.filter(lock => {
    if (!lock.waiting) return conflicts(session, table, request, lock);
    const ahead = (state.txs[lock.session].waitingSince ?? 0) < since;
    return ahead && conflicts(session, table, request, lock, true);
  });
}

export function releaseLocks(state: EngineState, session: string): EngineState {
  return {
    ...state,
    locks: state.locks.filter(lock => lock.session !== session),
  };
}

export function isFinished(status: TxStatus): boolean {
  return (
    status === "committed" || status === "rolledback" || status === "aborted"
  );
}
