/**
 * Presets that follow the examples of the Kafka posts.
 */
import type { Strategy } from "./assignors";
import type { InitialLayout } from "./rebalance";
import type { ReplicationAction } from "./replication";

export const MAX_PARTITIONS = 24;
export const MAX_MEMBERS = 8;

export function memberNames(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `C${index + 1}`);
}

export type RebalancePresetId = "sec3" | "sec5" | "sec6";

export type RebalanceSettings = {
  readonly partitions: number;
  readonly memberCount: number;
  /** "add" or the member that crashes, e.g. "C1". */
  readonly change: string;
  readonly strategy: Strategy;
  readonly initial: InitialLayout;
};

export const REBALANCE_PRESETS: readonly {
  readonly id: RebalancePresetId;
  readonly label: string;
  readonly settings: RebalanceSettings;
}[] = [
  {
    id: "sec3",
    label: "3절: 4개 중 C1 장애",
    settings: {
      partitions: 12,
      memberCount: 4,
      change: "C1",
      strategy: "sticky",
      initial: "roundrobin",
    },
  },
  {
    id: "sec5",
    label: "5절: Range에서 C1 장애",
    settings: {
      partitions: 12,
      memberCount: 3,
      change: "C1",
      strategy: "range",
      initial: "range",
    },
  },
  {
    id: "sec6",
    label: "6절: C4 합류",
    settings: {
      partitions: 12,
      memberCount: 3,
      change: "add",
      strategy: "sticky",
      initial: "range",
    },
  },
];

export function findRebalancePreset(id: string | undefined) {
  return (
    REBALANCE_PRESETS.find(preset => preset.id === id) ?? REBALANCE_PRESETS[0]
  );
}

export const DEFAULT_KEYS = "user_123, user_456, user_789, user_1, order_1001";

export type ReplicationPresetId =
  | "leader-crash"
  | "isr-shrink"
  | "acks-one-loss"
  | "acks-all-safe"
  | "min-isr";

export const REPLICATION_PRESETS: readonly {
  readonly id: ReplicationPresetId;
  readonly label: string;
  readonly minIsr: number;
  readonly actions: readonly ReplicationAction[];
}[] = [
  {
    id: "leader-crash",
    label: "리더 Broker 0 장애",
    minIsr: 1,
    actions: [
      { kind: "write", acks: "all" },
      { kind: "write", acks: "all" },
      { kind: "crash", broker: 0 },
      { kind: "write", acks: "all" },
      { kind: "restart", broker: 0 },
      { kind: "fetch" },
    ],
  },
  {
    id: "isr-shrink",
    label: "Broker 1이 느려짐",
    minIsr: 1,
    actions: [
      { kind: "slow", broker: 1, slow: true },
      { kind: "write", acks: "all" },
      { kind: "lag-timeout" },
      { kind: "slow", broker: 1, slow: false },
      { kind: "fetch" },
    ],
  },
  {
    id: "acks-one-loss",
    label: "acks=1 직후 리더 장애",
    minIsr: 1,
    actions: [
      { kind: "write", acks: "1" },
      { kind: "fetch" },
      { kind: "write", acks: "1" },
      { kind: "crash", broker: 0 },
    ],
  },
  {
    id: "acks-all-safe",
    label: "acks=all 직후 리더 장애",
    minIsr: 1,
    actions: [
      { kind: "write", acks: "all" },
      { kind: "fetch" },
      { kind: "write", acks: "all" },
      { kind: "crash", broker: 0 },
    ],
  },
  {
    id: "min-isr",
    label: "min.insync.replicas=2",
    minIsr: 2,
    actions: [
      { kind: "crash", broker: 2 },
      { kind: "write", acks: "all" },
      { kind: "crash", broker: 1 },
      { kind: "write", acks: "all" },
      { kind: "write", acks: "1" },
    ],
  },
];

export function findReplicationPreset(id: string | undefined) {
  return (
    REPLICATION_PRESETS.find(preset => preset.id === id) ??
    REPLICATION_PRESETS[0]
  );
}
