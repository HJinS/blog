import { describe, expect, test } from "vitest";
import { runScenario, type TxRun } from "./txEngine";
import { TX_SCENARIOS, type TxScenarioId } from "./txScenarios";
import type { Dbms, IsolationLevel } from "./txTypes";

function run(id: TxScenarioId, dbms: Dbms, level: IsolationLevel): TxRun {
  return runScenario(TX_SCENARIOS[id], dbms, level);
}

function outcome(id: TxScenarioId, dbms: Dbms, level: IsolationLevel) {
  const { summary } = run(id, dbms, level);
  return {
    anomalies: summary.anomalies.map(item => item.kind),
    aborted: summary.aborted.map(item => item.session),
    invariant: summary.invariant?.ok ?? null,
  };
}

/** Result text of step `t` (1-based, like the post's timelines) after step `after`. */
function resultAt(result: TxRun, after: number, t: number) {
  return result.frames[after].results[t - 1];
}

describe("isolation-levels post", () => {
  test("dirty read only under MySQL READ UNCOMMITTED", () => {
    expect(
      outcome("dirty-read", "mysql", "READ UNCOMMITTED").anomalies
    ).toEqual(["dirty-read"]);
    expect(
      outcome("dirty-read", "postgres", "READ UNCOMMITTED").anomalies
    ).toEqual([]);
    expect(outcome("dirty-read", "mysql", "READ COMMITTED").anomalies).toEqual(
      []
    );
  });

  test("non-repeatable read under READ COMMITTED, not under REPEATABLE READ", () => {
    for (const dbms of ["postgres", "mysql"] as const) {
      expect(
        outcome("non-repeatable-read", dbms, "READ COMMITTED").anomalies
      ).toEqual(["non-repeatable-read"]);
      expect(
        outcome("non-repeatable-read", dbms, "REPEATABLE READ").anomalies
      ).toEqual([]);
    }
  });

  test("MySQL SERIALIZABLE: the writer waits for the reader's shared lock", () => {
    const result = run("non-repeatable-read", "mysql", "SERIALIZABLE");
    expect(resultAt(result, 4, 4).status).toBe("waiting");
    expect(resultAt(result, 6, 6).text).toBe("-> 10");
  });

  test("phantom: REPEATABLE READ snapshots keep the count at 3", () => {
    expect(outcome("phantom", "postgres", "READ COMMITTED").anomalies).toEqual([
      "phantom",
    ]);
    expect(outcome("phantom", "postgres", "REPEATABLE READ").anomalies).toEqual(
      []
    );
    expect(outcome("phantom", "mysql", "REPEATABLE READ").anomalies).toEqual(
      []
    );
  });

  test("MySQL SERIALIZABLE blocks the insert with a gap lock", () => {
    const result = run("phantom", "mysql", "SERIALIZABLE");
    expect(resultAt(result, 4, 4).status).toBe("waiting");
    expect(resultAt(result, 4, 4).text).toContain("삽입 의도");
  });

  test("stock example (section 1, 5): who loses the update", () => {
    expect(outcome("lost-update", "postgres", "READ COMMITTED")).toEqual({
      anomalies: ["lost-update"],
      aborted: [],
      invariant: false,
    });
    expect(outcome("lost-update", "mysql", "REPEATABLE READ")).toEqual({
      anomalies: ["lost-update"],
      aborted: [],
      invariant: false,
    });
    const pg = run("lost-update", "postgres", "REPEATABLE READ");
    expect(pg.summary.aborted[0].text).toContain(
      "could not serialize access due to concurrent update"
    );
    expect(pg.summary.invariant?.ok).toBe(true);
  });

  test("FOR UPDATE: T2 waits and then reads 9 (RC) or fails (PostgreSQL RR)", () => {
    const rc = run("for-update", "postgres", "READ COMMITTED");
    expect(resultAt(rc, 4, 4).status).toBe("waiting");
    expect(resultAt(rc, 6, 4).text).toBe("-> 9");
    expect(rc.summary.invariant?.text).toContain("재고 8");
    expect(outcome("for-update", "mysql", "REPEATABLE READ").invariant).toBe(
      true
    );
    expect(
      outcome("for-update", "postgres", "REPEATABLE READ").aborted
    ).toEqual(["T2"]);
  });

  test("atomic UPDATE: READ COMMITTED re-checks the new row and writes 8", () => {
    const rc = run("atomic-update", "postgres", "READ COMMITTED");
    expect(resultAt(rc, 6, 4).text).toBe("1행 변경 (stock 9 -> 8)");
    expect(outcome("atomic-update", "mysql", "REPEATABLE READ").invariant).toBe(
      true
    );
    expect(
      outcome("atomic-update", "postgres", "REPEATABLE READ").aborted
    ).toEqual(["T2"]);
  });

  test("account write skew: snapshot isolation lets x + y go negative", () => {
    expect(
      outcome("account-write-skew", "postgres", "REPEATABLE READ")
    ).toEqual({ anomalies: ["write-skew"], aborted: [], invariant: false });
    expect(
      outcome("account-write-skew", "postgres", "SERIALIZABLE").aborted
    ).toEqual(["T2"]);
    expect(
      outcome("account-write-skew", "mysql", "SERIALIZABLE").aborted
    ).toEqual(["T2"]);
  });
});

