/**
 * Replays a scenario statement by statement. A statement that has to wait
 * for a lock blocks its session; the session's later statements queue up
 * behind it and run when the lock is released. Deadlocks are found on the
 * wait-for graph and the most recent waiter in the cycle is rolled back.
 */
import { detectAnomalies, checkInvariant } from "./anomalies";
import { mysqlInsert, mysqlSelect, mysqlUpdate } from "./mysqlExec";
import { isDangerousPivot } from "./pgSsi";
import {
  doomPivots,
  pgInsert,
  pgPrepare,
  pgSelect,
  pgUpdate,
  PG_SSI_FAILURE,
} from "./pgExec";
import { buildFrame, type TxFrame } from "./txFrames";
import {
  addEvent,
  blockersOf,
  bumpTick,
  initialState,
  isFinished,
  releaseLocks,
  setResult,
  setTx,
  stepOf,
  type EngineState,
} from "./txState";
import type { ExecOutcome } from "./txExec";
import type {
  Anomaly,
  Dbms,
  InvariantResult,
  IsolationLevel,
  Lock,
  TxScenario,
} from "./txTypes";
import { opSql } from "./txValues";

const PG_DEADLOCK = "ERROR: deadlock detected (40P01)";
const MYSQL_DEADLOCK =
  "ERROR 1213 (40001): Deadlock found when trying to get lock";
/** Safety net for the wake-up loop; scenarios are a few dozen statements. */
const MAX_SETTLE_ROUNDS = 200;

export type RunSummary = {
  readonly anomalies: readonly Anomaly[];
  readonly aborted: readonly { session: string; text: string }[];
  readonly invariant: InvariantResult | null;
};

export type TxRun = {
  readonly frames: readonly TxFrame[];
  readonly summary: RunSummary;
};

export function stepLabel(index: number): string {
  return `t${index + 1}`;
}

function sqlOf(state: EngineState, index: number): string {
  const step = stepOf(state, index);
  return step.sql ?? opSql(step.op, state.scenario.tables);
}

function abortTx(
  state: EngineState,
  session: string,
  index: number,
  text: string
): EngineState {
  const tx = state.txs[session];
  const skipped = tx.queue.filter(item => item !== index);
  const withResults = skipped.reduce(
    (current, item) =>
      setResult(current, item, {
        status: "skipped",
        text: "트랜잭션이 롤백되어 실행 안 됨",
      }),
    setResult(state, index, { status: "error", text })
  );
  const cleared = {
    ...releaseLocks(withResults, session),
    sireads: withResults.sireads.filter(item => item.session !== session),
  };
  const marked = setTx(cleared, session, {
    status: "aborted",
    error: text,
    queue: [],
    waitingSince: null,
    waitText: null,
  });
  return addEvent(marked, {
    source: session,
    text: `${text} -> ${session} 전체 롤백`,
    tone: "error",
  });
}

function commitTx(
  state: EngineState,
  session: string,
  index: number
): EngineState {
  if (
    state.dbms === "postgres" &&
    state.level === "SERIALIZABLE" &&
    isDangerousPivot(session, state.edges, state.txs)
  ) {
    return abortTx(state, session, index, PG_SSI_FAILURE);
  }
  const ticked = bumpTick(state);
  const committed = setTx(releaseLocks(ticked, session), session, {
    status: "committed",
    commitTick: ticked.tick,
    queue: [],
  });
  const withResult = setResult(committed, index, {
    status: "done",
    text: "커밋",
  });
  const logged = addEvent(withResult, {
    source: session,
    text: `${session} 커밋, 락 해제`,
    tone: "ok",
  });
  return state.dbms === "postgres" ? doomPivots(logged, session) : logged;
}

function rollbackTx(
  state: EngineState,
  session: string,
  index: number
): EngineState {
  const cleared = {
    ...releaseLocks(state, session),
    sireads: state.sireads.filter(item => item.session !== session),
  };
  const marked = setTx(cleared, session, { status: "rolledback", queue: [] });
  const withResult = setResult(marked, index, { status: "done", text: "롤백" });
  return addEvent(withResult, {
    source: session,
    text: `${session} 롤백, 만든 버전 취소`,
    tone: "warn",
  });
}

