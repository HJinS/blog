/**
 * Pure page replacement model used by the visualizer.
 *
 * `simulate` replays a reference string against a fixed number of physical
 * frames and returns one immutable snapshot per access. Frames keep their
 * slot position (F0, F1, ...) like real physical frames; the algorithm only
 * decides which slot to reuse on a fault.
 */
import { moveToFront } from "../lru/lruModel";

export const ALGORITHMS = ["fifo", "lru", "clock", "opt"] as const;
export type Algorithm = (typeof ALGORITHMS)[number];

export const ALGORITHM_LABELS: Readonly<Record<Algorithm, string>> = {
  fifo: "FIFO",
  lru: "LRU",
  clock: "Clock",
  opt: "OPT",
};

export const MIN_FRAMES = 1;
export const MAX_FRAMES = 8;
export const MAX_REFERENCES = 30;
export const MAX_PAGE_LENGTH = 3;
export const DEFAULT_REFERENCE = "1 2 3 4 1 2 5 1 2 3 4 5";

export type FrameSlot = {
  readonly page: string | null;
  /** Clock reference bit. Always false for the other algorithms. */
  readonly refBit: boolean;
};

export type ReplacementStep = {
  /** 1-based position in the reference string. */
  readonly position: number;
  readonly page: string;
  readonly hit: boolean;
  /** Slot that holds `page` after this access. */
  readonly slot: number;
  readonly evicted: string | null;
  readonly frames: readonly FrameSlot[];
  /**
   * FIFO: load order, oldest first. LRU: recency, least recently used first.
   * Null for Clock and OPT, which do not keep such an order.
   */
  readonly order: readonly string[] | null;
  /** Clock hand after this access (the next slot to inspect). */
  readonly hand: number | null;
  /** Clock slots whose reference bit the hand cleared during this access. */
  readonly clearedSlots: readonly number[];
  /** OPT: per slot, the 1-based position of the next use (null = never). */
  readonly nextUse: readonly (number | null)[] | null;
  readonly faults: number;
  readonly hits: number;
};

export type Simulation = {
  readonly algorithm: Algorithm;
  readonly frameCount: number;
  readonly references: readonly string[];
  readonly steps: readonly ReplacementStep[];
  readonly totalFaults: number;
};

export type ParseResult =
  | { readonly ok: true; readonly pages: readonly string[] }
  | { readonly ok: false; readonly error: string };

/** Splits on spaces or commas and validates each page token. */
export function parseReferenceString(raw: string): ParseResult {
  const pages = raw.split(/[\s,]+/).filter(token => token.length > 0);
  if (pages.length === 0) {
    return { ok: false, error: "참조열을 입력하세요." };
  }
  if (pages.length > MAX_REFERENCES) {
    return {
      ok: false,
      error: `참조열은 ${MAX_REFERENCES}개 이하로 입력하세요.`,
    };
  }
  const tooLong = pages.find(page => page.length > MAX_PAGE_LENGTH);
  if (tooLong !== undefined) {
    return {
      ok: false,
      error: `페이지 이름은 ${MAX_PAGE_LENGTH}자 이하로 입력하세요: ${tooLong}`,
    };
  }
  return { ok: true, pages };
}

export function clampFrames(frameCount: number): number {
  if (!Number.isFinite(frameCount)) return MIN_FRAMES;
  return Math.min(MAX_FRAMES, Math.max(MIN_FRAMES, Math.trunc(frameCount)));
}

export function isAlgorithm(value: string): value is Algorithm {
  return (ALGORITHMS as readonly string[]).includes(value);
}

/** Running state threaded through the accesses. */
type Cursor = {
  readonly frames: readonly FrameSlot[];
  /** FIFO: oldest first. LRU: most recent first (moveToFront order). */
  readonly order: readonly string[];
  readonly hand: number;
};

/** What one algorithm decides for a single access. */
type Decision = Cursor & {
  readonly slot: number;
  readonly evicted: string | null;
  readonly clearedSlots: readonly number[];
};

