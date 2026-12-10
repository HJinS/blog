import { LEASE_RENEW_SECONDS, SCHEDULE_SECONDS } from "../k8sTiming";
import {
  isInside,
  segmentsFromChanges,
  statesAt,
  type Lane,
  type StateChange,
  type TimelineEvent,
} from "../timelineModel";
import type { NodeSettings, NodeTimes } from "./nodeHeartbeatModel";

/** Lanes of the node heartbeat timeline, drawn from computed times. */

function lane(
  id: string,
  label: string,
  changes: readonly StateChange[],
  events: readonly TimelineEvent[]
): Lane {
  return {
    id,
    label,
    segments: segmentsFromChanges(changes, Infinity),
    events,
  };
}

function present<T>(value: T | null, make: (value: T) => TimelineEvent) {
  return value === null ? [] : [make(value)];
}

function missedRenewals(
  times: NodeTimes,
  settings: NodeSettings
): TimelineEvent[] {
  const until = Math.min(
    settings.recoverAtSeconds ?? Infinity,
    times.unknownAt ?? Infinity
  );
  const count = Math.max(0, Math.ceil(until / LEASE_RENEW_SECONDS) - 1);
  return Array.from({ length: count }, (_, index) => ({
    time: (index + 1) * LEASE_RENEW_SECONDS,
    label: "갱신할 시각이 지났지만 Lease renewTime 그대로",
    tone: "warn",
    mark: "✗",
  }));
}

function kubeletLane(times: NodeTimes, settings: NodeSettings): Lane {
  const recover = settings.recoverAtSeconds;
  const down =
    settings.failure === "power-off"
      ? "노드 꺼짐, 갱신 없음"
      : "kubelet 멈춤, 갱신 없음";
  return lane(
    "kubelet",
    "kubelet (Lease)",
    statesAt([recover ?? Infinity], time =>
      recover !== null && time >= recover
        ? { label: `복귀, ${LEASE_RENEW_SECONDS}초마다 갱신`, tone: "ok" }
        : { label: down, tone: "error" }
    ),
    [
      {
        time: 0,
        label: "마지막 Lease 갱신 (컨트롤러가 이 시각에 관측)",
        tone: "ok",
        mark: "L",
      },
      ...missedRenewals(times, settings),
      ...present(recover, time => ({
        time,
        label: "kubelet 복귀, Lease 갱신과 Node Ready=True 보고",
        tone: "ok",
        mark: "L",
      })),
    ]
  );
}

function nodeReadyLane(times: NodeTimes, settings: NodeSettings): Lane {
  const { unknownAt } = times;
  const recover = settings.recoverAtSeconds;
  return lane(
    "node-ready",
    "Node Ready",
    statesAt([unknownAt ?? Infinity, recover ?? Infinity], time => {
      const unknown = unknownAt !== null && time >= unknownAt;
      const back = recover !== null && time >= recover;
      return unknown && !back
        ? { label: "Ready=Unknown (STATUS NotReady)", tone: "error" }
        : { label: "Ready=True", tone: "ok" };
    }),
    present(unknownAt, time => ({
      time,
      label: `마지막으로 관측한 갱신 뒤 ${settings.gracePeriodSeconds}초가 지난 첫 검사, Ready=Unknown`,
      tone: "error",
      mark: "U",
    }))
  );
}

function taintLane(times: NodeTimes): Lane {
  const { unknownAt, taintRemovedAt } = times;
  return lane(
    "taint",
    "Node taint",
    statesAt([unknownAt ?? Infinity, taintRemovedAt ?? Infinity], time => {
      const added = unknownAt !== null && time >= unknownAt;
      const removed = taintRemovedAt !== null && time >= taintRemovedAt;
      if (added && !removed) {
        return { label: "unreachable:NoExecute, NoSchedule", tone: "warn" };
      }
      return { label: removed ? "taint 제거" : "taint 없음", tone: "neutral" };
    }),
    [
      ...present(unknownAt, time => ({
        time,
        label: "node lifecycle 컨트롤러가 unreachable taint 추가",
        tone: "warn",
        mark: "+",
      })),
      ...present(taintRemovedAt, time => ({
        time,
        label: "복귀를 본 다음 검사에서 taint 제거",
        tone: "ok",
        mark: "-",
      })),
    ]
  );
}

function evictionLane(times: NodeTimes, settings: NodeSettings): Lane {
  const { unknownAt, evictAt, taintRemovedAt } = times;
  const end = evictAt ?? taintRemovedAt;
  const changes = statesAt(
    [unknownAt ?? Infinity, end ?? Infinity],
    (time): Omit<StateChange, "time"> => {
      if (unknownAt === null || time < unknownAt) {
        return { label: "할 일 없음", tone: "neutral" };
      }
      if (end === null || time < end) {
        return {
          label: `tolerationSeconds ${settings.tolerationSeconds}초 카운트다운`,
          tone: "warn",
        };
      }
      return evictAt === null
        ? { label: "taint 제거로 축출 취소", tone: "ok" }
        : { label: "Pod 삭제 요청함", tone: "neutral" };
    }
  );
  const events = [
    ...present(evictAt, time => ({
      time,
      label: `toleration ${settings.tolerationSeconds}초 지남, Pod 삭제 (deletionTimestamp)`,
      tone: "error" as const,
      mark: "E",
    })),
    ...(evictAt === null
      ? present(taintRemovedAt, time => ({
          time,
          label: "taint가 사라져 예약한 축출 취소",
          tone: "ok",
          mark: "C",
        }))
      : []),
  ];
  return lane("eviction", "taint eviction", changes, events);
}

