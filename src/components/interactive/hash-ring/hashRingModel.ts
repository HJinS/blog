/**
 * Consistent hashing on a 32-bit ring, `hash % N` for comparison, and
 * consistent hashing with bounded loads (Mirrokni et al. 2016).
 *
 * Positions come from FNV-1a 32-bit followed by the MurmurHash3 finalizer
 * (fmix32). FNV-1a alone maps similar short strings such as "A#0", "A#1"
 * to nearby positions, so virtual nodes of one server would clump together.
 */

export const SERVER_NAMES: readonly string[] = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
];
export const HASH_SPACE = 2 ** 32;

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export function fnv1a32(text: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
}

/** MurmurHash3 fmix32: spreads every input bit over the whole word. */
export function fmix32(value: number): number {
  let hash = value >>> 0;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

export function ringHash(text: string): number {
  return fmix32(fnv1a32(text));
}

export type RingPoint = {
  readonly position: number;
  readonly server: string;
  readonly replica: number;
};

export type KeyAssignment = {
  readonly key: string;
  readonly hash: number;
  readonly server: string;
  /** Bounded loads only: the owner was full and the key moved on. */
  readonly overflow: boolean;
};

export function vnodeLabel(server: string, replica: number): string {
  return `${server}#${replica}`;
}

/** Every server at `vnodes` points, sorted clockwise. */
export function buildRing(
  servers: readonly string[],
  vnodes: number
): RingPoint[] {
  return servers
    .flatMap(server =>
      Array.from({ length: vnodes }, (_, replica) => ({
        position: ringHash(vnodeLabel(server, replica)),
        server,
        replica,
      }))
    )
    .sort(
      (a, b) =>
        a.position - b.position ||
        a.server.localeCompare(b.server) ||
        a.replica - b.replica
    );
}

/** Index of the first point at or clockwise after `hash` (binary search). */
export function ownerIndex(ring: readonly RingPoint[], hash: number): number {
  let low = 0;
  let high = ring.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ring[middle].position < hash) low = middle + 1;
    else high = middle;
  }
  return low === ring.length ? 0 : low;
}

export function keyNames(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `key-${index}`);
}

export function assignRing(
  ring: readonly RingPoint[],
  keys: readonly string[]
): KeyAssignment[] {
  return keys.map(key => {
    const hash = ringHash(key);
    return {
      key,
      hash,
      server: ring[ownerIndex(ring, hash)].server,
      overflow: false,
    };
  });
}

export function assignModulo(
  servers: readonly string[],
  keys: readonly string[]
): KeyAssignment[] {
  return keys.map(key => {
    const hash = ringHash(key);
    return {
      key,
      hash,
      server: servers[hash % servers.length],
      overflow: false,
    };
  });
}

/** ceil(c m / n) with c = 1 + epsilon: no server takes more than this. */
export function boundedCapacity(
  keyCount: number,
  serverCount: number,
  epsilon: number
): number {
  return Math.ceil(((1 + epsilon) * keyCount) / serverCount);
}

/**
 * Keys arrive in order; each goes to the first server clockwise from its
 * hash that is still below the capacity.
 */
export function assignBounded(
  ring: readonly RingPoint[],
  servers: readonly string[],
  keys: readonly string[],
  epsilon: number
): KeyAssignment[] {
  const capacity = boundedCapacity(keys.length, servers.length, epsilon);
  const load = new Map<string, number>();
  return keys.map(key => {
    const hash = ringHash(key);
    const start = ownerIndex(ring, hash);
    const owner = ring[start].server;
    const point =
      Array.from(
        { length: ring.length },
        (_, step) => ring[(start + step) % ring.length]
      ).find(candidate => (load.get(candidate.server) ?? 0) < capacity) ??
      ring[start];
    load.set(point.server, (load.get(point.server) ?? 0) + 1);
    return {
      key,
      hash,
      server: point.server,
      overflow: point.server !== owner,
    };
  });
}

export function loadCounts(
  assignments: readonly KeyAssignment[],
  servers: readonly string[]
): number[] {
  return servers.map(
    server => assignments.filter(item => item.server === server).length
  );
}

/** Fraction of the ring each server owns (the arcs ending at its points). */
export function arcShares(
  ring: readonly RingPoint[],
  servers: readonly string[]
): number[] {
  const owned = new Map<string, number>();
  ring.forEach((point, index) => {
    const previous = ring[(index - 1 + ring.length) % ring.length].position;
    const length =
      ring.length === 1
        ? HASH_SPACE
        : (point.position - previous + HASH_SPACE) % HASH_SPACE;
    owned.set(point.server, (owned.get(point.server) ?? 0) + length);
  });
  return servers.map(server => (owned.get(server) ?? 0) / HASH_SPACE);
}

export type LoadStats = {
  readonly mean: number;
  readonly max: number;
  readonly min: number;
  /** Largest load over the average; 1 is perfect balance. */
  readonly maxOverMean: number;
  /** Standard deviation over the average (coefficient of variation). */
  readonly spread: number;
};

export function loadStats(values: readonly number[]): LoadStats {
  if (values.length === 0) {
    return { mean: 0, max: 0, min: 0, maxOverMean: 0, spread: 0 };
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const max = Math.max(...values);
  return {
    mean,
    max,
    min: Math.min(...values),
    maxOverMean: mean === 0 ? 0 : max / mean,
    spread: mean === 0 ? 0 : Math.sqrt(variance) / mean,
  };
}

/** Keys whose owner differs between two assignments of the same keys. */
export function movedKeys(
  before: readonly KeyAssignment[],
  after: readonly KeyAssignment[]
): Set<string> {
  const previous = new Map(before.map(item => [item.key, item.server]));
  return new Set(
    after
      .filter(item => {
        const owner = previous.get(item.key);
        return owner !== undefined && owner !== item.server;
      })
      .map(item => item.key)
  );
}

export function nextServerName(servers: readonly string[]): string | null {
  return SERVER_NAMES.find(name => !servers.includes(name)) ?? null;
}

export type AdditionRow = {
  readonly from: number;
  readonly ring: number;
  readonly modulo: number;
  readonly ideal: number;
};

/** Share of keys that move when going from N to N + 1 servers. */
export function additionRow(
  serverCount: number,
  vnodes: number,
  keys: readonly string[]
): AdditionRow {
  const before = SERVER_NAMES.slice(0, serverCount);
  const after = SERVER_NAMES.slice(0, serverCount + 1);
  const share = (moved: Set<string>) =>
    keys.length === 0 ? 0 : moved.size / keys.length;
  return {
    from: serverCount,
    ring: share(
      movedKeys(
        assignRing(buildRing(before, vnodes), keys),
        assignRing(buildRing(after, vnodes), keys)
      )
    ),
    modulo: share(
      movedKeys(assignModulo(before, keys), assignModulo(after, keys))
    ),
    ideal: 1 / (serverCount + 1),
  };
}