type Policy = (
  cursor: Cursor,
  page: string,
  index: number,
  references: readonly string[]
) => Decision;

const EMPTY_SLOT: FrameSlot = { page: null, refBit: false };

export function simulate(
  algorithm: Algorithm,
  references: readonly string[],
  frameCount: number
): Simulation {
  const count = clampFrames(frameCount);
  const policy = POLICIES[algorithm];
  const initial: Cursor = {
    frames: Array.from({ length: count }, () => EMPTY_SLOT),
    order: [],
    hand: 0,
  };

  const steps = references.reduce<{
    cursor: Cursor;
    steps: readonly ReplacementStep[];
  }>(
    (acc, page, index) => {
      const hit = acc.cursor.frames.some(frame => frame.page === page);
      const decision = policy(acc.cursor, page, index, references);
      const previous = acc.steps.at(-1);
      const step: ReplacementStep = {
        position: index + 1,
        page,
        hit,
        slot: decision.slot,
        evicted: decision.evicted,
        frames: decision.frames,
        order: orderForDisplay(algorithm, decision.order),
        hand: algorithm === "clock" ? decision.hand : null,
        clearedSlots: decision.clearedSlots,
        nextUse:
          algorithm === "opt"
            ? nextUses(decision.frames, references, index)
            : null,
        faults: (previous?.faults ?? 0) + (hit ? 0 : 1),
        hits: (previous?.hits ?? 0) + (hit ? 1 : 0),
      };
      return { cursor: decision, steps: [...acc.steps, step] };
    },
    { cursor: initial, steps: [] }
  ).steps;

  return {
    algorithm,
    frameCount: count,
    references,
    steps,
    totalFaults: steps.at(-1)?.faults ?? 0,
  };
}

/** Empty frames shown before the first access. */
export function emptyFrames(frameCount: number): FrameSlot[] {
  return Array.from({ length: clampFrames(frameCount) }, () => EMPTY_SLOT);
}

function orderForDisplay(
  algorithm: Algorithm,
  order: readonly string[]
): readonly string[] | null {
  if (algorithm === "fifo") return order;
  if (algorithm === "lru") return [...order].reverse();
  return null;
}

function slotOf(frames: readonly FrameSlot[], page: string | null): number {
  return frames.findIndex(frame => frame.page === page);
}

function placeAt(
  frames: readonly FrameSlot[],
  slot: number,
  value: FrameSlot
): FrameSlot[] {
  return frames.map((frame, index) => (index === slot ? value : frame));
}

function keep(cursor: Cursor, slot: number): Decision {
  return { ...cursor, slot, evicted: null, clearedSlots: [] };
}

/** Fault handling shared by FIFO, LRU and OPT: fill a free slot or evict. */
function replace(
  cursor: Cursor,
  page: string,
  chooseVictim: () => string
): Decision {
  const free = slotOf(cursor.frames, null);
  const evicted = free === -1 ? chooseVictim() : null;
  const slot = free === -1 ? slotOf(cursor.frames, evicted) : free;
  const frames = placeAt(cursor.frames, slot, { page, refBit: false });
  return { ...cursor, frames, slot, evicted, clearedSlots: [] };
}

/** FIFO: evict the page loaded first. Hits do not change the queue. */
const fifo: Policy = (cursor, page) => {
  const existing = slotOf(cursor.frames, page);
  if (existing !== -1) return keep(cursor, existing);

  const placed = replace(cursor, page, () => cursor.order[0]);
  const order = [
    ...cursor.order.filter(other => other !== placed.evicted),
    page,
  ];
  return { ...placed, order };
};

/** LRU: same recency order as the LRU cache widget (`moveToFront`). */
const lru: Policy = (cursor, page) => {
  const existing = slotOf(cursor.frames, page);
  if (existing !== -1) {
    const order = moveToFront(cursor.order, page, String);
    return { ...keep(cursor, existing), order };
  }

  const placed = replace(cursor, page, () => cursor.order.at(-1) ?? "");
  const survivors = cursor.order.filter(other => other !== placed.evicted);
  return { ...placed, order: moveToFront(survivors, page, String) };
};