function oldPodLane(times: NodeTimes): Lane {
  const { evictAt, oldPodGoneAt, oldPodReady } = times;
  const points = [
    ...oldPodReady.flatMap(interval => [interval.start, interval.end]),
    evictAt ?? Infinity,
    oldPodGoneAt ?? Infinity,
  ];
  const changes = statesAt(points, (time): Omit<StateChange, "time"> => {
    if (oldPodGoneAt !== null && time >= oldPodGoneAt) {
      return { label: "객체 삭제됨", tone: "neutral" };
    }
    if (evictAt !== null && time >= evictAt) {
      return { label: "Terminating (kubelet 응답 없음)", tone: "error" };
    }
    return isInside(oldPodReady, time)
      ? { label: "Ready=True", tone: "ok" }
      : { label: "Ready=False", tone: "warn" };
  });
  return lane("old-pod", "기존 Pod (API)", changes, [
    ...present(times.unknownAt, time => ({
      time,
      label: "컨트롤러가 이 노드의 Pod를 Ready=False로 표시",
      tone: "warn",
      mark: "N",
    })),
    ...present(oldPodGoneAt, time => ({
      time,
      label: "돌아온 kubelet이 컨테이너를 정리해 Pod 객체 삭제",
      tone: "neutral",
    })),
  ]);
}

function containerLane(times: NodeTimes, settings: NodeSettings): Lane {
  const recover = settings.recoverAtSeconds;
  const points = [
    ...times.oldServing.flatMap(interval => [interval.start, interval.end]),
    recover ?? Infinity,
  ];
  const changes = statesAt(points, (time): Omit<StateChange, "time"> => {
    if (isInside(times.oldServing, time)) {
      return settings.failure === "kubelet-stop"
        ? { label: "계속 실행 (컨트롤 플레인은 모름)", tone: "ok" }
        : { label: "실행", tone: "ok" };
    }
    if (settings.failure === "kubelet-stop") {
      return { label: "kubelet이 정지시킴", tone: "neutral" };
    }
    if (recover === null || time < recover) {
      return { label: "노드와 함께 꺼짐", tone: "error" };
    }
    return times.evictAt === null
      ? { label: "노드 부팅, 컨테이너 재시작 중", tone: "active" }
      : { label: "삭제된 Pod라 다시 띄우지 않음", tone: "neutral" };
  });
  return lane("old-containers", "기존 Pod 컨테이너", changes, []);
}

function routingLane(times: NodeTimes): Lane {
  const points = [...times.oldRouted, ...times.deadTraffic].flatMap(
    interval => [interval.start, interval.end]
  );
  const changes = statesAt(points, (time): Omit<StateChange, "time"> => {
    if (isInside(times.deadTraffic, time)) {
      return { label: "응답 없는 Pod로 전달", tone: "error" };
    }
    return isInside(times.oldRouted, time)
      ? { label: "기존 Pod로 전달", tone: "ok" }
      : { label: "기존 Pod 제외", tone: "neutral" };
  });
  const events: TimelineEvent[] = times.oldRouted
    .filter(interval => Number.isFinite(interval.end))
    .map(interval => ({
      time: interval.end,
      label: "EndpointSlice 갱신 뒤 kube-proxy가 기존 Pod를 뺌",
      tone: "warn",
      mark: "R",
    }));
  return lane("routing", "kube-proxy (엔드포인트)", changes, events);
}

function replacementLane(times: NodeTimes, settings: NodeSettings): Lane {
  const created = times.replacementCreatedAt;
  const scheduled = created === null ? null : created + SCHEDULE_SECONDS;
  const ready = times.replacementReadyAt;
  const waitsForOld =
    settings.workload === "statefulset" ? times.evictAt : null;
  const owner =
    settings.workload === "deployment" ? "ReplicaSet" : "StatefulSet";
  const points = [waitsForOld, created, scheduled, ready].map(
    time => time ?? Infinity
  );
  const changes = statesAt(points, (time): Omit<StateChange, "time"> => {
    if (ready !== null && time >= ready) return { label: "Ready", tone: "ok" };
    if (scheduled !== null && time >= scheduled) {
      return { label: "다른 노드에서 기동 중", tone: "active" };
    }
    if (created !== null && time >= created) {
      return { label: "생성, 스케줄링", tone: "active" };
    }
    if (waitsForOld !== null && time >= waitsForOld) {
      return { label: "옛 Pod가 사라질 때까지 만들지 않음", tone: "warn" };
    }
    return { label: "없음", tone: "neutral" };
  });
  return lane("replacement", `대체 Pod (${owner})`, changes, [
    ...present(created, time => ({
      time,
      label: `${owner} 컨트롤러가 대체 Pod 생성`,
      tone: "active",
      mark: "+",
    })),
    ...present(ready, time => ({
      time,
      label: "대체 Pod Ready",
      tone: "ok",
      mark: "R",
    })),
  ]);
}

export function buildNodeLanes(
  times: NodeTimes,
  settings: NodeSettings
): Lane[] {
  return [
    kubeletLane(times, settings),
    nodeReadyLane(times, settings),
    taintLane(times),
    evictionLane(times, settings),
    oldPodLane(times),
    containerLane(times, settings),
    routingLane(times),
    replacementLane(times, settings),
  ];
}
