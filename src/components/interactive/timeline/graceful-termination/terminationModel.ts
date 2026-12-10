import {
  ENDPOINTSLICE_UPDATE_SECONDS,
  MIN_STOP_GRACE_SECONDS,
} from "../k8sTiming";
import {
  buildTimeline,
  describeIntervals,
  formatSeconds,
  segmentsFromChanges,
  type Interval,
  type Lane,
  type StateChange,
  type TimelineEvent,
  type TimelineScenario,
} from "../timelineModel";

/**
 * Pod deletion as two races that start together at t=0: the kubelet path
 * (preStop -> SIGTERM -> grace period -> SIGKILL) and the endpoint path
 * (EndpointSlice -> kube-proxy, Ingress/LB).
 *
 * kubelet rules (kuberuntime `killContainer`):
 * - preStop runs for at most the grace period; then it is abandoned.
 * - SIGTERM follows preStop; the container gets the rest of the grace period,
 *   but never less than 2 seconds; SIGKILL after that.
 * The app is assumed to stop taking new connections at SIGTERM and to exit
 * after `drainSeconds` (unless it ignores SIGTERM, the PID 1 case).
 */

export type TerminationSettings = {
  readonly preStopSeconds: number;
  readonly drainSeconds: number;
  readonly gracePeriodSeconds: number;
  /** EndpointSlice update -> kube-proxy rules rewritten. */
  readonly kubeProxyDelaySeconds: number;
  /** EndpointSlice update -> Ingress controller / LB backend removed. */
  readonly lbDelaySeconds: number;
  readonly ignoresSigterm: boolean;
};

export type TerminationTimes = {
  readonly sigtermAt: number;
  readonly sigkillAt: number;
  /** When the container process is gone. */
  readonly exitAt: number;
  readonly killed: boolean;
  readonly preStopCut: boolean;
  readonly endpointSliceAt: number;
  readonly kubeProxyAt: number;
  readonly lbAt: number;
  /** Requests through kube-proxy that reach a Pod no longer serving. */
  readonly clusterFailures: readonly Interval[];
  /** Requests through Ingress/LB that reach a Pod no longer serving. */
  readonly lbFailures: readonly Interval[];
};

export type TerminationResult = TerminationTimes & {
  readonly scenario: TimelineScenario;
};

const TAIL_SECONDS = 3;
const MIN_DURATION_SECONDS = 10;
const PIXELS_PER_SECOND = 18;

/** Traffic still routed after the app stopped accepting it. */
function failureWindow(sigtermAt: number, removedAt: number): Interval[] {
  return removedAt > sigtermAt ? [{ start: sigtermAt, end: removedAt }] : [];
}

export function computeTerminationTimes(
  settings: TerminationSettings
): TerminationTimes {
  const grace = Math.max(settings.gracePeriodSeconds, 1);
  const preStopCut = settings.preStopSeconds > grace;
  const sigtermAt = Math.min(settings.preStopSeconds, grace);
  const stopWindow = Math.max(grace - sigtermAt, MIN_STOP_GRACE_SECONDS);
  const sigkillAt = sigtermAt + stopWindow;
  const selfExitAt = settings.ignoresSigterm
    ? Infinity
    : sigtermAt + settings.drainSeconds;
  const killed = selfExitAt > sigkillAt;
  const exitAt = Math.min(selfExitAt, sigkillAt);
  const endpointSliceAt = ENDPOINTSLICE_UPDATE_SECONDS;
  const kubeProxyAt = endpointSliceAt + settings.kubeProxyDelaySeconds;
  const lbAt = endpointSliceAt + settings.lbDelaySeconds;
  return {
    sigtermAt,
    sigkillAt,
    exitAt,
    killed,
    preStopCut,
    endpointSliceAt,
    kubeProxyAt,
    lbAt,
    clusterFailures: failureWindow(sigtermAt, kubeProxyAt),
    lbFailures: failureWindow(sigtermAt, lbAt),
  };
}

function apiLane(times: TerminationTimes, grace: number): Lane {
  const changes: StateChange[] = [
    { time: 0, label: "Terminating (deletionTimestamp)", tone: "warn" },
    { time: times.exitAt, label: "Pod 객체 삭제됨", tone: "neutral" },
  ];
  return {
    id: "api",
    label: "API 서버",
    segments: segmentsFromChanges(changes, Infinity),
    events: [
      {
        time: 0,
        label: `DELETE 요청, deletionTimestamp와 grace ${grace}초 기록`,
        tone: "active",
        mark: "D",
      },
      {
        time: times.exitAt,
        label: "컨테이너 정리 완료, Pod 객체 최종 삭제",
        tone: "neutral",
      },
    ],
  };
}

