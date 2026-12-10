import {
  ENDPOINTSLICE_UPDATE_SECONDS,
  KUBE_PROXY_SYNC_SECONDS,
  SCHEDULE_SECONDS,
} from "../k8sTiming";
import {
  buildTimeline,
  describeIntervals,
  formatSeconds,
  intersectIntervals,
  mergeIntervals,
  subtractIntervals,
  type Interval,
  type TimelineScenario,
} from "../timelineModel";
import { buildNodeLanes } from "./nodeHeartbeatLanes";

/**
 * A node stops renewing its Lease right after t=0 (the last renewal, seen by
 * the node lifecycle controller on its monitor pass at t=0).
 *
 * - The controller checks every `--node-monitor-period`; on the first pass at
 *   least `--node-monitor-grace-period` after the last observed renewal it
 *   sets Ready=Unknown, adds the `unreachable` NoExecute/NoSchedule taints and
 *   marks the node's Pods Ready=False in the same pass.
 * - The taint eviction controller deletes a Pod `tolerationSeconds` after the
 *   taint was added (DefaultTolerationSeconds: 300), unless the taint is gone.
 * - A ReplicaSet replaces a deleted (Terminating) Pod at once; a StatefulSet
 *   waits until the old Pod object is really gone.
 * - When the kubelet returns it renews the Lease and reports Ready itself; the
 *   controller removes the taints on its next pass.
 */

export type NodeFailure = "power-off" | "kubelet-stop";
export type Workload = "deployment" | "statefulset";

export type NodeSettings = {
  readonly failure: NodeFailure;
  readonly workload: Workload;
  readonly monitorPeriodSeconds: number;
  readonly gracePeriodSeconds: number;
  readonly tolerationSeconds: number;
  /** When the kubelet (or the whole node) comes back; null = never. */
  readonly recoverAtSeconds: number | null;
  /** Container start to Ready, for a replacement or a restarted container. */
  readonly podStartSeconds: number;
};

export type NodeTimes = {
  /** Ready=Unknown, taint and Pod Ready=False; null if it came back first. */
  readonly unknownAt: number | null;
  /** Controller pass that sees the kubelet again and removes the taint. */
  readonly taintRemovedAt: number | null;
  /** Taint eviction deletes the Pod; null if the taint was removed first. */
  readonly evictAt: number | null;
  /** Old Pod object finally removed (needs the kubelet back). */
  readonly oldPodGoneAt: number | null;
  readonly replacementCreatedAt: number | null;
  readonly replacementReadyAt: number | null;
  /** Old Pod Ready=True as the API server records it. */
  readonly oldPodReady: readonly Interval[];
  /** Old Pod containers really able to answer. */
  readonly oldServing: readonly Interval[];
  /** kube-proxy still sends traffic to the old Pod. */
  readonly oldRouted: readonly Interval[];
  readonly deadTraffic: readonly Interval[];
  /** Old and replacement containers run at the same time. */
  readonly duplicate: readonly Interval[];
};

export type NodeResult = NodeTimes & { readonly scenario: TimelineScenario };

/** A returning kubelet stops the deleted Pod's containers this fast. */
const STOP_SECONDS = 1;
const ENDPOINT_DELAY_SECONDS =
  ENDPOINTSLICE_UPDATE_SECONDS + KUBE_PROXY_SYNC_SECONDS;
const TAIL_SECONDS = 30;
const TARGET_TRACK_PX = 1000;
const MIN_PIXELS_PER_SECOND = 1.6;
const MAX_PIXELS_PER_SECOND = 12;

/** First monitor pass at or after `time` (passes run at 0, P, 2P, ...). */
export function passAtOrAfter(time: number, period: number): number {
  return Math.ceil(time / period) * period;
}

function unknownTime(settings: NodeSettings): number | null {
  const { gracePeriodSeconds, monitorPeriodSeconds, recoverAtSeconds } =
    settings;
  const unknownAt = passAtOrAfter(gracePeriodSeconds, monitorPeriodSeconds);
  if (recoverAtSeconds === null) return unknownAt;
  const seenAgain = passAtOrAfter(recoverAtSeconds, monitorPeriodSeconds);
  return unknownAt < seenAgain ? unknownAt : null;
}

