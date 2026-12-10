/**
 * Examples of "트랜잭션 격리 수준과 이상 현상" (isolation-levels-anomalies.mdx).
 */
import type { Invariant, TableDef, TxScenario } from "../txTypes";
import {
  begin,
  byKey,
  commit,
  eq,
  fromRead,
  fromRow,
  insert,
  rollback,
  select,
  update,
} from "./builders";

const INITIAL_STOCK = 10;

const product: TableDef = {
  name: "product",
  key: "id",
  columns: ["id", "stock"],
  rows: [{ id: 1, stock: INITIAL_STOCK }],
};

const ORDER_SESSIONS = [
  { id: "T1", label: "주문 #1" },
  { id: "T2", label: "주문 #2" },
];

/** Every committed order must have taken one item out of stock. */
const stockMatchesOrders: Invariant = {
  label: "재고 = 10 - 커밋된 주문 수",
  check: (tables, committed) => {
    const stock = Number(tables.get("product")?.[0]?.stock ?? 0);
    const expected = INITIAL_STOCK - committed.size;
    return {
      ok: stock === expected,
      text: `재고 ${stock}, 커밋된 주문 ${committed.size}건 (맞으려면 ${expected})`,
    };
  },
};

export const dirtyRead: TxScenario = {
  id: "dirty-read",
  label: "더티 리드",
  summary:
    "T1이 재고를 9로 바꾸고 커밋하기 전에 T2가 읽은 뒤, T1이 롤백합니다. T2가 본 9는 확정된 적이 없는 값입니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [product],
  steps: [
    begin("T1"),
    update("T1", "product", "stock", 9, byKey(1)),
    begin("T2"),
    select("T2", "product", ["stock"], byKey(1)),
    rollback("T1"),
    commit("T2"),
  ],
  dbms: ["mysql", "postgres"],
  level: "READ UNCOMMITTED",
};

export const nonRepeatableRead: TxScenario = {
  id: "non-repeatable-read",
  label: "반복 불가능한 읽기",
  summary:
    "T1이 재고를 두 번 읽는 사이 T2가 9로 바꾸고 커밋합니다. 두 읽기의 결과가 다르면 반복 불가능한 읽기입니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [product],
  steps: [
    begin("T1"),
    select("T1", "product", ["stock"], byKey(1)),
    begin("T2"),
    update("T2", "product", "stock", 9, byKey(1)),
    commit("T2"),
    select("T1", "product", ["stock"], byKey(1)),
    commit("T1"),
  ],
  dbms: ["postgres", "mysql"],
  level: "READ COMMITTED",
};

export const phantom: TxScenario = {
  id: "phantom",
  label: "팬텀",
  summary:
    "T1이 상품 1의 주문 수를 두 번 세는 사이 T2가 주문을 하나 넣고 커밋합니다. 두 번째 결과가 4가 되면 팬텀입니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [
    {
      name: "orders",
      key: "id",
      columns: ["id", "product_id"],
      indexes: [{ column: "product_id" }],
      rows: [
        { id: 1, product_id: 1 },
        { id: 2, product_id: 1 },
        { id: 3, product_id: 1 },
        { id: 4, product_id: 2 },
      ],
    },
  ],
  steps: [
    begin("T1"),
    select("T1", "orders", ["id"], eq("product_id", 1), { count: true }),
    begin("T2"),
    insert("T2", "orders", { id: 5, product_id: 1 }),
    commit("T2"),
    select("T1", "orders", ["id"], eq("product_id", 1), { count: true }),
    commit("T1"),
  ],
  dbms: ["postgres", "mysql"],
  level: "READ COMMITTED",
};

