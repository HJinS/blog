import { describe, expect, test } from "vitest";
import {
  additionRow,
  arcShares,
  assignBounded,
  assignModulo,
  assignRing,
  boundedCapacity,
  buildRing,
  fmix32,
  fnv1a32,
  keyNames,
  loadCounts,
  loadStats,
  movedKeys,
  nextServerName,
  ownerIndex,
  type RingPoint,
} from "./hashRingModel";

const KEYS = keyNames(1000);
const FOUR = ["A", "B", "C", "D"];
const FIVE = [...FOUR, "E"];

describe("hash functions", () => {
  test("FNV-1a 32-bit matches the published test vectors", () => {
    expect(fnv1a32("")).toBe(0x811c9dc5);
    expect(fnv1a32("a")).toBe(0xe40c292c);
    expect(fnv1a32("foobar")).toBe(0xbf9cf968);
  });

  test("fmix32 is the MurmurHash3 finalizer", () => {
    expect(fmix32(0)).toBe(0);
    expect(fmix32(1)).toBe(0x514e28b7);
  });

  test("vnode positions of one server spread over the ring", () => {
    const positions = buildRing(["A"], 3).map(point => point.position);
    const gaps = positions
      .slice(1)
      .map((value, index) => value - positions[index]);
    // Plain FNV-1a would put A#0..A#2 within 1% of the ring.
    expect(Math.max(...gaps)).toBeGreaterThan(2 ** 32 * 0.05);
  });
});

describe("article toy ring (section 2: 0~99, A@20, B@50, C@80)", () => {
  const ring: RingPoint[] = [
    { position: 20, server: "A", replica: 0 },
    { position: 50, server: "B", replica: 0 },
    { position: 80, server: "C", replica: 0 },
  ];
  const withD: RingPoint[] = [
    ...ring.slice(0, 2),
    { position: 65, server: "D", replica: 0 },
    ring[2],
  ];
  const owner = (points: RingPoint[], hash: number) =>
    points[ownerIndex(points, hash)].server;

  test("a key goes to the first server clockwise", () => {
    expect(owner(ring, 0)).toBe("A");
    expect(owner(ring, 20)).toBe("A");
    expect(owner(ring, 21)).toBe("B");
    expect(owner(ring, 51)).toBe("C");
    expect(owner(ring, 81)).toBe("A");
  });

  test("adding D@65 moves only keys 51~65, from C to D", () => {
    const changed = Array.from({ length: 100 }, (_, hash) => hash).filter(
      hash => owner(ring, hash) !== owner(withD, hash)
    );
    expect(changed).toEqual(Array.from({ length: 15 }, (_, i) => 51 + i));
    expect(owner(withD, 51)).toBe("D");
    expect(owner(ring, 51)).toBe("C");
  });
});

describe("hash % N (section 1)", () => {
  test("hash values 0~19: only 0~3 keep their server going from 4 to 5", () => {
    const same = Array.from({ length: 20 }, (_, hash) => hash).filter(
      hash => hash % 4 === hash % 5
    );
    expect(same).toEqual([0, 1, 2, 3]);
  });

  test("about N/(N+1) of the keys move, against 1/(N+1) on the ring", () => {
    const row = additionRow(4, 100, KEYS);
    expect(row.modulo).toBeGreaterThan(0.75);
    expect(row.modulo).toBeLessThan(0.85);
    expect(row.ideal).toBe(0.2);
    expect(row.ring).toBeLessThan(0.3);
    expect(row.ring).toBeGreaterThan(0.1);
  });

  test("the gap widens as N grows", () => {
    const row = additionRow(7, 100, KEYS);
    expect(row.modulo).toBeGreaterThan(0.83);
    expect(row.ring).toBeLessThan(0.2);
  });
});

describe("ring moves", () => {
  test("adding a server moves keys only onto the new server", () => {
    const before = assignRing(buildRing(FOUR, 10), KEYS);
    const after = assignRing(buildRing(FIVE, 10), KEYS);
    const moved = movedKeys(before, after);
    expect(moved.size).toBeGreaterThan(0);
    after
      .filter(item => moved.has(item.key))
      .forEach(item => expect(item.server).toBe("E"));
  });

  test("removing a server moves only the keys it held", () => {
    const before = assignRing(buildRing(FOUR, 10), KEYS);
    const after = assignRing(buildRing(["A", "C", "D"], 10), KEYS);
    const moved = movedKeys(before, after);
    before
      .filter(item => moved.has(item.key))
      .forEach(item => expect(item.server).toBe("B"));
    expect(moved.size).toBe(before.filter(item => item.server === "B").length);
  });

  test("modulo also moves keys between the old servers", () => {
    const before = assignModulo(FOUR, KEYS);
    const after = assignModulo(FIVE, KEYS);
    const moved = movedKeys(before, after);
    const betweenOld = after.filter(
      item => moved.has(item.key) && item.server !== "E"
    );
    expect(betweenOld.length).toBeGreaterThan(500);
  });
});

describe("virtual nodes (section 3)", () => {
  const spread = (vnodes: number) =>
    loadStats(arcShares(buildRing(FOUR, vnodes), FOUR));

  test("ring shares add up to the whole ring", () => {
    const shares = arcShares(buildRing(FOUR, 3), FOUR);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 10);
    expect(arcShares(buildRing(["A"], 1), ["A"])).toEqual([1]);
  });

  test("more virtual nodes bring each share closer to 1/N", () => {
    expect(spread(1).spread).toBeGreaterThan(spread(10).spread);
    expect(spread(10).spread).toBeGreaterThan(spread(200).spread);
    expect(spread(1).maxOverMean).toBeGreaterThan(1.5);
    expect(spread(200).maxOverMean).toBeLessThan(1.15);
  });
});

describe("bounded loads (section 7)", () => {
  test("4 servers, 100 requests, epsilon 0.25 -> at most 32 each", () => {
    expect(boundedCapacity(100, 4, 0.25)).toBe(32);
  });

  test("no server goes over the cap, and full owners pass keys on", () => {
    const keys = keyNames(100);
    const ring = buildRing(FOUR, 1);
    const plain = loadCounts(assignRing(ring, keys), FOUR);
    const bounded = assignBounded(ring, FOUR, keys, 0.25);
    const loads = loadCounts(bounded, FOUR);
    expect(Math.max(...plain)).toBeGreaterThan(32);
    expect(Math.max(...loads)).toBeLessThanOrEqual(32);
    expect(loads.reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(bounded.some(item => item.overflow)).toBe(true);
  });
});

describe("helpers", () => {
  test("loadStats reports balance against the mean", () => {
    expect(loadStats([10, 10, 20, 40])).toMatchObject({
      mean: 20,
      max: 40,
      min: 10,
      maxOverMean: 2,
    });
    expect(loadStats([]).mean).toBe(0);
  });

  test("nextServerName picks the first unused name", () => {
    expect(nextServerName(["A", "C"])).toBe("B");
    expect(nextServerName(["A", "B", "C", "D", "E", "F", "G", "H"])).toBe(null);
  });
});