/** When the old Pod is Ready again after the kubelet came back. */
function readyAgainAt(settings: NodeSettings, recover: number): number {
  return settings.failure === "power-off"
    ? recover + settings.podStartSeconds
    : recover;
}

function oldPodReadyIntervals(
  settings: NodeSettings,
  unknownAt: number | null,
  evictAt: number | null
): Interval[] {
  const recover = settings.recoverAtSeconds;
  if (unknownAt !== null) {
    const back =
      recover !== null && evictAt === null
        ? [{ start: readyAgainAt(settings, recover), end: Infinity }]
        : [];
    return mergeIntervals([{ start: 0, end: unknownAt }, ...back]);
  }
  // Back before the controller noticed: only a rebooted node reports the
  // Pod not ready while its containers restart.
  if (recover === null || settings.failure === "kubelet-stop") {
    return [{ start: 0, end: Infinity }];
  }
  return mergeIntervals([
    { start: 0, end: recover },
    { start: readyAgainAt(settings, recover), end: Infinity },
  ]);
}

function oldServingIntervals(
  settings: NodeSettings,
  evictAt: number | null,
  oldPodGoneAt: number | null
): Interval[] {
  if (settings.failure === "kubelet-stop") {
    return [{ start: 0, end: oldPodGoneAt ?? Infinity }];
  }
  const recover = settings.recoverAtSeconds;
  if (recover === null || evictAt !== null) return [];
  return [{ start: readyAgainAt(settings, recover), end: Infinity }];
}

/** Endpoints follow Ready with the EndpointSlice + kube-proxy delay. */
function routedIntervals(ready: readonly Interval[]): Interval[] {
  return mergeIntervals(
    ready.map(interval => ({
      start: interval.start === 0 ? 0 : interval.start + ENDPOINT_DELAY_SECONDS,
      end: interval.end + ENDPOINT_DELAY_SECONDS,
    }))
  );
}

function oldPodGoneTime(
  settings: NodeSettings,
  evictAt: number | null
): number | null {
  const recover = settings.recoverAtSeconds;
  if (evictAt === null || recover === null) return null;
  const back = Math.max(recover, evictAt);
  return settings.failure === "kubelet-stop" ? back + STOP_SECONDS : back;
}

function evictTime(
  settings: NodeSettings,
  unknownAt: number | null,
  taintRemovedAt: number | null
): number | null {
  if (unknownAt === null) return null;
  const evictAt = unknownAt + settings.tolerationSeconds;
  return taintRemovedAt === null || evictAt < taintRemovedAt ? evictAt : null;
}

export function computeNodeTimes(settings: NodeSettings): NodeTimes {
  const unknownAt = unknownTime(settings);
  const recover = settings.recoverAtSeconds;
  const taintRemovedAt =
    unknownAt !== null && recover !== null
      ? passAtOrAfter(recover, settings.monitorPeriodSeconds)
      : null;
  const evictAt = evictTime(settings, unknownAt, taintRemovedAt);
  const oldPodGoneAt = oldPodGoneTime(settings, evictAt);
  const replacementCreatedAt =
    settings.workload === "deployment" ? evictAt : oldPodGoneAt;
  const replacementReadyAt =
    replacementCreatedAt === null
      ? null
      : replacementCreatedAt + SCHEDULE_SECONDS + settings.podStartSeconds;
  const oldPodReady = oldPodReadyIntervals(settings, unknownAt, evictAt);
  const oldServing = oldServingIntervals(settings, evictAt, oldPodGoneAt);
  const oldRouted = routedIntervals(oldPodReady);
  const replacementRunning =
    replacementCreatedAt === null
      ? []
      : [{ start: replacementCreatedAt + SCHEDULE_SECONDS, end: Infinity }];
  return {
    unknownAt,
    taintRemovedAt,
    evictAt,
    oldPodGoneAt,
    replacementCreatedAt,
    replacementReadyAt,
    oldPodReady,
    oldServing,
    oldRouted,
    deadTraffic: subtractIntervals(oldRouted, oldServing),
    duplicate: intersectIntervals(oldServing, replacementRunning),
  };
}

