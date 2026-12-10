/**
 * Turns the engine state after a step into what the stepper draws.
 */
import { checkInvariant, detectAnomalies } from "./anomalies";
import {
  comparePos,
  describeLock,
  indexEntries,
  posLabel,
  PRIMARY,
} from "./innodbLocks";
import {
  isCommitted,
  isRolledBack,
  visibleVersion,
  type ReadMode,
} from "./mvcc";
import { mysqlViewMode } from "./mysqlExec";
import type { RwEdge } from "./pgSsi";
import {
  isFinished,
  tableRecords,
  type EngineState,
  type TxRecord,
} from "./txState";
import type {
  Anomaly,
  IndexPos,
  InvariantResult,
  Key,
  Lock,
  Row,
  StepResult,
  TableDef,
  TxEvent,
  TxStatus,
} from "./txTypes";
import { displayValue } from "./txValues";

export type VersionState = "committed" | "uncommitted" | "rolledback";

export type VersionView = {
  readonly id: string;
  readonly values: Row | null;
  readonly creator: string;
  readonly state: VersionState;
  /** Active sessions whose plain SELECT would return this version now. */
  readonly seenBy: readonly string[];
};

export type RowView = {
  readonly key: Key;
  /** Newest first. */
  readonly versions: readonly VersionView[];
};

export type TableView = {
  readonly name: string;
  readonly key: string;
  readonly columns: readonly string[];
  readonly rows: readonly RowView[];
};

export type SessionView = {
  readonly id: string;
  readonly label?: string;
  readonly status: TxStatus;
  readonly view: string;
  readonly waitText: string | null;
  readonly error: string | null;
  readonly doomed: boolean;
};

export type LockLine = {
  readonly session: string;
  readonly text: string;
  readonly waiting: boolean;
};

export type IndexSlot = {
  readonly kind: "gap" | "record";
  readonly label: string;
  readonly locks: readonly LockLine[];
};

/** One InnoDB index drawn as gap, record, gap, ..., supremum. */
export type IndexLine = {
  readonly table: string;
  readonly index: string;
  readonly slots: readonly IndexSlot[];
};

export type TxFrame = {
  readonly label: string;
  readonly stepIndex: number | null;
  readonly summary: string;
  readonly results: readonly StepResult[];
  readonly sessions: readonly SessionView[];
  readonly tables: readonly TableView[];
  readonly locks: readonly LockLine[];
  readonly indexLines: readonly IndexLine[];
  readonly sireads: readonly LockLine[];
  readonly edges: readonly RwEdge[];
  readonly events: readonly TxEvent[];
  readonly anomalies: readonly Anomaly[];
  readonly invariant: InvariantResult | null;
};

function viewMode(state: EngineState, tx: TxRecord): ReadMode {
  if (state.dbms === "mysql") return mysqlViewMode(state, tx.id);
  const fixed =
    state.level === "REPEATABLE READ" || state.level === "SERIALIZABLE";
  if (fixed && tx.snapshotTick !== null) {
    return { kind: "snapshot", tick: tx.snapshotTick };
  }
  return { kind: "latest" };
}

function stepName(step: number | null): string {
  return step === null ? "" : `t${step + 1}`;
}

function viewText(state: EngineState, tx: TxRecord): string {
  const at = stepName(tx.snapshotStep);
  if (state.dbms === "postgres") {
    if (state.level === "REPEATABLE READ" || state.level === "SERIALIZABLE") {
      return at
        ? `스냅샷: ${at}에 잡은 것을 끝까지 씀`
        : "첫 문장에서 스냅샷을 잡음";
    }
    return "문장마다 새 스냅샷";
  }
  switch (state.level) {
    case "READ UNCOMMITTED":
      return "스냅샷 없음: 커밋 전 버전도 읽음";
    case "READ COMMITTED":
      return "일반 SELECT마다 새 read view";
    case "REPEATABLE READ":
      return at
        ? `read view: ${at}의 첫 일반 SELECT에서 만든 것을 씀`
        : "첫 일반 SELECT에서 read view를 만듦";
    case "SERIALIZABLE":
      return "일반 SELECT도 FOR SHARE 잠금 읽기";
  }
}

function sessionViews(state: EngineState): SessionView[] {
  return state.scenario.sessions.map(session => {
    const tx = state.txs[session.id];
    return {
      id: session.id,
      label: session.label,
      status: tx.status,
      view: viewText(state, tx),
      waitText: tx.status === "waiting" ? tx.waitText : null,
      error: tx.error,
      doomed: tx.doomed,
    };
  });
}

function versionState(creator: string, state: EngineState): VersionState {
  if (isRolledBack(creator, state.txs)) return "rolledback";
  return isCommitted(creator, state.txs) ? "committed" : "uncommitted";
}

