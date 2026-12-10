/**
 * Every scenario the stepper can show, by id. A post passes ids, not
 * scenario objects, because island props must be serializable and a
 * scenario may hold an invariant function.
 */
import {
  accountWriteSkew,
  atomicUpdate,
  dirtyRead,
  forUpdate,
  lostUpdate,
  nonRepeatableRead,
  phantom,
} from "./scenarios/isolationScenarios";
import {
  insertDeadlock,
  nonUniqueEquality,
  rangePhantom,
  uniqueSearch,
} from "./scenarios/innodbScenarios";
import {
  onCallForUpdate,
  onCallWriteSkew,
  snapshotVersions,
} from "./scenarios/mvccScenarios";
import {
  onCall2pl,
  onCallSsi,
  ssiFalsePositive,
} from "./scenarios/serializabilityScenarios";
import type { TxScenario } from "./txTypes";

export const TX_SCENARIOS = {
  "dirty-read": dirtyRead,
  "non-repeatable-read": nonRepeatableRead,
  phantom,
  "lost-update": lostUpdate,
  "account-write-skew": accountWriteSkew,
  "for-update": forUpdate,
  "atomic-update": atomicUpdate,
  "snapshot-versions": snapshotVersions,
  "on-call-write-skew": onCallWriteSkew,
  "on-call-for-update": onCallForUpdate,
  "range-phantom": rangePhantom,
  "non-unique-equality": nonUniqueEquality,
  "unique-search": uniqueSearch,
  "insert-deadlock": insertDeadlock,
  "on-call-2pl": onCall2pl,
  "on-call-ssi": onCallSsi,
  "ssi-false-positive": ssiFalsePositive,
} as const satisfies Record<string, TxScenario>;

export type TxScenarioId = keyof typeof TX_SCENARIOS;

export function findTxScenario(id: string): TxScenario | undefined {
  return (TX_SCENARIOS as Record<string, TxScenario>)[id];
}
