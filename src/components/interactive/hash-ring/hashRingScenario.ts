import {
  arcShares,
  assignBounded,
  assignModulo,
  assignRing,
  boundedCapacity,
  buildRing,
  keyNames,
  loadCounts,
  loadStats,
  movedKeys,
  type KeyAssignment,
  type LoadStats,
  type RingPoint,
} from "./hashRingModel";
import type { HashRingState } from "./hashRingPresets";

export type MoveSummary = {
  readonly label: string;
  readonly moved: ReadonlySet<string>;
  readonly ratio: number;
  /** Ideal share for a server count change: |N' - N| / max(N, N'). */
  readonly ideal: number | null;
  /** The same change under hash % N, for the comparison mode. */
  readonly modulo: {
    readonly moved: ReadonlySet<string>;
    readonly ratio: number;
  };
  readonly previousOwners: ReadonlyMap<string, string>;
};

export type HashRingScenario = {
  readonly keys: readonly string[];
  readonly ring: readonly RingPoint[];
  readonly assignments: readonly KeyAssignment[];
  readonly counts: readonly number[];
  readonly shares: readonly number[];
  readonly stats: LoadStats;
  readonly shareStats: LoadStats;
  readonly capacity: number | null;
  readonly overflowCount: number;
  readonly move: MoveSummary | null;
};

function assign(
  servers: readonly string[],
  vnodes: number,
  keys: readonly string[],
  epsilon: number
): { ring: RingPoint[]; assignments: KeyAssignment[] } {
  const ring = buildRing(servers, vnodes);
  const assignments =
    epsilon > 0
      ? assignBounded(ring, servers, keys, epsilon)
      : assignRing(ring, keys);
  return { ring, assignments };
}

function ratioOf(moved: ReadonlySet<string>, total: number): number {
  return total === 0 ? 0 : moved.size / total;
}

function idealShare(before: number, after: number): number | null {
  if (before === after) return null;
  return Math.abs(after - before) / Math.max(before, after);
}

export function buildHashRingScenario(state: HashRingState): HashRingScenario {
  const keys = keyNames(state.keyCount);
  const { servers, vnodes, epsilon, previous } = state;
  const { ring, assignments } = assign(servers, vnodes, keys, epsilon);
  const counts = loadCounts(assignments, servers);
  const shares = arcShares(ring, servers);
  const move: MoveSummary | null = previous
    ? (() => {
        const before = assign(previous.servers, previous.vnodes, keys, epsilon);
        const moved = movedKeys(before.assignments, assignments);
        const moduloMoved = movedKeys(
          assignModulo(previous.servers, keys),
          assignModulo(servers, keys)
        );
        return {
          label: previous.label,
          moved,
          ratio: ratioOf(moved, keys.length),
          ideal: idealShare(previous.servers.length, servers.length),
          modulo: {
            moved: moduloMoved,
            ratio: ratioOf(moduloMoved, keys.length),
          },
          previousOwners: new Map(
            before.assignments.map(item => [item.key, item.server])
          ),
        };
      })()
    : null;
  return {
    keys,
    ring,
    assignments,
    counts,
    shares,
    stats: loadStats(counts),
    shareStats: loadStats(shares),
    capacity:
      epsilon > 0
        ? boundedCapacity(keys.length, servers.length, epsilon)
        : null,
    overflowCount: assignments.filter(item => item.overflow).length,
    move,
  };
}
