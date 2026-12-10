/**
 * InnoDB record, gap, next-key and insert intention locks over a small index
 * model. Positions are index records (value, primary key) plus the supremum
 * after the last record, so a gap is "before this position".
 */
import { newestLiveVersion, type TxTable } from "./mvcc";
import type {
  Condition,
  IndexPos,
  IsolationLevel,
  Key,
  Lock,
  LockKind,
  LockMode,
  Row,
  RowRecord,
  TableDef,
  Where,
} from "./txTypes";
import { compareValues, displayValue, matchesFilter } from "./txValues";

export const PRIMARY = "PRIMARY";
export const SUPREMUM: IndexPos = { kind: "sup" };

export type LockRequest = {
  readonly index: string;
  readonly pos: IndexPos;
  readonly mode: LockMode;
  readonly kind: LockKind;
};

export type LockPlan = {
  readonly requests: readonly LockRequest[];
};

/** Values of the newest live version; a row that only has a rolled-back insert is gone. */
export function liveValues(record: RowRecord, txs: TxTable): Row | null {
  return newestLiveVersion(record, txs)?.values ?? null;
}

export function comparePos(a: IndexPos, b: IndexPos): number {
  if (a.kind === "sup") return b.kind === "sup" ? 0 : 1;
  if (b.kind === "sup") return -1;
  return compareValues(a.value, b.value) || compareValues(a.pk, b.pk);
}

export function samePos(a: IndexPos, b: IndexPos): boolean {
  return comparePos(a, b) === 0;
}

function recordPos(index: string, row: Row, key: Key) {
  const value = index === PRIMARY ? key : (row[index] ?? null);
  return { kind: "rec", value, pk: key } as const;
}

/** Records of `index` in key order. Uncommitted inserts are records too. */
export function indexEntries(
  table: TableDef,
  index: string,
  records: readonly RowRecord[],
  txs: TxTable
): IndexPos[] {
  return records
    .filter(record => record.table === table.name)
    .flatMap(record => {
      const values = liveValues(record, txs);
      return values ? [recordPos(index, values, record.key)] : [];
    })
    .sort(comparePos);
}

/** First position strictly after `pos`, or the supremum. */
export function nextPos(entries: readonly IndexPos[], pos: IndexPos) {
  return entries.find(entry => comparePos(entry, pos) > 0) ?? SUPREMUM;
}

function hasRecordPart(kind: LockKind, pos: IndexPos): boolean {
  return pos.kind === "rec" && (kind === "record" || kind === "next-key");
}

function hasGapPart(kind: LockKind): boolean {
  return kind === "gap" || kind === "next-key";
}

/**
 * Whether `request` by `session` must wait for `held`. Gap locks never wait
 * and never block each other; they only block insert intention locks.
 * A waiting `held` lock counts only with `queued` (it is ahead in the queue).
 */
export function conflicts(
  session: string,
  table: string,
  request: LockRequest,
  held: Lock,
  queued = false
): boolean {
  if (held.session === session || (held.waiting && !queued)) return false;
  if (held.table !== table || held.index !== request.index) return false;
  if (!samePos(held.pos, request.pos)) return false;
  if (request.kind === "insert-intention") return hasGapPart(held.kind);
  if (!hasRecordPart(request.kind, request.pos)) return false;
  if (!hasRecordPart(held.kind, held.pos)) return false;
  return !(request.mode === "S" && held.mode === "S");
}

/** Whether `held` (granted, same session) already gives what `request` asks. */
export function covers(held: Lock, table: string, request: LockRequest) {
  if (held.waiting || held.table !== table) return false;
  if (held.index !== request.index || !samePos(held.pos, request.pos)) {
    return false;
  }
  if (request.kind === "insert-intention") {
    return held.kind === "insert-intention";
  }
  const strongEnough = held.mode === "X" || request.mode === "S";
  switch (request.kind) {
    case "gap":
      return hasGapPart(held.kind);
    case "record":
      return hasRecordPart(held.kind, held.pos) && strongEnough;
    case "next-key":
      return held.kind === "next-key" && strongEnough;
  }
}

type Access =
  | { readonly kind: "unique"; readonly index: string; readonly value: Key }
  | {
      readonly kind: "range";
      readonly index: string;
      readonly from: Key;
      readonly to: Key;
      readonly equality: boolean;
    }
  | { readonly kind: "scan" };

function indexOf(table: TableDef, column: string) {
  if (column === table.key) return { index: PRIMARY, unique: true };
  const found = table.indexes?.find(index => index.column === column);
  return found ? { index: found.column, unique: found.unique ?? false } : null;
}

/** Which index a statement uses for `where`. */
export function accessPath(table: TableDef, where: Where): Access {
  if (where.kind === "key") {
    return { kind: "unique", index: PRIMARY, value: where.value };
  }
  if (where.kind === "all") return { kind: "scan" };
  const found = indexOf(table, where.column);
  if (!found) return { kind: "scan" };
  if (where.kind === "eq") {
    if (found.unique) {
      return { kind: "unique", index: found.index, value: asKey(where.value) };
    }
    const value = asKey(where.value);
    return {
      kind: "range",
      index: found.index,
      from: value,
      to: value,
      equality: true,
    };
  }
  return {
    kind: "range",
    index: found.index,
    from: asKey(where.from),
    to: asKey(where.to),
    equality: false,
  };
}

function asKey(value: unknown): Key {
  return typeof value === "number" ? value : String(value);
}

function usesGapLocks(level: IsolationLevel): boolean {
  return level === "REPEATABLE READ" || level === "SERIALIZABLE";
}

type PlanInput = {
  readonly table: TableDef;
  readonly where: Where;
  readonly also: Condition | undefined;
  readonly mode: LockMode;
  readonly level: IsolationLevel;
  readonly records: readonly RowRecord[];
  readonly txs: TxTable;
};

