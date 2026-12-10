/**
 * Examples of "InnoDB 갭 락과 넥스트 키 락, 그리고 INSERT 데드락"
 * (innodb-gap-next-key-lock.mdx). MySQL only.
 */
import type { IsolationLevel, TableDef, TxScenario } from "../txTypes";
import { begin, between, byKey, commit, eq, insert, select } from "./builders";

const LEVELS: readonly IsolationLevel[] = ["REPEATABLE READ", "READ COMMITTED"];

const orders: TableDef = {
  name: "orders",
  key: "id",
  columns: ["id", "amount"],
  indexes: [{ column: "amount" }],
  rows: [
    { id: 1, amount: 10 },
    { id: 2, amount: 20 },
    { id: 3, amount: 30 },
  ],
};

const uniqueIds = (ids: readonly number[]): TableDef => ({
  name: "t",
  key: "id",
  columns: ["id"],
  rows: ids.map(id => ({ id })),
});

const ALL_COLUMNS = ["id", "amount"];

export const rangePhantom: TxScenario = {
  id: "range-phantom",
  label: "1절 범위 잠금 읽기와 팬텀",
  summary:
    "T1이 amount 10~30을 FOR UPDATE로 두 번 읽는 사이 T2가 amount 15를 넣으려 합니다. 갭까지 잠그면 INSERT가 기다리고, 레코드만 잠그면 15가 끼어듭니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [orders],
  steps: [
    begin("T1"),
    select("T1", "orders", ALL_COLUMNS, between("amount", 10, 30), {
      lock: "update",
    }),
    begin("T2"),
    insert("T2", "orders", { id: 4, amount: 15 }),
    commit("T2"),
    select("T1", "orders", ALL_COLUMNS, between("amount", 10, 30), {
      lock: "update",
    }),
    commit("T1"),
  ],
  dbms: ["mysql"],
  level: "REPEATABLE READ",
  levels: LEVELS,
};

export const nonUniqueEquality: TxScenario = {
  id: "non-unique-equality",
  label: "3절 경우 2: 논유니크 인덱스 등치",
  summary:
    "T1이 amount = 20을 잠급니다. 넥스트 키 락 (10, 20]과 갭 락 (20, 30) 때문에 15와 25는 기다리고, 바깥 갭의 35는 바로 들어갑니다.",
  sessions: [{ id: "T1" }, { id: "T2" }, { id: "T3" }],
  tables: [orders],
  steps: [
    begin("T1"),
    select("T1", "orders", ALL_COLUMNS, eq("amount", 20), { lock: "update" }),
    begin("T2"),
    insert("T2", "orders", { id: 4, amount: 15 }),
    begin("T3"),
    insert("T3", "orders", { id: 5, amount: 35 }),
    insert("T3", "orders", { id: 6, amount: 25 }),
    commit("T1"),
    commit("T2"),
    commit("T3"),
  ],
  dbms: ["mysql"],
  level: "REPEATABLE READ",
  levels: LEVELS,
};

export const uniqueSearch: TxScenario = {
  id: "unique-search",
  label: "3절 경우 1과 3: 유니크 인덱스",
  summary:
    "있는 행 id = 20은 레코드만 잠가서 15가 들어갑니다. 없는 값 id = 25는 들어갈 갭 (20, 30)을 잠가서 22가 기다립니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [uniqueIds([10, 20, 30])],
  steps: [
    begin("T1"),
    select("T1", "t", ["id"], byKey(20), { lock: "update" }),
    begin("T2"),
    insert("T2", "t", { id: 15 }),
    select("T1", "t", ["id"], byKey(25), { lock: "update" }),
    insert("T2", "t", { id: 22 }),
    commit("T1"),
    commit("T2"),
  ],
  dbms: ["mysql"],
  level: "REPEATABLE READ",
  levels: LEVELS,
};

export const insertDeadlock: TxScenario = {
  id: "insert-deadlock",
  label: "5절 없으면 넣기 데드락",
  summary:
    "id 7이 없는지 FOR UPDATE로 확인하고 없으면 넣습니다. 두 세션 모두 갭 (3, 10)에 갭 락을 잡은 뒤 INSERT하면 서로의 갭 락을 기다립니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [uniqueIds([3, 10])],
  steps: [
    begin("T1"),
    select("T1", "t", ["id"], byKey(7), { lock: "update" }),
    begin("T2"),
    select("T2", "t", ["id"], byKey(7), { lock: "update" }),
    insert("T1", "t", { id: 7 }),
    insert("T2", "t", { id: 7 }),
    commit("T1"),
    commit("T2"),
  ],
  dbms: ["mysql"],
  level: "REPEATABLE READ",
  levels: LEVELS,
};