function kubeletEvents(
  times: TerminationTimes,
  settings: TerminationSettings
): TimelineEvent[] {
  const preStop: TimelineEvent[] =
    settings.preStopSeconds > 0
      ? [{ time: 0, label: "preStop 훅 실행 시작", tone: "active", mark: "P" }]
      : [];
  const cut: TimelineEvent[] = times.preStopCut
    ? [
        {
          time: times.sigtermAt,
          label: `grace ${settings.gracePeriodSeconds}초 소진, preStop을 끝까지 기다리지 않고 SIGTERM (최소 ${MIN_STOP_GRACE_SECONDS}초 유예)`,
          tone: "error",
        },
      ]
    : [];
  const kill: TimelineEvent[] = times.killed
    ? [
        {
          time: times.sigkillAt,
          label: "유예 끝, SIGKILL",
          tone: "error",
          mark: "K",
        },
      ]
    : [];
  return [
    ...preStop,
    ...cut,
    {
      time: times.sigtermAt,
      label: "컨테이너 PID 1에 SIGTERM",
      tone: "warn",
      mark: "T",
    },
    ...kill,
  ];
}

function kubeletLane(
  times: TerminationTimes,
  settings: TerminationSettings
): Lane {
  const preStop: StateChange[] =
    settings.preStopSeconds > 0
      ? [
          {
            time: 0,
            label: times.preStopCut
              ? `preStop sleep ${settings.preStopSeconds}초 (grace에서 끊김)`
              : `preStop sleep ${settings.preStopSeconds}초`,
            tone: "active",
          },
        ]
      : [];
  const changes: StateChange[] = [
    ...preStop,
    {
      time: times.sigtermAt,
      label: `SIGTERM 보냄, SIGKILL까지 ${formatSeconds(times.sigkillAt - times.sigtermAt)}`,
      tone: "warn",
    },
    { time: times.exitAt, label: "정리 끝", tone: "neutral" },
  ];
  return {
    id: "kubelet",
    label: "kubelet",
    segments: segmentsFromChanges(changes, Infinity),
    events: kubeletEvents(times, settings),
  };
}

function exitEvent(
  times: TerminationTimes,
  settings: TerminationSettings
): TimelineEvent {
  if (!times.killed) {
    return {
      time: times.exitAt,
      label: `drain ${settings.drainSeconds}초 끝, 스스로 종료 (exit 0 또는 143)`,
      tone: "ok",
      mark: "✓",
    };
  }
  return {
    time: times.exitAt,
    label: settings.ignoresSigterm
      ? "SIGTERM을 처리하지 않아 grace 끝까지 버티다 SIGKILL (exit 137)"
      : `drain ${settings.drainSeconds}초를 못 마치고 SIGKILL (exit 137), 진행 중 요청 끊김`,
    tone: "error",
    mark: "✗",
  };
}

function containerLane(
  times: TerminationTimes,
  settings: TerminationSettings
): Lane {
  const changes: StateChange[] = [
    { time: 0, label: "요청 처리 중", tone: "ok" },
    {
      time: times.sigtermAt,
      label: settings.ignoresSigterm
        ? "SIGTERM 무시, drain 없이 계속 실행"
        : "drain 중, 새 연결 거부",
      tone: "warn",
    },
    {
      time: times.exitAt,
      label: times.killed ? "SIGKILL로 종료 (137)" : "종료",
      tone: times.killed ? "error" : "neutral",
    },
  ];
  return {
    id: "container",
    label: "컨테이너 (앱)",
    segments: segmentsFromChanges(changes, Infinity),
    events: [exitEvent(times, settings)],
  };
}

function endpointSliceLane(times: TerminationTimes): Lane {
  const changes: StateChange[] = [
    { time: 0, label: "ready=true", tone: "ok" },
    {
      time: times.endpointSliceAt,
      label: "ready=false, terminating=true",
      tone: "warn",
    },
    { time: times.exitAt, label: "엔드포인트 삭제", tone: "neutral" },
  ];
  return {
    id: "endpointslice",
    label: "EndpointSlice",
    segments: segmentsFromChanges(changes, Infinity),
    events: [
      {
        time: times.endpointSliceAt,
        label: "EndpointSlice 컨트롤러가 조건 갱신 (ready=false)",
        tone: "warn",
        mark: "E",
      },
    ],
  };
}

function routingLane(
  id: string,
  label: string,
  removedAt: number,
  sigtermAt: number
): Lane {
  const late = removedAt > sigtermAt;
  const changes: StateChange[] = [
    { time: 0, label: "이 Pod로 전달", tone: "ok" },
    ...(late
      ? [
          {
            time: sigtermAt,
            label: "종료 중인 Pod로 전달 (실패)",
            tone: "error" as const,
          },
        ]
      : []),
    { time: removedAt, label: "백엔드에서 제외", tone: "neutral" },
  ];
  return {
    id,
    label,
    segments: segmentsFromChanges(changes, Infinity),
    events: [
      {
        time: removedAt,
        label: late
          ? `${label}가 SIGTERM 뒤에야 이 Pod를 뺌`
          : `${label}가 SIGTERM 전에 이 Pod를 뺌`,
        tone: late ? "error" : "ok",
        mark: "R",
      },
    ],
  };
}