function tableViews(state: EngineState): TableView[] {
  const watchers = Object.values(state.txs).filter(
    tx => tx.status === "active" || tx.status === "waiting"
  );
  return state.scenario.tables.map(table => ({
    name: table.name,
    key: table.key,
    columns: table.columns,
    rows: tableRecords(state, table.name).map(record => {
      const seen = new Map(
        watchers.map(tx => [
          tx.id,
          visibleVersion(record, tx.id, viewMode(state, tx), state.txs)?.id,
        ])
      );
      return {
        key: record.key,
        versions: record.versions
          .map(version => ({
            id: version.id,
            values: version.values,
            creator: version.creator,
            state: versionState(version.creator, state),
            seenBy: watchers
              .filter(tx => seen.get(tx.id) === version.id)
              .map(tx => tx.id),
          }))
          .reverse(),
      };
    }),
  }));
}

function entriesFor(state: EngineState, table: TableDef, index: string) {
  return indexEntries(table, index, state.records, state.txs);
}

function lockText(state: EngineState, lock: Lock): string {
  const table = state.scenario.tables.find(item => item.name === lock.table);
  if (!table) return lock.kind;
  if (state.dbms === "postgres") {
    const key = lock.pos.kind === "rec" ? displayValue(lock.pos.pk) : "";
    return `${lock.mode === "X" ? "행 쓰기" : "행 공유"} 락 ${lock.table}[${key}]`;
  }
  const where =
    lock.index === PRIMARY ? lock.table : `${lock.table}.${lock.index}`;
  return `${where}: ${describeLock(lock, entriesFor(state, table, lock.index))}`;
}

function lockLines(state: EngineState): LockLine[] {
  return state.locks.map(lock => ({
    session: lock.session,
    text: lockText(state, lock),
    waiting: lock.waiting,
  }));
}

function indexLines(state: EngineState): IndexLine[] {
  if (state.dbms !== "mysql") return [];
  const used = [
    ...new Set(state.locks.map(lock => `${lock.table}|${lock.index}`)),
  ];
  return used.flatMap(id => {
    const [tableName, index] = id.split("|");
    const table = state.scenario.tables.find(item => item.name === tableName);
    if (!table) return [];
    const entries = entriesFor(state, table, index);
    const locksAt = (pos: IndexPos, gapPart: boolean) =>
      state.locks
        .filter(
          lock =>
            lock.table === tableName &&
            lock.index === index &&
            comparePos(lock.pos, pos) === 0 &&
            (gapPart
              ? lock.kind !== "record"
              : lock.kind === "record" || lock.kind === "next-key")
        )
        .map(lock => ({
          session: lock.session,
          text: gapPart
            ? lock.kind === "insert-intention"
              ? "삽입 의도"
              : `${lock.mode} ${lock.kind === "next-key" ? "넥스트 키" : "갭"}`
            : `${lock.mode} ${lock.kind === "next-key" ? "넥스트 키" : "레코드"}`,
          waiting: lock.waiting,
        }));
    const slots: IndexSlot[] = [];
    let previous = "-∞";
    for (const pos of [...entries, { kind: "sup" } as const]) {
      const label = posLabel(pos, entries);
      slots.push({
        kind: "gap",
        label: `(${previous}, ${label})`,
        locks: locksAt(pos, true),
      });
      if (pos.kind === "rec") {
        slots.push({ kind: "record", label, locks: locksAt(pos, false) });
      }
      previous = label;
    }
    return [{ table: tableName, index, slots }];
  });
}

function sireadLines(state: EngineState): LockLine[] {
  if (state.dbms !== "postgres") return [];
  return state.sireads
    .filter(
      item =>
        !isFinished(state.txs[item.session].status) ||
        state.txs[item.session].status === "committed"
    )
    .map(item => {
      const { target } = item;
      const what =
        target.kind === "table"
          ? `테이블 ${item.table} 전체`
          : target.kind === "row"
            ? `${item.table}[${displayValue(target.key)}]`
            : `${item.table}.${target.column} ${displayValue(target.from)}~${displayValue(target.to)}`;
      return { session: item.session, text: `SIREAD ${what}`, waiting: false };
    });
}

export function buildFrame(
  state: EngineState,
  stepIndex: number | null
): TxFrame {
  const events = state.events;
  const summary =
    stepIndex === null
      ? "아직 아무 문장도 실행하지 않았습니다."
      : events.map(event => event.text).join(" · ");
  return {
    label: stepIndex === null ? "시작" : stepName(stepIndex),
    stepIndex,
    summary,
    results: state.results,
    sessions: sessionViews(state),
    tables: tableViews(state),
    locks: lockLines(state),
    indexLines: indexLines(state),
    sireads: sireadLines(state),
    edges: state.edges,
    events,
    anomalies: detectAnomalies(state),
    invariant: checkInvariant(state),
  };
}
