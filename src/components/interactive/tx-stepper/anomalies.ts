/**
 * Finds the anomalies of a run from its read and write history, using the
 * definitions of Berenson et al. (1995): dirty read (P1), non-repeatable
 * read (P2), phantom (P3), lost update (P4) and write skew (A5B).
 */
import { isCommitted, isRolledBack, visibleVersion } from "./mvcc";
import type { EngineState, ReadRecord, ReadRow, WriteRecord } from "./txState";
import { tableRecords } from "./txState";
import type { Anomaly, InvariantResult, Key, Row } from "./txTypes";
import { displayValue, rowRef } from "./txValues";

const OBSERVER = "__observer__";

function writtenBetween(
  writes: readonly WriteRecord[],
  session: string,
  table: string,
  from: number,
  to: number
): readonly WriteRecord[] {
  return writes.filter(
    write =>
      write.session === session &&
      write.table === table &&
      write.tick > from &&
      write.tick < to
  );
}

function keyColumn(state: EngineState, table: string): string {
  return state.scenario.tables.find(item => item.name === table)?.key ?? "id";
}

/** e.g. "stock 9" for one row, "2행" for more. */
function valuesText(
  state: EngineState,
  table: string,
  rows: readonly ReadRow[]
): string {
  if (rows.length !== 1) return `${rows.length}행`;
  const key = keyColumn(state, table);
  return Object.entries(rows[0].values ?? {})
    .filter(([column]) => column !== key)
    .map(([column, value]) => `${column} ${displayValue(value)}`)
    .join(", ");
}

function changedColumns(before: Row | null, after: Row | null, key: string) {
  return Object.keys({ ...before, ...after })
    .filter(column => column !== key)
    .filter(column => before?.[column] !== after?.[column])
    .map(
      column =>
        `${column} ${displayValue(before?.[column] ?? null)} -> ${displayValue(after?.[column] ?? null)}`
    )
    .join(", ");
}

function dirtyReads(state: EngineState): Anomaly[] {
  return state.reads.flatMap(read =>
    read.dirtyFrom.map(writer => {
      const gone = isRolledBack(writer, state.txs)
        ? ` · ${writer} 롤백으로 그 값은 확정된 적이 없음`
        : "";
      return {
        kind: "dirty-read" as const,
        text: `${read.session}에서 ${writer}의 커밋 전 값(${valuesText(state, read.table, read.matched)})을 읽음${gone}`,
      };
    })
  );
}

