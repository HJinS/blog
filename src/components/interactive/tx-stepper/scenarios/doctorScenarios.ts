/**
 * The on-call doctors example shared by the MVCC post and the
 * serializability post: at least one doctor must stay on call.
 */
import type {
  Dbms,
  Invariant,
  IsolationLevel,
  TableDef,
  TxScenario,
} from "../txTypes";
import { allRows, begin, byKey, commit, select, update } from "./builders";

const doctors: TableDef = {
  name: "doctors",
  key: "name",
  columns: ["name", "on_call"],
  rows: [
    { name: "Alice", on_call: true },
    { name: "Bob", on_call: true },
  ],
};

const SESSIONS = [
  { id: "T1", label: "Alice" },
  { id: "T2", label: "Bob" },
];

const ON_CALL = { column: "on_call", op: "=", value: true } as const;
const GUARD = { minRows: 2, label: "당직 2명 이상" };

const atLeastOneOnCall: Invariant = {
  label: "당직 1명 이상",
  check: tables => {
    const onCall = (tables.get("doctors") ?? []).filter(
      row => row.on_call === true
    );
    const names = onCall.map(row => row.name).join(", ");
    return {
      ok: onCall.length >= 1,
      text: `당직 ${onCall.length}명${names ? ` (${names})` : ""}`,
    };
  },
};

const countOnCall = (session: string) =>
  select(session, "doctors", ["name"], allRows, { also: ON_CALL, count: true });

const goOffCall = (session: string, name: string) =>
  update(session, "doctors", "on_call", false, byKey(name), { guard: GUARD });

type Options = {
  readonly id: string;
  readonly label: string;
  readonly dbms: readonly Dbms[];
  readonly level: IsolationLevel;
};

/** Both count the doctors, then each takes their own row off call. */
export function doctorsWriteSkew(options: Options): TxScenario {
  return {
    ...options,
    summary:
      "Alice(T1)와 Bob(T2)이 각자 당직자 수를 세고, 2명 이상이면 자기 행을 휴가로 바꿉니다. 두 트랜잭션이 고친 행은 서로 다릅니다.",
    sessions: SESSIONS,
    tables: [doctors],
    steps: [
      begin("T1"),
      countOnCall("T1"),
      begin("T2"),
      countOnCall("T2"),
      goOffCall("T1", "Alice"),
      commit("T1"),
      goOffCall("T2", "Bob"),
      commit("T2"),
    ],
    invariant: atLeastOneOnCall,
  };
}

const lockOnCall = (session: string) =>
  select(session, "doctors", ["name"], allRows, {
    also: ON_CALL,
    lock: "update",
  });

/** Section 6 of the MVCC post: fetch the on-call rows with FOR UPDATE. */
export function doctorsForUpdate(options: Options): TxScenario {
  return {
    ...options,
    summary:
      "당직자 행을 FOR UPDATE로 가져와 애플리케이션에서 셉니다. 두 트랜잭션이 같은 행을 잠그려 하므로 한쪽이 기다립니다.",
    sessions: SESSIONS,
    tables: [doctors],
    steps: [
      begin("T1"),
      lockOnCall("T1"),
      begin("T2"),
      lockOnCall("T2"),
      goOffCall("T1", "Alice"),
      commit("T1"),
      goOffCall("T2", "Bob"),
      commit("T2"),
    ],
    invariant: atLeastOneOnCall,
  };
}