function durationFor(times: TerminationTimes): number {
  const last = Math.max(times.exitAt, times.lbAt, times.kubeProxyAt);
  return Math.max(Math.ceil(last) + TAIL_SECONDS, MIN_DURATION_SECONDS);
}

export function simulateTermination(
  settings: TerminationSettings
): TerminationResult {
  const times = computeTerminationTimes(settings);
  const exitLabel = times.killed
    ? `${formatSeconds(times.sigkillAt)}에 SIGKILL (137)`
    : `${formatSeconds(times.exitAt)}에 스스로 종료`;
  const scenario = buildTimeline({
    duration: durationFor(times),
    pixelsPerSecond: PIXELS_PER_SECOND,
    lanes: [
      apiLane(times, settings.gracePeriodSeconds),
      kubeletLane(times, settings),
      containerLane(times, settings),
      endpointSliceLane(times),
      routingLane(
        "kube-proxy",
        "kube-proxy (iptables)",
        times.kubeProxyAt,
        times.sigtermAt
      ),
      routingLane("lb", "Ingress/LB", times.lbAt, times.sigtermAt),
    ],
    dangers: [
      ...times.clusterFailures.map(interval => ({
        ...interval,
        label: "kube-proxy가 아직 이 Pod로 보냄: 클러스터 안 요청 실패",
      })),
      ...times.lbFailures.map(interval => ({
        ...interval,
        label: "Ingress/LB가 아직 이 Pod로 보냄: 502",
      })),
    ],
    facts: [
      { label: "SIGTERM", value: formatSeconds(times.sigtermAt) },
      {
        label: "컨테이너 종료",
        value: exitLabel,
        tone: times.killed ? "error" : "ok",
      },
      {
        label: "kube-proxy 경유 실패 구간",
        value: describeIntervals(times.clusterFailures),
        tone: times.clusterFailures.length > 0 ? "error" : "ok",
      },
      {
        label: "Ingress/LB 경유 502 구간",
        value: describeIntervals(times.lbFailures),
        tone: times.lbFailures.length > 0 ? "error" : "ok",
      },
    ],
  });
  return { ...times, scenario };
}

export type TerminationPresetId =
  | "article"
  | "no-prestop"
  | "budget-good"
  | "budget-bad"
  | "prestop-over-grace"
  | "pid1";

export type TerminationPreset = {
  readonly id: TerminationPresetId;
  readonly label: string;
  readonly settings: TerminationSettings;
};

const ARTICLE_SETTINGS: TerminationSettings = {
  preStopSeconds: 8,
  drainSeconds: 5,
  gracePeriodSeconds: 20,
  kubeProxyDelaySeconds: 1,
  lbDelaySeconds: 5,
  ignoresSigterm: false,
};

export const TERMINATION_PRESETS: readonly TerminationPreset[] = [
  {
    id: "article",
    label: "3절 실습 (preStop 8, grace 20)",
    settings: ARTICLE_SETTINGS,
  },
  {
    id: "no-prestop",
    label: "preStop 없음",
    settings: {
      ...ARTICLE_SETTINGS,
      preStopSeconds: 0,
      gracePeriodSeconds: 30,
    },
  },
  {
    id: "budget-good",
    label: "5절 good (10 + 15 ≤ 30)",
    settings: {
      ...ARTICLE_SETTINGS,
      preStopSeconds: 10,
      drainSeconds: 15,
      gracePeriodSeconds: 30,
    },
  },
  {
    id: "budget-bad",
    label: "5절 bad (20 + 15 > 30)",
    settings: {
      ...ARTICLE_SETTINGS,
      preStopSeconds: 20,
      drainSeconds: 15,
      gracePeriodSeconds: 30,
    },
  },
  {
    id: "prestop-over-grace",
    label: "preStop 40 > grace 30",
    settings: {
      ...ARTICLE_SETTINGS,
      preStopSeconds: 40,
      gracePeriodSeconds: 30,
    },
  },
  {
    id: "pid1",
    label: "6절 PID 1 (SIGTERM 무시)",
    settings: {
      ...ARTICLE_SETTINGS,
      preStopSeconds: 0,
      gracePeriodSeconds: 15,
      ignoresSigterm: true,
    },
  },
];

export function findTerminationPreset(
  id: TerminationPresetId
): TerminationPreset {
  return (
    TERMINATION_PRESETS.find(preset => preset.id === id) ??
    TERMINATION_PRESETS[0]
  );
}
