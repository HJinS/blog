import { describe, expect, test } from "vitest";
import {
  applyOperation,
  clampCapacity,
  createLruState,
  describeOperation,
  describeStep,
  MAX_CAPACITY,
  MAX_TOKEN_LENGTH,
  moveToFront,
  sanitizeOperations,
  toHashMapEntries,
  validateToken,
  type LruOperation,
  type LruState,
} from "./lruModel";

/** The "손으로 따라가기: 용량 2" example from the LRU cache post. */
const POST_EXAMPLE: readonly LruOperation[] = [
  { kind: "put", key: "A", value: "1" },
  { kind: "put", key: "B", value: "2" },
  { kind: "get", key: "A" },
  { kind: "put", key: "C", value: "3" },
  { kind: "get", key: "B" },
  { kind: "put", key: "A", value: "10" },
  { kind: "put", key: "D", value: "4" },
];

/** States after each operation (the initial empty state is dropped). */
function replay(capacity: number, ops: readonly LruOperation[]): LruState[] {
  const initial = createLruState(capacity);
  return ops.reduce<LruState[]>(
    (states, op) => [...states, applyOperation(states.at(-1) ?? initial, op)],
    []
  );
}

function keysOf(state: LruState): string[] {
  return state.nodes.map(node => node.key);
}

describe("the post's capacity 2 walkthrough", () => {
  const states = replay(2, POST_EXAMPLE);

  test("list order (most recent first) matches the table at every step", () => {
    expect(states.map(keysOf)).toEqual([
      ["A"],
      ["B", "A"],
      ["A", "B"],
      ["C", "A"],
      ["C", "A"],
      ["A", "C"],
      ["D", "A"],
    ]);
  });

  test("hash map keys match the table at every step", () => {
    const mapKeys = states.map(state =>
      toHashMapEntries(state.nodes)
        .map(node => node.key)
        .sort()
    );
    expect(mapKeys).toEqual([
      ["A"],
      ["A", "B"],
      ["A", "B"],
      ["A", "C"],
      ["A", "C"],
      ["A", "C"],
      ["A", "D"],
    ]);
  });

  test("outcomes and evictions match the table", () => {
    expect(states.map(state => state.lastStep?.outcome.kind)).toEqual([
      "insert",
      "insert",
      "hit",
      "insert",
      "miss",
      "update",
      "insert",
    ]);
    expect(states.map(state => state.lastStep?.evicted?.key ?? null)).toEqual([
      null,
      null,
      null,
      "B",
      null,
      null,
      "C",
    ]);
  });

  test("get(A) returns 1 and put(A, 10) replaces the value", () => {
    expect(states[2].lastStep?.outcome).toEqual({
      kind: "hit",
      key: "A",
      value: "1",
    });
    expect(states[5].nodes[0]).toMatchObject({ key: "A", value: "10" });
  });
});

describe("applyOperation", () => {
  test("does not mutate the previous state", () => {
    const before = applyOperation(createLruState(2), {
      kind: "put",
      key: "A",
      value: "1",
    });
    const snapshot = structuredClone(before);
    applyOperation(before, { kind: "put", key: "B", value: "2" });
    expect(before).toEqual(snapshot);
  });

  test("keeps a node's address when the node moves", () => {
    const [, second, third] = replay(2, POST_EXAMPLE);
    const addrOf = (state: LruState, key: string) =>
      state.nodes.find(node => node.key === key)?.addr;
    expect(addrOf(third, "A")).toBe(addrOf(second, "A"));
  });

  test("keeps at most 8 log entries, newest first", () => {
    const ops: LruOperation[] = Array.from({ length: 10 }, (_, index) => ({
      kind: "get",
      key: String(index),
    }));
    const last = replay(1, ops).at(-1);
    expect(last?.log).toHaveLength(8);
    expect(last?.log[0].op).toEqual({ kind: "get", key: "9" });
  });
});

describe("moveToFront", () => {
  test("moves an existing item to the front without duplicating it", () => {
    expect(moveToFront(["a", "b", "c"], "c", String)).toEqual(["c", "a", "b"]);
  });

  test("prepends an item that was not in the list", () => {
    expect(moveToFront(["a", "b"], "z", String)).toEqual(["z", "a", "b"]);
  });

  test("returns a new array and leaves the input alone", () => {
    const input = Object.freeze(["a", "b"]);
    const output = moveToFront(input, "b", String);
    expect(output).not.toBe(input);
    expect(input).toEqual(["a", "b"]);
  });
});

describe("validation helpers", () => {
  test("clampCapacity keeps the capacity in range", () => {
    expect(clampCapacity(0)).toBe(1);
    expect(clampCapacity(100)).toBe(MAX_CAPACITY);
    expect(clampCapacity(Number.NaN)).toBe(1);
    expect(clampCapacity(2.9)).toBe(2);
  });

  test("validateToken rejects blank and too long tokens", () => {
    const tooLong = "x".repeat(MAX_TOKEN_LENGTH + 1);
    expect(validateToken("키", "  ")).not.toBeNull();
    expect(validateToken("키", tooLong)).not.toBeNull();
    expect(validateToken("키", " A ")).toBeNull();
  });

  test("sanitizeOperations drops operations with invalid tokens", () => {
    const ops: LruOperation[] = [
      { kind: "put", key: "A", value: "1" },
      { kind: "get", key: "" },
      { kind: "put", key: "B", value: "x".repeat(MAX_TOKEN_LENGTH + 1) },
      { kind: "get", key: "A" },
    ];
    expect(sanitizeOperations(ops)).toEqual([ops[0], ops[3]]);
  });
});

describe("descriptions", () => {
  test("describeOperation formats get and put", () => {
    expect(describeOperation({ kind: "get", key: "A" })).toBe("get(A)");
    expect(describeOperation({ kind: "put", key: "A", value: "1" })).toBe(
      "put(A, 1)"
    );
  });

  test("describeStep explains an eviction", () => {
    const step = replay(2, POST_EXAMPLE)[3].lastStep;
    expect(step && describeStep(step)).toContain("노드 [B] 제거");
  });
});