function execute(
  state: EngineState,
  session: string,
  index: number,
  waitedBefore: readonly Lock[]
): ExecOutcome {
  const { op } = stepOf(state, index);
  const pg = state.dbms === "postgres";
  const prepared = pg ? pgPrepare(state, session) : state;
  switch (op.kind) {
    case "select":
      return pg
        ? pgSelect(prepared, session, index, op, waitedBefore)
        : mysqlSelect(prepared, session, index, op, waitedBefore);
    case "update":
      return pg
        ? pgUpdate(prepared, session, index, op, waitedBefore)
        : mysqlUpdate(prepared, session, index, op, waitedBefore);
    case "insert":
      return pg
        ? pgInsert(prepared, session, index, op, waitedBefore)
        : mysqlInsert(prepared, session, index, op, waitedBefore);
    default:
      throw new Error(`not a data statement: ${op.kind}`);
  }
}

function applyOutcome(
  before: EngineState,
  outcome: ExecOutcome,
  session: string,
  index: number
): EngineState {
  const wasWaiting = before.txs[session].status === "waiting";
  const snapshotTaken =
    before.txs[session].snapshotTick === null &&
    outcome.state.txs[session].snapshotTick !== null;
  const state = snapshotTaken
    ? setTx(outcome.state, session, { snapshotStep: index })
    : outcome.state;
  const tx = state.txs[session];
  const sql = sqlOf(state, index);

  if (outcome.kind === "wait") {
    const queue = tx.queue[0] === index ? tx.queue : [index, ...tx.queue];
    const waiting = setTx(state, session, {
      status: "waiting",
      queue,
      waitingSince: tx.waitingSince ?? state.tick,
      waitText: outcome.text,
    });
    const withResult = setResult(waiting, index, {
      status: "waiting",
      text: `대기: ${outcome.text}`,
    });
    return addEvent(withResult, {
      source: session,
      text: `${sql} -> ${outcome.text}`,
      tone: "warn",
    });
  }

  if (outcome.kind === "error" && outcome.abort) {
    return abortTx(state, session, index, outcome.text);
  }

  const queue = tx.queue.filter(item => item !== index);
  const settled = setTx(state, session, {
    status: "active",
    queue,
    waitingSince: null,
    waitText: null,
  });
  const failed = outcome.kind === "error";
  const withResult = setResult(settled, index, {
    status: failed ? "error" : "done",
    text: outcome.text,
  });
  const prefix = wasWaiting ? "대기가 풀려 실행: " : "";
  return addEvent(withResult, {
    source: session,
    text: `${prefix}${sql} ${outcome.text}`,
    tone: failed ? "error" : "info",
  });
}

function runStatement(
  input: EngineState,
  index: number,
  waitedBefore: readonly Lock[]
): EngineState {
  const state = bumpTick(input);
  const { session, op } = stepOf(state, index);
  const tx = state.txs[session];
  if (tx.doomed && op.kind !== "rollback") {
    return abortTx(state, session, index, PG_SSI_FAILURE);
  }
  if (op.kind === "commit") return commitTx(state, session, index);
  if (op.kind === "rollback") return rollbackTx(state, session, index);
  const begun =
    tx.status === "idle" ? setTx(state, session, { status: "active" }) : state;
  if (op.kind === "begin") {
    const withResult = setResult(begun, index, { status: "done", text: "" });
    return addEvent(withResult, {
      source: session,
      text: `${session} 시작`,
      tone: "info",
    });
  }
  const blocked = guardBlocks(begun, index);
  if (blocked) return blocked;
  return applyOutcome(
    begun,
    execute(begun, session, index, waitedBefore),
    session,
    index
  );
}

/** Skips the statement when the application's check on the last read fails. */
function guardBlocks(state: EngineState, index: number): EngineState | null {
  const { session, guard } = stepOf(state, index);
  if (!guard) return null;
  const reads = state.reads.filter(read => read.session === session);
  const last = reads[reads.length - 1];
  const count = last?.matched.length ?? 0;
  if (count >= guard.minRows) return null;
  const text = `앱이 보내지 않음: 조건 '${guard.label}'인데 읽은 결과가 ${count}`;
  const queue = state.txs[session].queue.filter(item => item !== index);
  const settled = setTx(state, session, {
    status: "active",
    queue,
    waitingSince: null,
    waitText: null,
  });
  const withResult = setResult(settled, index, { status: "skipped", text });
  return addEvent(withResult, { source: session, text, tone: "info" });
}

function skipFinished(state: EngineState, index: number): EngineState {
  const { session, op } = stepOf(state, index);
  const status = state.txs[session].status;
  const text =
    op.kind === "commit" && state.dbms === "postgres"
      ? "ROLLBACK으로 처리 (이미 abort된 트랜잭션)"
      : status === "committed"
        ? "이미 커밋한 트랜잭션"
        : "이미 롤백된 트랜잭션이라 실행 안 됨";
  const withResult = setResult(state, index, { status: "skipped", text });
  return addEvent(withResult, { source: session, text, tone: "info" });
}