function rowMatches(input: PlanInput, pos: IndexPos): boolean {
  if (pos.kind === "sup") return false;
  const record = input.records.find(
    item => item.table === input.table.name && item.key === pos.pk
  );
  const values = record ? liveValues(record, input.txs) : null;
  return values
    ? matchesFilter(values, input.where, input.also, input.table.key)
    : false;
}

/** Locks taken on `pos`, plus the clustered record when `pos` is secondary. */
function lockWithPrimary(
  index: string,
  pos: IndexPos,
  kind: LockKind,
  mode: LockMode
): LockRequest[] {
  const own: LockRequest = { index, pos, mode, kind };
  if (index === PRIMARY || pos.kind === "sup") return [own];
  const primary: IndexPos = { kind: "rec", value: pos.pk, pk: pos.pk };
  return [own, { index: PRIMARY, pos: primary, mode, kind: "record" }];
}

/**
 * Locks a locking read, UPDATE or DELETE asks for, following "Locks Set by
 * Different SQL Statements in InnoDB": a unique search that finds its row
 * locks only that record, a search that finds nothing locks the gap, and
 * other scans take next-key locks on every scanned record (READ COMMITTED
 * and READ UNCOMMITTED: record locks on matching rows only).
 */
export function planLockingRead(input: PlanInput): LockPlan {
  const access = accessPath(input.table, input.where);
  const gaps = usesGapLocks(input.level);
  const index = access.kind === "scan" ? PRIMARY : access.index;
  const entries = indexEntries(input.table, index, input.records, input.txs);
  const { mode } = input;

  if (access.kind === "unique") {
    const found = entries.find(
      entry =>
        entry.kind === "rec" && compareValues(entry.value, access.value) === 0
    );
    if (found)
      return { requests: lockWithPrimary(index, found, "record", mode) };
    if (!gaps) return { requests: [] };
    const probe: IndexPos = {
      kind: "rec",
      value: access.value,
      pk: access.value,
    };
    const next =
      entries.find(entry => comparePos(entry, probe) > 0) ?? SUPREMUM;
    return { requests: [{ index, pos: next, mode, kind: "gap" }] };
  }

  if (access.kind === "range") {
    const inRange = entries.filter(
      entry =>
        entry.kind === "rec" &&
        compareValues(entry.value, access.from) >= 0 &&
        compareValues(entry.value, access.to) <= 0
    );
    if (!gaps) {
      return {
        requests: inRange
          .filter(entry => rowMatches(input, entry))
          .flatMap(entry => lockWithPrimary(index, entry, "record", mode)),
      };
    }
    const after =
      entries.find(
        entry =>
          entry.kind === "rec" && compareValues(entry.value, access.to) > 0
      ) ?? SUPREMUM;
    const stopKind: LockKind = access.equality ? "gap" : "next-key";
    return {
      requests: [
        ...inRange.flatMap(entry =>
          lockWithPrimary(index, entry, "next-key", mode)
        ),
        { index, pos: after, mode, kind: stopKind },
      ],
    };
  }

  if (!gaps) {
    return {
      requests: entries
        .filter(entry => rowMatches(input, entry))
        .map(entry => ({ index, pos: entry, mode, kind: "record" as const })),
    };
  }
  return {
    requests: [...entries, SUPREMUM].map(entry => ({
      index,
      pos: entry,
      mode,
      kind: "next-key" as const,
    })),
  };
}

/** Insert intention locks of an INSERT: the gap the new key goes into, per index. */
export function planInsert(
  table: TableDef,
  row: Row,
  records: readonly RowRecord[],
  txs: TxTable
): LockPlan {
  const key = asKey(row[table.key]);
  const indexes = [PRIMARY, ...(table.indexes ?? []).map(item => item.column)];
  return {
    requests: indexes.map(index => {
      const entries = indexEntries(table, index, records, txs);
      const pos = recordPos(index, row, key);
      return {
        index,
        pos: nextPos(entries, pos),
        mode: "X" as const,
        kind: "insert-intention" as const,
      };
    }),
  };
}

/**
 * Label of an index position. A value that appears more than once gets the
 * primary key too, e.g. "1(#2)", because secondary records are ordered by
 * (value, primary key).
 */
export function posLabel(pos: IndexPos, entries: readonly IndexPos[]): string {
  if (pos.kind === "sup") return "+∞";
  const value = pos.value;
  const repeated =
    entries.filter(
      entry => entry.kind === "rec" && compareValues(entry.value, value) === 0
    ).length > 1;
  return repeated
    ? `${displayValue(value)}(#${displayValue(pos.pk)})`
    : displayValue(value);
}

function previousLabel(entries: readonly IndexPos[], pos: IndexPos): string {
  const before = entries.filter(entry => comparePos(entry, pos) < 0);
  const last = before[before.length - 1];
  return last ? posLabel(last, entries) : "-∞";
}

/** e.g. "X 넥스트 키 (10, 20]", "갭 (3, 10)", "X 레코드 [20]". */
export function describeLock(lock: Lock, entries: readonly IndexPos[]): string {
  const low = previousLabel(entries, lock.pos);
  const high = posLabel(lock.pos, entries);
  const gap = `(${low}, ${high})`;
  switch (lock.kind) {
    case "record":
      return `${lock.mode} 레코드 [${high}]`;
    case "gap":
      return `${lock.mode} 갭 ${gap}`;
    case "next-key":
      return lock.pos.kind === "sup"
        ? `${lock.mode} 넥스트 키 ${gap}`
        : `${lock.mode} 넥스트 키 (${low}, ${high}]`;
    case "insert-intention":
      return `삽입 의도 ${gap}`;
  }
}