function sameValues(a: Row | null, b: Row | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function repeatAnomaly(
  state: EngineState,
  first: ReadRecord,
  second: ReadRecord
): Anomaly | null {
  const own = writtenBetween(
    state.writes,
    first.session,
    first.table,
    first.tick,
    second.tick
  );
  if (own.length > 0) return null;
  const keysA = first.matched.map(row => String(row.key)).sort();
  const keysB = second.matched.map(row => String(row.key)).sort();
  if (keysA.join("|") !== keysB.join("|")) {
    return {
      kind: "phantom",
      text: `${first.session}에서 같은 조건을 다시 읽자 행 수가 바뀜 (${keysA.length} -> ${keysB.length})`,
    };
  }
  const changed = first.matched.find(row => {
    const again = second.matched.find(item => item.key === row.key);
    return again && !sameValues(row.values, again.values);
  });
  if (!changed) return null;
  const again = second.matched.find(item => item.key === changed.key);
  const diff = changedColumns(
    changed.values,
    again?.values ?? null,
    keyColumn(state, first.table)
  );
  return {
    kind: "non-repeatable-read",
    text: `${first.session}에서 같은 행을 다시 읽자 값이 바뀜 (${diff})`,
  };
}

function repeatedReads(state: EngineState): Anomaly[] {
  const found: Anomaly[] = [];
  state.reads.forEach((read, index) => {
    const earlier = state.reads
      .slice(0, index)
      .filter(
        item =>
          item.session === read.session && item.signature === read.signature
      );
    const previous = earlier[earlier.length - 1];
    if (!previous) return;
    const anomaly = repeatAnomaly(state, previous, read);
    if (anomaly) found.push(anomaly);
  });
  return found;
}

function lostUpdates(state: EngineState): Anomaly[] {
  return state.writes.flatMap(write => {
    if (write.source !== "read" && write.source !== "literal") return [];
    if (write.readVersionId === null) return [];
    if (write.baseVersionId === write.readVersionId) return [];
    const overwritten = write.baseCreator;
    if (!overwritten || overwritten === write.session) return [];
    if (overwritten === "init") return [];
    if (!isCommitted(overwritten, state.txs)) return [];
    if (!isCommitted(write.session, state.txs)) return [];
    return [
      {
        kind: "lost-update" as const,
        text: `${write.session}의 쓰기가 ${overwritten}의 커밋된 변경을 덮어씀 (${write.session}의 계산은 그 변경 전에 읽은 값 기준)`,
      },
    ];
  });
}

function versionOrder(
  state: EngineState,
  table: string,
  key: Key,
  id: string | null
) {
  if (id === null) return -1;
  const record = tableRecords(state, table).find(item => item.key === key);
  return record ? record.versions.findIndex(version => version.id === id) : -1;
}

/** `reader` read a row that `writer` later changed without seeing the change. */
function antiDependsOn(state: EngineState, reader: string, writer: string) {
  const writes = state.writes.filter(write => write.session === writer);
  return state.reads
    .filter(read => read.session === reader)
    .some(read =>
      read.rows.some(row =>
        writes.some(
          write =>
            write.table === read.table &&
            write.key === row.key &&
            versionOrder(state, write.table, write.key, write.newVersionId) >
              versionOrder(state, read.table, row.key, row.versionId)
        )
      )
    );
}

function writeSkews(state: EngineState): Anomaly[] {
  const committed = Object.values(state.txs)
    .filter(tx => tx.status === "committed")
    .map(tx => tx.id);
  const keysOf = (session: string) =>
    new Set(
      state.writes
        .filter(write => write.session === session)
        .map(write => rowRef(write.table, write.key))
    );
  const found: Anomaly[] = [];
  committed.forEach((a, index) => {
    committed.slice(index + 1).forEach(b => {
      const keysA = keysOf(a);
      const keysB = keysOf(b);
      if (keysA.size === 0 || keysB.size === 0) return;
      if ([...keysA].some(key => keysB.has(key))) return;
      if (!antiDependsOn(state, a, b) || !antiDependsOn(state, b, a)) return;
      found.push({
        kind: "write-skew",
        text: `${a}, ${b} 모두 상대가 바꾼 행을 바뀌기 전 값으로 읽고 서로 다른 행을 써서 커밋함 (rw ${a} -> ${b}, ${b} -> ${a})`,
      });
    });
  });
  return found;
}

export function detectAnomalies(state: EngineState): readonly Anomaly[] {
  const all = [
    ...dirtyReads(state),
    ...repeatedReads(state),
    ...lostUpdates(state),
    ...writeSkews(state),
  ];
  const seen = new Set<string>();
  return all.filter(item => {
    const id = `${item.kind}|${item.text}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Committed rows of every table, as a session starting now would read them. */
export function committedTables(
  state: EngineState
): ReadonlyMap<string, readonly Row[]> {
  return new Map(
    state.scenario.tables.map(table => [
      table.name,
      tableRecords(state, table.name).flatMap(record => {
        const version = visibleVersion(
          record,
          OBSERVER,
          { kind: "latest" },
          state.txs
        );
        return version?.values ? [version.values] : [];
      }),
    ])
  );
}

export function checkInvariant(state: EngineState): InvariantResult | null {
  const invariant = state.scenario.invariant;
  if (!invariant) return null;
  const committed = new Set(
    Object.values(state.txs)
      .filter(tx => tx.status === "committed")
      .map(tx => tx.id)
  );
  return invariant.check(committedTables(state), committed);
}
