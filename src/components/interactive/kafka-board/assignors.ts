/**
 * Partition assignors of the Kafka consumer client for one topic whose
 * partitions every member subscribes to. Ported from RangeAssignor,
 * RoundRobinAssignor and AbstractStickyAssignor (the "constrained" path used
 * when all members subscribe to the same topics), plus the
 * CooperativeStickyAssignor adjustment that holds back partitions moving
 * between live members until a second rebalance.
 *
 * Member ids are sorted as strings, as the assignors sort MemberInfo.
 * AbstractStickyAssignor walks its owned-partitions map in HashMap order; this
 * port walks members in sorted order, which only matters when partitions do
 * not divide evenly.
 */

export type Assignment = Readonly<Record<string, readonly number[]>>;

export const STRATEGIES = [
  "range",
  "roundrobin",
  "sticky",
  "cooperative-sticky",
] as const;
export type Strategy = (typeof STRATEGIES)[number];

export type Protocol = "EAGER" | "COOPERATIVE";

export const STRATEGY_LABELS: Readonly<Record<Strategy, string>> = {
  range: "Range",
  roundrobin: "RoundRobin",
  sticky: "Sticky",
  "cooperative-sticky": "CooperativeSticky",
};

/** Range, RoundRobin and Sticky only support EAGER. */
export function protocolOf(strategy: Strategy): Protocol {
  return strategy === "cooperative-sticky" ? "COOPERATIVE" : "EAGER";
}

export function sortMembers(members: readonly string[]): string[] {
  return [...members].sort();
}

function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

/** Contiguous ranges; the first `P % C` members get one extra partition. */
export function rangeAssign(
  partitions: number,
  members: readonly string[]
): Assignment {
  const sorted = sortMembers(members);
  if (sorted.length === 0) return {};
  const base = Math.floor(partitions / sorted.length);
  const extra = partitions % sorted.length;
  const starts = sorted.map(
    (_, index) => index * base + Math.min(index, extra)
  );
  return Object.fromEntries(
    sorted.map((member, index) => {
      const size = base + (index < extra ? 1 : 0);
      return [member, range(size).map(offset => starts[index] + offset)];
    })
  );
}

/** Partition i goes to member i mod C. */
export function roundRobinAssign(
  partitions: number,
  members: readonly string[]
): Assignment {
  const sorted = sortMembers(members);
  if (sorted.length === 0) return {};
  return Object.fromEntries(
    sorted.map((member, index) => [
      member,
      range(partitions).filter(
        partition => partition % sorted.length === index
      ),
    ])
  );
}

export type StickyResult = {
  readonly assignment: Assignment;
  /** Partitions taken from one live member and given to another. */
  readonly transferring: ReadonlyMap<number, string>;
};

/**
 * AbstractStickyAssignor.ConstrainedAssignmentBuilder: every member keeps up
 * to its quota of the partitions it owned (lowest numbers first), then the
 * rest go round robin to members under quota.
 */
export function stickyAssign(
  partitions: number,
  members: readonly string[],
  owned: Assignment
): StickyResult {
  const sorted = sortMembers(members);
  if (sorted.length === 0) return { assignment: {}, transferring: new Map() };
  const minQuota = Math.floor(partitions / sorted.length);
  const maxQuota = Math.ceil(partitions / sorted.length);
  const expectedOver = partitions % sorted.length;
  let currentOver = 0;

  // Local working copies, as in the Java builder; the inputs are not touched.
  const assignment = new Map<string, number[]>(sorted.map(m => [m, []]));
  const maybeRevoked = new Map<number, string>();
  const under: string[] = [];
  let exactly: string[] = [];
  const claimed = new Set<number>();

  for (const member of sorted) {
    const mine = [...(owned[member] ?? [])]
      .filter(partition => partition < partitions && !claimed.has(partition))
      .sort((a, b) => a - b);
    let keep: number[];
    if (mine.length < minQuota) {
      keep = mine;
      under.push(member);
    } else if (mine.length >= maxQuota && currentOver < expectedOver) {
      currentOver += 1;
      if (currentOver === expectedOver) exactly = [];
      keep = mine.slice(0, maxQuota);
    } else {
      keep = mine.slice(0, minQuota);
      if (currentOver < expectedOver) exactly.push(member);
    }
    mine
      .slice(keep.length)
      .forEach(partition => maybeRevoked.set(partition, member));
    keep.forEach(partition => claimed.add(partition));
    assignment.set(member, [...keep]);
  }

  const unassigned = range(partitions).filter(
    partition => !claimed.has(partition)
  );
  under.sort();
  exactly.sort();
  const transferring = new Map<number, string>();

  // assignRoundRobin, with Java's iterator over `under`.
  let cursor = 0;
  for (const partition of unassigned) {
    let member: string;
    if (cursor < under.length) {
      member = under[cursor++];
    } else if (under.length === 0 && exactly.length === 0) {
      throw new Error("no unfilled member left");
    } else if (under.length === 0) {
      member = exactly.shift() as string;
    } else {
      cursor = 0;
      member = under[cursor++];
    }
    const target = [...(assignment.get(member) ?? []), partition];
    assignment.set(member, target);
    const previous = maybeRevoked.get(partition);
    if (previous !== undefined && previous !== member) {
      transferring.set(partition, member);
    }
    if (target.length === minQuota) {
      cursor -= 1;
      under.splice(cursor, 1);
      exactly.push(member);
    } else if (target.length === maxQuota) {
      currentOver += 1;
    }
  }

  return { assignment: Object.fromEntries(assignment), transferring };
}

/**
 * CooperativeStickyAssignor: the sticky result minus partitions that move
 * between live members. Their owners revoke them now; the next rebalance
 * hands them out.
 */
export function cooperativeAssign(
  partitions: number,
  members: readonly string[],
  owned: Assignment
): StickyResult {
  const result = stickyAssign(partitions, members, owned);
  const assignment = Object.fromEntries(
    Object.entries(result.assignment).map(([member, list]) => [
      member,
      list.filter(partition => result.transferring.get(partition) !== member),
    ])
  );
  return { assignment, transferring: result.transferring };
}

/** A fresh assignment with no previous owners. */
export function freshAssign(
  strategy: Strategy,
  partitions: number,
  members: readonly string[]
): Assignment {
  switch (strategy) {
    case "range":
      return rangeAssign(partitions, members);
    case "roundrobin":
      return roundRobinAssign(partitions, members);
    case "sticky":
    case "cooperative-sticky":
      return stickyAssign(partitions, members, {}).assignment;
  }
}

/** Member that owns `partition`, or null. */
export function ownerOf(
  assignment: Assignment,
  partition: number
): string | null {
  const found = Object.entries(assignment).find(([, list]) =>
    list.includes(partition)
  );
  return found ? found[0] : null;
}
