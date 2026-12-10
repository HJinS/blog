export type HashRingMode = "ring" | "compare";
export type HashRingPresetId = "ring" | "modulo" | "bounded";

export type HashRingState = {
  readonly mode: HashRingMode;
  readonly servers: readonly string[];
  readonly vnodes: number;
  readonly keyCount: number;
  /** 0 turns bounded loads off; otherwise c = 1 + epsilon. */
  readonly epsilon: number;
  /** Servers and vnodes before the last change, to count moved keys. */
  readonly previous: {
    readonly servers: readonly string[];
    readonly vnodes: number;
    readonly label: string;
  } | null;
};

export type HashRingPreset = {
  readonly id: HashRingPresetId;
  readonly label: string;
  readonly state: HashRingState;
};

export const VNODE_CHOICES: readonly number[] = [1, 3, 10, 50, 100, 200];
export const KEY_CHOICES: readonly number[] = [20, 50, 100, 200, 500, 1000];
export const EPSILON_CHOICES: readonly number[] = [0, 0.25, 0.5, 1];

export const HASH_RING_PRESETS: readonly HashRingPreset[] = [
  {
    id: "ring",
    label: "A, B, C에 D 추가",
    state: {
      mode: "ring",
      servers: ["A", "B", "C", "D"],
      vnodes: 1,
      keyCount: 50,
      epsilon: 0,
      previous: { servers: ["A", "B", "C"], vnodes: 1, label: "D 추가" },
    },
  },
  {
    id: "modulo",
    label: "4대 -> 5대, hash % N과 비교",
    state: {
      mode: "compare",
      servers: ["A", "B", "C", "D", "E"],
      vnodes: 100,
      keyCount: 1000,
      epsilon: 0,
      previous: { servers: ["A", "B", "C", "D"], vnodes: 100, label: "E 추가" },
    },
  },
  {
    id: "bounded",
    label: "bounded loads (4대, 100개, ε 0.25)",
    state: {
      mode: "ring",
      servers: ["A", "B", "C", "D"],
      vnodes: 1,
      keyCount: 100,
      epsilon: 0.25,
      previous: null,
    },
  },
];

export function findHashRingPreset(
  id: HashRingPresetId | undefined
): HashRingPreset {
  return (
    HASH_RING_PRESETS.find(preset => preset.id === id) ?? HASH_RING_PRESETS[0]
  );
}
