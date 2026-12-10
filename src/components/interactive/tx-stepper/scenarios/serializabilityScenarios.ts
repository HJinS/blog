/**
 * Examples of "직렬 가능성, 2PL과 SSI는 어떻게 write skew를 막는가"
 * (serializability-2pl-ssi.mdx).
 */
import type { TxScenario } from "../txTypes";
import { begin, byKey, commit, select, update } from "./builders";
import { doctorsWriteSkew } from "./doctorScenarios";

export const onCall2pl = doctorsWriteSkew({
  id: "on-call-2pl",
  label: "4절 2PL (InnoDB SERIALIZABLE)",
  dbms: ["mysql", "postgres"],
  level: "SERIALIZABLE",
});

export const onCallSsi = doctorsWriteSkew({
  id: "on-call-ssi",
  label: "6절 SSI (PostgreSQL SERIALIZABLE)",
  dbms: ["postgres", "mysql"],
  level: "SERIALIZABLE",
});

export const ssiFalsePositive: TxScenario = {
  id: "ssi-false-positive",
  label: "7절 오탐",
  summary:
    "T1은 y를 읽고 w를, T2는 z를 읽고 y를 쓰고, T3는 z를 쓰고 먼저 커밋합니다. 직렬 순서 T1 -> T2 -> T3가 있지만 rw 간선 두 개가 이어져 SSI는 T2를 실패시킵니다.",
  sessions: [{ id: "T1" }, { id: "T2" }, { id: "T3" }],
  tables: [
    {
      name: "t",
      key: "k",
      columns: ["k", "v"],
      rows: [
        { k: "w", v: 0 },
        { k: "y", v: 0 },
        { k: "z", v: 0 },
      ],
    },
  ],
  steps: [
    begin("T1"),
    begin("T2"),
    begin("T3"),
    select("T1", "t", ["v"], byKey("y")),
    select("T2", "t", ["v"], byKey("z")),
    update("T3", "t", "v", 1, byKey("z")),
    commit("T3"),
    update("T2", "t", "v", 1, byKey("y")),
    update("T1", "t", "v", 1, byKey("w")),
    commit("T1"),
    commit("T2"),
  ],
  dbms: ["postgres", "mysql"],
  level: "SERIALIZABLE",
};