export const lostUpdate: TxScenario = {
  id: "lost-update",
  label: "갱신 손실 (재고 차감)",
  summary:
    "두 주문이 재고 10을 읽고, 애플리케이션이 10 - 1 = 9를 계산해 씁니다. 두 개가 팔렸으니 8이어야 합니다.",
  sessions: ORDER_SESSIONS,
  tables: [product],
  steps: [
    begin("T1"),
    select("T1", "product", ["stock"], byKey(1)),
    begin("T2"),
    select("T2", "product", ["stock"], byKey(1)),
    update("T1", "product", "stock", fromRead(-1), byKey(1)),
    commit("T1"),
    update("T2", "product", "stock", fromRead(-1), byKey(1)),
    commit("T2"),
  ],
  invariant: stockMatchesOrders,
  dbms: ["postgres", "mysql"],
  level: "READ COMMITTED",
};

export const forUpdate: TxScenario = {
  id: "for-update",
  label: "6절 방법 2: SELECT ... FOR UPDATE",
  summary:
    "읽을 때부터 행 락을 잡습니다. T2의 FOR UPDATE는 T1이 커밋할 때까지 기다린 뒤 9를 받아 8을 씁니다.",
  sessions: ORDER_SESSIONS,
  tables: [product],
  steps: [
    begin("T1"),
    select("T1", "product", ["stock"], byKey(1), { lock: "update" }),
    begin("T2"),
    select("T2", "product", ["stock"], byKey(1), { lock: "update" }),
    update("T1", "product", "stock", fromRead(-1), byKey(1)),
    commit("T1"),
    update("T2", "product", "stock", fromRead(-1), byKey(1)),
    commit("T2"),
  ],
  invariant: stockMatchesOrders,
  dbms: ["postgres", "mysql"],
  level: "READ COMMITTED",
};

export const atomicUpdate: TxScenario = {
  id: "atomic-update",
  label: "6절 방법 1: 원자적 UPDATE",
  summary:
    "읽지 않고 DB 안에서 stock - 1을 계산합니다. 두 번째 UPDATE는 첫 번째가 커밋한 9를 기준으로 8을 만듭니다.",
  sessions: ORDER_SESSIONS,
  tables: [product],
  steps: [
    begin("T1"),
    begin("T2"),
    update("T1", "product", "stock", fromRow(-1), byKey(1), {
      also: { column: "stock", op: ">", value: 0 },
    }),
    update("T2", "product", "stock", fromRow(-1), byKey(1), {
      also: { column: "stock", op: ">", value: 0 },
    }),
    commit("T1"),
    commit("T2"),
  ],
  invariant: stockMatchesOrders,
  dbms: ["postgres", "mysql"],
  level: "READ COMMITTED",
};

export const accountWriteSkew: TxScenario = {
  id: "account-write-skew",
  label: "쓰기 스큐 (공동 계좌 H5)",
  summary:
    "x와 y의 합은 0 이상이어야 합니다. 둘 다 합계 100을 보고 T1은 y에서, T2는 x에서 90을 뺍니다. 쓴 행이 달라 같은 행 충돌이 없습니다.",
  sessions: [{ id: "T1" }, { id: "T2" }],
  tables: [
    {
      name: "account",
      key: "id",
      columns: ["id", "balance"],
      rows: [
        { id: "x", balance: 50 },
        { id: "y", balance: 50 },
      ],
    },
  ],
  steps: [
    begin("T1"),
    select("T1", "account", ["balance"], byKey("x")),
    select("T1", "account", ["balance"], byKey("y")),
    begin("T2"),
    select("T2", "account", ["balance"], byKey("x")),
    select("T2", "account", ["balance"], byKey("y")),
    update("T1", "account", "balance", fromRead(-90), byKey("y")),
    update("T2", "account", "balance", fromRead(-90), byKey("x")),
    commit("T1"),
    commit("T2"),
  ],
  invariant: {
    label: "x + y >= 0",
    check: tables => {
      const sum = (tables.get("account") ?? []).reduce(
        (total, row) => total + Number(row.balance),
        0
      );
      return { ok: sum >= 0, text: `x + y = ${sum}` };
    },
  },
  dbms: ["postgres", "mysql"],
  level: "REPEATABLE READ",
};
