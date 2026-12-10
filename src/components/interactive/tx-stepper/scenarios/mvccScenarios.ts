/**
 * Examples of "MVCC와 Snapshot Isolation, 그리고 write skew"
 * (mvcc-snapshot-isolation-write-skew.mdx).
 */
import type { TxScenario } from "../txTypes";
import { begin, byKey, commit, select, update } from "./builders";
import { doctorsForUpdate, doctorsWriteSkew } from "./doctorScenarios";

export const snapshotVersions: TxScenario = {
  id: "snapshot-versions",
  label: "3절 버전과 스냅샷",
  summary:
    "120이 잔액 100을 70으로 바꿉니다. 그 전에 시작한 110과 커밋 뒤에 시작한 130이 같은 행을 읽을 때 어느 버전을 보는지 봅니다.",
  sessions: [{ id: "T110" }, { id: "T120" }, { id: "T130" }],
  tables: [
    {
      name: "account",
      key: "id",
      columns: ["id", "balance"],
      rows: [{ id: 1, balance: 100 }],
    },
  ],
  steps: [
    begin("T110"),
    select("T110", "account", ["balance"], byKey(1)),
    begin("T120"),
    update("T120", "account", "balance", 70, byKey(1)),
    select("T110", "account", ["balance"], byKey(1)),
    commit("T120"),
    begin("T130"),
    select("T130", "account", ["balance"], byKey(1)),
    select("T110", "account", ["balance"], byKey(1)),
    commit("T110"),
    commit("T130"),
  ],
  dbms: ["postgres", "mysql"],
  level: "REPEATABLE READ",
};

export const onCallWriteSkew = doctorsWriteSkew({
  id: "on-call-write-skew",
  label: "5절 당직 의사 write skew",
  dbms: ["postgres", "mysql"],
  level: "REPEATABLE READ",
});

export const onCallForUpdate = doctorsForUpdate({
  id: "on-call-for-update",
  label: "6절 FOR UPDATE로 막기",
  dbms: ["postgres", "mysql"],
  level: "READ COMMITTED",
});
