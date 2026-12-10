/**
 * Kafka's default key partitioning (BuiltInPartitioner.partitionForKey):
 * `toPositive(murmur2(keyBytes)) % numPartitions`, with murmur2 ported from
 * org.apache.kafka.common.utils.Utils. Keys are serialized as UTF-8, like
 * StringSerializer does.
 */

const SEED = 0x9747b28c;
const M = 0x5bd1e995;
const R = 24;

/** 32-bit signed murmur2 hash, same result as `Utils.murmur2` in Java. */
export function murmur2(data: Uint8Array): number {
  const length = data.length;
  let h = SEED ^ length;
  const length4 = length >> 2;
  for (let i = 0; i < length4; i++) {
    const i4 = i << 2;
    let k =
      data[i4] |
      (data[i4 + 1] << 8) |
      (data[i4 + 2] << 16) |
      (data[i4 + 3] << 24);
    k = Math.imul(k, M);
    k ^= k >>> R;
    k = Math.imul(k, M);
    h = Math.imul(h, M);
    h ^= k;
  }
  const index = length4 << 2;
  const rest = length - index;
  if (rest === 3) h ^= data[index + 2] << 16;
  if (rest >= 2) h ^= data[index + 1] << 8;
  if (rest >= 1) {
    h ^= data[index];
    h = Math.imul(h, M);
  }
  h ^= h >>> 13;
  h = Math.imul(h, M);
  h ^= h >>> 15;
  return h | 0;
}

/** `Utils.toPositive`: clears the sign bit (not Math.abs). */
export function toPositive(value: number): number {
  return value & 0x7fffffff;
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export type KeyPlacement = {
  readonly key: string;
  readonly hash: number;
  readonly positive: number;
  readonly partition: number;
};

export function partitionForKey(key: string, partitions: number): KeyPlacement {
  const hash = murmur2(utf8(key));
  const positive = toPositive(hash);
  return { key, hash, positive, partition: positive % partitions };
}