function submit(state: EngineState, index: number): EngineState {
  const { session } = stepOf(state, index);
  const tx = state.txs[session];
  if (isFinished(tx.status)) return skipFinished(state, index);
  if (tx.queue.length > 0) {
    const queued = setTx(state, session, { queue: [...tx.queue, index] });
    const withResult = setResult(queued, index, {
      status: "queued",
      text: "앞 문장이 대기 중이라 순서를 기다림",
    });
    return addEvent(withResult, {
      source: session,
      text: `${sqlOf(state, index)} -> 앞 문장이 끝나길 기다림`,
      tone: "info",
    });
  }
  return runStatement(state, index, []);
}

/** Sessions each waiting session waits for, from the lock table. */
function waitsFor(state: EngineState): ReadonlyMap<string, readonly string[]> {
  const entries = state.locks
    .filter(lock => lock.waiting)
    .map(lock => {
      const holders = blockersOf(state, lock.session, lock.table, lock).map(
        held => held.session
      );
      return [lock.session, holders] as const;
    });
  const map = new Map<string, string[]>();
  for (const [session, holders] of entries) {
    map.set(session, [...new Set([...(map.get(session) ?? []), ...holders])]);
  }
  return map;
}

function findCycle(graph: ReadonlyMap<string, readonly string[]>) {
  const visit = (node: string, path: readonly string[]): string[] | null => {
    if (path.includes(node)) return path.slice(path.indexOf(node));
    for (const next of graph.get(node) ?? []) {
      const cycle = visit(next, [...path, node]);
      if (cycle) return cycle;
    }
    return null;
  };
  for (const node of graph.keys()) {
    const cycle = visit(node, []);
    if (cycle) return cycle;
  }
  return null;
}

function resolveDeadlock(state: EngineState): EngineState {
  const cycle = findCycle(waitsFor(state));
  if (!cycle) return state;
  const victim = cycle.reduce((latest, session) =>
    (state.txs[session].waitingSince ?? 0) >
    (state.txs[latest].waitingSince ?? 0)
      ? session
      : latest
  );
  const text = state.dbms === "postgres" ? PG_DEADLOCK : MYSQL_DEADLOCK;
  const logged = addEvent(state, {
    source: state.dbms === "postgres" ? "PostgreSQL" : "InnoDB",
    text: `교착 상태: ${[...cycle, cycle[0]].join(" -> ")}. 희생자 ${victim}`,
    tone: "error",
  });
  return abortTx(logged, victim, state.txs[victim].queue[0], text);
}

/** Retries the oldest waiter that can now go on, then runs its queue. */
function wakeOnce(state: EngineState): EngineState {
  const waiting = Object.values(state.txs)
    .filter(tx => tx.status === "waiting")
    .sort((a, b) => (a.waitingSince ?? 0) - (b.waitingSince ?? 0));
  for (const tx of waiting) {
    const waitedBefore = state.locks.filter(
      lock => lock.session === tx.id && lock.waiting
    );
    const cleared = {
      ...state,
      locks: state.locks.filter(
        lock => !(lock.session === tx.id && lock.waiting)
      ),
    };
    const next = runStatement(cleared, tx.queue[0], waitedBefore);
    if (next.txs[tx.id].status === "waiting") continue;
    return drainQueue(next, tx.id);
  }
  return state;
}

function drainQueue(state: EngineState, session: string): EngineState {
  let current = state;
  while (
    current.txs[session].status === "active" &&
    current.txs[session].queue.length > 0
  ) {
    current = runStatement(current, current.txs[session].queue[0], []);
  }
  return current;
}

function settle(state: EngineState): EngineState {
  let current = state;
  for (let round = 0; round < MAX_SETTLE_ROUNDS; round++) {
    const resolved = resolveDeadlock(current);
    const next = wakeOnce(resolved);
    if (next === resolved && resolved === current) return current;
    current = next;
  }
  return current;
}

export function runScenario(
  scenario: TxScenario,
  dbms: Dbms,
  level: IsolationLevel
): TxRun {
  let state = initialState(scenario, dbms, level);
  const frames: TxFrame[] = [buildFrame(state, null)];
  scenario.steps.forEach((_, index) => {
    state = settle(submit({ ...state, events: [] }, index));
    frames.push(buildFrame(state, index));
  });
  const invariant = checkInvariant(state);
  const aborted = Object.values(state.txs)
    .filter(tx => tx.status === "aborted")
    .map(tx => ({ session: tx.id, text: tx.error ?? "" }));
  return {
    frames,
    summary: { anomalies: detectAnomalies(state), aborted, invariant },
  };
}
