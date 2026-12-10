/**
 * Pure, immutable LRU cache model used by the visualizer.
 *
 * `nodes` is the doubly linked list from head (most recently used) to tail
 * (least recently used). The hash map is derived from it: key -> node address.
 * Every operation returns a new state; nothing is mutated in place.
 */

export const MIN_CAPACITY = 1;
export const MAX_CAPACITY = 6;
export const MAX_TOKEN_LENGTH = 6;
const MAX_LOG_ENTRIES = 8;

export type LruNode = {
  readonly key: string;
  readonly value: string;
  /** Fake memory address shown in both the map and the list. */
  readonly addr: number;
};

export type LruOperation =
  | { readonly kind: "get"; readonly key: string }
  | { readonly kind: "put"; readonly key: string; readonly value: string };

export type LruOutcome =
  | { readonly kind: "hit"; readonly key: string; readonly value: string }
  | { readonly kind: "miss"; readonly key: string }
  | { readonly kind: "insert"; readonly key: string; readonly value: string }
  | { readonly kind: "update"; readonly key: string; readonly value: string };

export type LruStep = {
  readonly id: number;
  readonly op: LruOperation;
  readonly outcome: LruOutcome;
  readonly evicted: LruNode | null;
};

export type LruState = {
  readonly capacity: number;
  readonly nodes: readonly LruNode[];
  readonly nextAddr: number;
  readonly lastStep: LruStep | null;
  readonly log: readonly LruStep[];
};

export function createLruState(capacity: number): LruState {
  return {
    capacity: clampCapacity(capacity),
    nodes: [],
    nextAddr: 1,
    lastStep: null,
    log: [],
  };
}

export function clampCapacity(capacity: number): number {
  if (!Number.isFinite(capacity)) return MIN_CAPACITY;
  return Math.min(MAX_CAPACITY, Math.max(MIN_CAPACITY, Math.trunc(capacity)));
}

/** Returns an error message, or null when the token is usable. */
export function validateToken(label: string, raw: string): string | null {
  const token = raw.trim();
  if (token.length === 0) return `${label}를 입력하세요.`;
  if (token.length > MAX_TOKEN_LENGTH) {
    return `${label}는 ${MAX_TOKEN_LENGTH}자 이하로 입력하세요.`;
  }
  return null;
}

/** Keeps only operations whose key (and value for put) pass validateToken. */
export function sanitizeOperations(
  operations: readonly LruOperation[]
): LruOperation[] {
  return operations.filter(
    op =>
      validateToken("키", op.key) === null &&
      (op.kind === "get" || validateToken("값", op.value) === null)
  );
}

/** Hash map view: key -> node, in insertion (address) order. */
export function toHashMapEntries(nodes: readonly LruNode[]): LruNode[] {
  return [...nodes].sort((a, b) => a.addr - b.addr);
}

export function applyOperation(state: LruState, op: LruOperation): LruState {
  return op.kind === "get" ? get(state, op.key) : put(state, op.key, op.value);
}

function get(state: LruState, key: string): LruState {
  const op: LruOperation = { kind: "get", key };
  const found = state.nodes.find(node => node.key === key);
  if (!found) {
    return withStep(state, state.nodes, state.nextAddr, {
      op,
      outcome: { kind: "miss", key },
      evicted: null,
    });
  }
  return withStep(state, moveToHead(state.nodes, found), state.nextAddr, {
    op,
    outcome: { kind: "hit", key, value: found.value },
    evicted: null,
  });
}

function put(state: LruState, key: string, value: string): LruState {
  const op: LruOperation = { kind: "put", key, value };
  const found = state.nodes.find(node => node.key === key);
  if (found) {
    const updated: LruNode = { ...found, value };
    return withStep(state, moveToHead(state.nodes, updated), state.nextAddr, {
      op,
      outcome: { kind: "update", key, value },
      evicted: null,
    });
  }

  const created: LruNode = { key, value, addr: state.nextAddr };
  const isFull = state.nodes.length >= state.capacity;
  const evicted = isFull ? state.nodes[state.nodes.length - 1] : null;
  const survivors = isFull ? state.nodes.slice(0, -1) : state.nodes;

  return withStep(state, [created, ...survivors], state.nextAddr + 1, {
    op,
    outcome: { kind: "insert", key, value },
    evicted,
  });
}

function moveToHead(nodes: readonly LruNode[], node: LruNode): LruNode[] {
  return moveToFront(nodes, node, other => other.key);
}

/**
 * LRU recency order shared with other widgets: returns a new list with `item`
 * at the front (most recently used) and any older copy of the same key
 * removed. Works whether or not the item was already in the list.
 */
export function moveToFront<T>(
  items: readonly T[],
  item: T,
  keyOf: (value: T) => string
): T[] {
  const key = keyOf(item);
  return [item, ...items.filter(other => keyOf(other) !== key)];
}

function withStep(
  state: LruState,
  nodes: readonly LruNode[],
  nextAddr: number,
  step: Omit<LruStep, "id">
): LruState {
  const lastStep: LruStep = { ...step, id: (state.lastStep?.id ?? 0) + 1 };
  return {
    ...state,
    nodes,
    nextAddr,
    lastStep,
    log: [lastStep, ...state.log].slice(0, MAX_LOG_ENTRIES),
  };
}

export function describeOperation(op: LruOperation): string {
  return op.kind === "get" ? `get(${op.key})` : `put(${op.key}, ${op.value})`;
}

export function describeStep(step: LruStep): string {
  const { outcome, evicted } = step;
  switch (outcome.kind) {
    case "hit":
      return `HIT: 값 "${outcome.value}" 반환, 노드 [${outcome.key}] -> head`;
    case "miss":
      return `MISS: 해시맵에 키 [${outcome.key}] 없음, 리스트 변화 없음`;
    case "update":
      return `UPDATE: 노드 [${outcome.key}] 값 변경("${outcome.value}"), -> head`;
    case "insert":
      return evicted
        ? `EVICT: 가득 차서 tail 쪽 노드 [${evicted.key}] 제거, 새 노드 [${outcome.key}] -> head`
        : `INSERT: 새 노드 [${outcome.key}] -> head`;
  }
}