function durationFor(times: NodeTimes, settings: NodeSettings): number {
  const candidates = [
    settings.gracePeriodSeconds + 20,
    times.unknownAt,
    times.evictAt,
    times.oldPodGoneAt,
    times.replacementReadyAt,
    times.taintRemovedAt,
    settings.recoverAtSeconds,
  ].filter((time): time is number => time !== null);
  return Math.ceil(Math.max(...candidates) + TAIL_SECONDS);
}

function factValue(time: number | null, none: string): string {
  return time === null ? none : formatSeconds(time);
}

export function simulateNodeHeartbeat(settings: NodeSettings): NodeResult {
  const times = computeNodeTimes(settings);
  const duration = durationFor(times, settings);
  const scenario = buildTimeline({
    duration,
    pixelsPerSecond: Math.min(
      MAX_PIXELS_PER_SECOND,
      Math.max(MIN_PIXELS_PER_SECOND, TARGET_TRACK_PX / duration)
    ),
    lanes: buildNodeLanes(times, settings),
    dangers: [
      ...times.deadTraffic.map(interval => ({
        ...interval,
        label: "kube-proxy가 응답 없는 Pod로 트래픽을 보냄",
      })),
      ...times.duplicate.map(interval => ({
        ...interval,
        label: "같은 일을 하는 Pod가 두 벌 실행 중",
      })),
    ],
    facts: [
      {
        label: "Ready=Unknown 판정",
        value: factValue(times.unknownAt, "판정 전에 복귀"),
        tone: times.unknownAt === null ? "ok" : "error",
      },
      {
        label: "Pod 삭제 요청",
        value: factValue(times.evictAt, "없음"),
        tone: times.evictAt === null ? "ok" : "warn",
      },
      {
        label: "응답 없는 Pod로 트래픽",
        value: describeIntervals(times.deadTraffic),
        tone: times.deadTraffic.length > 0 ? "error" : "ok",
      },
      {
        label: "대체 Pod Ready",
        value: factValue(times.replacementReadyAt, "없음"),
      },
      ...(times.duplicate.length > 0
        ? [
            {
              label: "Pod 두 벌 실행",
              value: describeIntervals(times.duplicate),
              tone: "error" as const,
            },
          ]
        : []),
    ],
  });
  return { ...times, scenario };
}

export type NodePresetId =
  | "article"
  | "kubelet-stop"
  | "flap"
  | "statefulset"
  | "short";

export type NodePreset = {
  readonly id: NodePresetId;
  readonly label: string;
  readonly settings: NodeSettings;
};

const ARTICLE_SETTINGS: NodeSettings = {
  failure: "power-off",
  workload: "deployment",
  monitorPeriodSeconds: 5,
  gracePeriodSeconds: 50,
  tolerationSeconds: 300,
  recoverAtSeconds: null,
  podStartSeconds: 10,
};

export const NODE_PRESETS: readonly NodePreset[] = [
  {
    id: "article",
    label: "기본값 (전원 꺼짐)",
    settings: ARTICLE_SETTINGS,
  },
  {
    id: "kubelet-stop",
    label: "7절 kubelet만 멈춤, 420초에 복귀",
    settings: {
      ...ARTICLE_SETTINGS,
      failure: "kubelet-stop",
      recoverAtSeconds: 420,
    },
  },
  {
    id: "flap",
    label: "120초 만에 복귀",
    settings: {
      ...ARTICLE_SETTINGS,
      failure: "kubelet-stop",
      recoverAtSeconds: 120,
    },
  },
  {
    id: "statefulset",
    label: "7절 StatefulSet",
    settings: { ...ARTICLE_SETTINGS, workload: "statefulset" },
  },
  {
    id: "short",
    label: "grace 40, toleration 30",
    settings: {
      ...ARTICLE_SETTINGS,
      gracePeriodSeconds: 40,
      tolerationSeconds: 30,
    },
  },
];

export function findNodePreset(id: NodePresetId): NodePreset {
  return NODE_PRESETS.find(preset => preset.id === id) ?? NODE_PRESETS[0];
}