/**
 * Clock (second chance): a hit sets the reference bit and leaves the hand.
 * A fault sweeps from the hand, clearing set bits, and takes the first slot
 * whose bit is 0 (an empty slot counts as 0). New pages start with the bit
 * set, as in the post.
 */
const clock: Policy = (cursor, page) => {
  const existing = slotOf(cursor.frames, page);
  if (existing !== -1) {
    const frames = placeAt(cursor.frames, existing, { page, refBit: true });
    return { ...keep(cursor, existing), frames };
  }
  return sweep(cursor, page, []);
};

function sweep(
  cursor: Cursor,
  page: string,
  cleared: readonly number[]
): Decision {
  const { frames, hand } = cursor;
  const current = frames[hand];
  const nextHand = (hand + 1) % frames.length;

  if (current.page !== null && current.refBit) {
    const secondChance = placeAt(frames, hand, { ...current, refBit: false });
    const moved = { ...cursor, frames: secondChance, hand: nextHand };
    return sweep(moved, page, [...cleared, hand]);
  }

  return {
    ...cursor,
    frames: placeAt(frames, hand, { page, refBit: true }),
    hand: nextHand,
    slot: hand,
    evicted: current.page,
    clearedSlots: cleared,
  };
}

/** 0-based index of the next use of `page` after `index`, or null. */
function nextUseIndex(
  references: readonly string[],
  index: number,
  page: string
): number | null {
  const found = references.indexOf(page, index + 1);
  return found === -1 ? null : found;
}

function nextUses(
  frames: readonly FrameSlot[],
  references: readonly string[],
  index: number
): (number | null)[] {
  return frames.map(frame => {
    if (frame.page === null) return null;
    const found = nextUseIndex(references, index, frame.page);
    return found === null ? null : found + 1;
  });
}

/**
 * OPT (Belady's optimal): evict the page whose next use is furthest away.
 * Pages never used again count as infinitely far; ties go to the lowest slot.
 */
const opt: Policy = (cursor, page, index, references) => {
  const existing = slotOf(cursor.frames, page);
  if (existing !== -1) return keep(cursor, existing);

  return replace(cursor, page, () =>
    furthestPage(cursor.frames, references, index)
  );
};

function furthestPage(
  frames: readonly FrameSlot[],
  references: readonly string[],
  index: number
): string {
  const distance = (frame: FrameSlot) =>
    nextUseIndex(references, index, frame.page ?? "") ?? Infinity;
  const victim = frames.reduce((best, frame) =>
    distance(frame) > distance(best) ? frame : best
  );
  return victim.page ?? "";
}

const POLICIES: Readonly<Record<Algorithm, Policy>> = {
  fifo,
  lru,
  clock,
  opt,
};

/** True when more frames produced more faults (Belady's anomaly). */
export function isBeladyAnomaly(fewer: Simulation, more: Simulation): boolean {
  return (
    more.frameCount > fewer.frameCount && more.totalFaults > fewer.totalFaults
  );
}

/** Korean one-line explanation of a step for the live status region. */
export function describeStep(step: ReplacementStep): string {
  const head = `${step.position}번째 접근, 페이지 ${step.page}: `;
  if (step.hit) {
    const bit = step.hand === null ? "" : ", 참조 비트 1";
    return `${head}적중, 이미 F${step.slot}에 있음${bit}`;
  }
  const cleared =
    step.clearedSlots.length > 0
      ? `바늘이 ${step.clearedSlots.map(slot => `F${slot}`).join(", ")}의 참조 비트를 0으로 지움, `
      : "";
  const placement = step.evicted
    ? `F${step.slot}의 페이지 ${step.evicted} 퇴출 후 적재`
    : `빈 프레임 F${step.slot}에 적재`;
  return `${head}폴트, ${cleared}${placement}`;
}