describe("MVCC post", () => {
  test("section 3: 110 keeps reading 100 while 130 reads 70", () => {
    const result = run("snapshot-versions", "postgres", "REPEATABLE READ");
    const last = result.frames[result.frames.length - 1].results;
    expect(last[4].text).toBe("-> 100");
    expect(last[7].text).toBe("-> 70");
    expect(last[8].text).toBe("-> 100");
    const rc = run("snapshot-versions", "postgres", "READ COMMITTED");
    expect(rc.frames[9].results[8].text).toBe("-> 70");
  });

  test("version chain marks which version each session sees", () => {
    const result = run("snapshot-versions", "postgres", "REPEATABLE READ");
    const [row] = result.frames[4].tables[0].rows;
    expect(row.versions.map(version => version.values?.balance)).toEqual([
      70, 100,
    ]);
    expect(row.versions[0]).toMatchObject({
      state: "uncommitted",
      seenBy: ["T120"],
    });
    expect(row.versions[1].seenBy).toEqual(["T110"]);
  });

  test("section 5: both doctors leave under REPEATABLE READ", () => {
    for (const dbms of ["postgres", "mysql"] as const) {
      expect(outcome("on-call-write-skew", dbms, "REPEATABLE READ")).toEqual({
        anomalies: ["write-skew"],
        aborted: [],
        invariant: false,
      });
    }
  });

  test("section 6: FOR UPDATE makes T2 see one doctor and stay", () => {
    const result = run("on-call-for-update", "mysql", "REPEATABLE READ");
    expect(resultAt(result, 6, 4).text).toBe("-> Bob");
    expect(resultAt(result, 7, 7).status).toBe("skipped");
    expect(result.summary.invariant?.ok).toBe(true);
    expect(
      outcome("on-call-for-update", "postgres", "REPEATABLE READ").aborted
    ).toEqual(["T2"]);
  });
});

describe("InnoDB gap lock post", () => {
  test("section 1: the insert waits under REPEATABLE READ, slips in under READ COMMITTED", () => {
    const rr = run("range-phantom", "mysql", "REPEATABLE READ");
    expect(resultAt(rr, 4, 4).status).toBe("waiting");
    expect(resultAt(rr, 6, 6).text).toContain("-> 3행");
    expect(rr.summary.anomalies).toEqual([]);
    const rc = run("range-phantom", "mysql", "READ COMMITTED");
    expect(resultAt(rc, 4, 4).status).toBe("done");
    expect(rc.summary.anomalies.map(item => item.kind)).toEqual(["phantom"]);
  });

  test("section 3 case 2: 15 and 25 wait, 35 goes in", () => {
    const result = run("non-unique-equality", "mysql", "REPEATABLE READ");
    const frame = result.frames[7];
    expect(frame.results[3].status).toBe("waiting");
    expect(frame.results[5].status).toBe("done");
    expect(frame.results[6].status).toBe("waiting");
    const after = result.frames[8].results;
    expect(after[3].status).toBe("done");
    expect(after[6].status).toBe("done");
  });

  test("section 3 cases 1 and 3: record lock lets 15 in, missing 25 locks (20, 30)", () => {
    const result = run("unique-search", "mysql", "REPEATABLE READ");
    expect(resultAt(result, 4, 4).status).toBe("done");
    expect(resultAt(result, 6, 6).status).toBe("waiting");
    expect(result.frames[5].locks.map(lock => lock.text)).toContain(
      "t: X 갭 (20, 30)"
    );
  });

  test("section 5: both gap locks are granted, then the inserts deadlock", () => {
    const result = run("insert-deadlock", "mysql", "REPEATABLE READ");
    expect(
      result.frames[4].locks.map(lock => `${lock.session} ${lock.text}`)
    ).toEqual(["T1 t: X 갭 (3, 10)", "T2 t: X 갭 (3, 10)"]);
    expect(resultAt(result, 5, 5).status).toBe("waiting");
    expect(resultAt(result, 6, 6).text).toContain("1213");
    expect(resultAt(result, 6, 5).text).toBe("1행 삽입");
    const rc = run("insert-deadlock", "mysql", "READ COMMITTED");
    expect(rc.summary.aborted).toEqual([]);
    expect(resultAt(rc, 7, 6).text).toContain("1062");
  });
});

describe("serializability post", () => {
  test("2PL: shared locks lead to a deadlock and one victim", () => {
    const result = run("on-call-2pl", "mysql", "SERIALIZABLE");
    expect(resultAt(result, 5, 5).status).toBe("waiting");
    expect(resultAt(result, 7, 7).text).toContain("1213");
    expect(result.summary.invariant?.text).toBe("당직 1명 (Bob)");
  });

  test("SSI: T2 fails as the pivot after T1 committed", () => {
    const result = run("on-call-ssi", "postgres", "SERIALIZABLE");
    expect(result.frames[5].edges).toEqual([{ from: "T2", to: "T1" }]);
    expect(resultAt(result, 7, 7).text).toContain(
      "read/write dependencies among transactions"
    );
    expect(result.summary.anomalies).toEqual([]);
  });

  test("section 7: SSI aborts T2 although T1 -> T2 -> T3 is serial", () => {
    expect(outcome("ssi-false-positive", "postgres", "SERIALIZABLE")).toEqual({
      anomalies: [],
      aborted: ["T2"],
      invariant: null,
    });
    expect(
      outcome("ssi-false-positive", "postgres", "REPEATABLE READ")
    ).toEqual({ anomalies: [], aborted: [], invariant: null });
  });
});

test("every scenario runs under every level it offers", () => {
  for (const scenario of Object.values(TX_SCENARIOS)) {
    for (const dbms of scenario.dbms) {
      const result = runScenario(scenario, dbms, scenario.level);
      expect(result.frames).toHaveLength(scenario.steps.length + 1);
      const last = result.frames[result.frames.length - 1];
      expect(
        last.results.filter(
          item => item.status === "waiting" || item.status === "queued"
        )
      ).toEqual([]);
    }
  }
});
