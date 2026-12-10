import {
  buildTimeline,
  describeIntervals,
  formatSeconds,
  mergeIntervals,
  segmentsFromChanges,
  subtractIntervals,
  type Interval,
  type Lane,
  type StateChange,
  type TimelineEvent,
  type TimelineScenario,
} from "../timelineModel";
import {
  PROBE_KINDS,
  SLOW_RESPONSE_SECONDS,
  simulateProbes,
  type ContainerRecord,
  type ProbeKind,
  type ProbeRun,
  type ProbeSettings,
  type ReadyChange,
  type SimulationLog,
} from "./probeSimulation";

export type ProbeResult =
  | {
      readonly ok: true;
      readonly log: SimulationLog;
      /** Ready but the app cannot answer requests. */
      readonly failingTraffic: readonly Interval[];
      readonly scenario: TimelineScenario;
    }
  | { readonly ok: false; readonly errors: readonly string[] };

export const MIN_DURATION_SECONDS = 30;
export const MAX_DURATION_SECONDS = 600;
const MAX_PIXELS_PER_SECOND = 12;
const MIN_PIXELS_PER_SECOND = 5;
const TARGET_TRACK_PX = 1200;

const KIND_LABELS: Readonly<Record<ProbeKind, string>> = {
  startup: "startup",
  liveness: "liveness",
  readiness: "readiness",
};

export function validateProbeSettings(settings: ProbeSettings): string[] {
  const probeErrors = PROBE_KINDS.flatMap(kind => {
    const spec = settings[kind];
    if (!spec.enabled) return [];
    const name = `${KIND_LABELS[kind]} probe`;
    return [
      spec.periodSeconds < 1 && `${name}의 periodSeconds는 1 이상입니다.`,
      spec.timeoutSeconds < 1 && `${name}의 timeoutSeconds는 1 이상입니다.`,
      spec.failureThreshold < 1 && `${name}의 failureThreshold는 1 이상입니다.`,
      spec.successThreshold < 1 && `${name}의 successThreshold는 1 이상입니다.`,
      spec.initialDelaySeconds < 0 &&
        `${name}의 initialDelaySeconds는 0 이상입니다.`,
      kind !== "readiness" &&
        spec.successThreshold !== 1 &&
        `${name}의 successThreshold는 1만 허용됩니다.`,
    ].filter((error): error is string => typeof error === "string");
  });
  const rangeErrors = [
    settings.bootSeconds < 0 && "기동 시간은 0 이상입니다.",
    (settings.durationSeconds < MIN_DURATION_SECONDS ||
      settings.durationSeconds > MAX_DURATION_SECONDS) &&
      `보는 시간은 ${MIN_DURATION_SECONDS}~${MAX_DURATION_SECONDS}초입니다.`,
  ].filter((error): error is string => typeof error === "string");
  return [...probeErrors, ...rangeErrors];
}

/** Container states between two of its own breakpoints. */
function containerStateAt(
  container: ContainerRecord,
  settings: ProbeSettings,
  time: number
): StateChange {
  const name = `#${container.index}`;
  const inWindow =
    time >= settings.faultStartSeconds &&
    time < settings.faultStartSeconds + settings.faultDurationSeconds;
  if (container.killAt !== null && time >= container.killAt) {
    const label = settings.ignoresSigterm
      ? `${name} SIGTERM 무시, grace 대기`
      : `${name} 종료 중`;
    return { time, label, tone: "warn" };
  }
  if (time < container.bootAt) {
    return { time, label: `${name} 기동 중`, tone: "active" };
  }
  if (container.deadlockAt !== null && time >= container.deadlockAt) {
    return { time, label: `${name} 데드락, 응답 없음`, tone: "error" };
  }
  if (settings.fault === "slow" && inWindow) {
    return {
      time,
      label: `${name} 응답 느림 (${SLOW_RESPONSE_SECONDS}초)`,
      tone: "warn",
    };
  }
  if (settings.fault === "ready-fail" && inWindow) {
    return { time, label: `${name} 의존 서비스 장애`, tone: "warn" };
  }
  return { time, label: `${name} 실행`, tone: "ok" };
}

function containerEnd(container: ContainerRecord): number {
  return container.exitAt ?? Infinity;
}

function breakpoints(
  container: ContainerRecord,
  extra: readonly (number | null)[]
): number[] {
  const end = containerEnd(container);
  return [container.startAt, ...extra]
    .filter((time): time is number => time !== null)
    .filter(time => time >= container.startAt && time < end);
}

function gapAfter(
  container: ContainerRecord,
  label: (container: ContainerRecord) => string
): StateChange[] {
  if (container.exitAt === null) return [];
  return [
    {
      time: container.exitAt,
      label: label(container),
      tone: container.backoffSeconds === null ? "neutral" : "error",
    },
  ];
}

function backoffLabel(container: ContainerRecord): string {
  return container.backoffSeconds === null
    ? "컨테이너 없음"
    : `CrashLoopBackOff ${container.backoffSeconds}초 대기`;
}

function containerLane(log: SimulationLog, settings: ProbeSettings): Lane {
  const changes = log.containers.flatMap(container => [
    ...breakpoints(container, [
      container.bootAt,
      container.deadlockAt,
      settings.faultStartSeconds,
      settings.faultStartSeconds + settings.faultDurationSeconds,
      container.killAt,
    ]).map(time => containerStateAt(container, settings, time)),
    ...gapAfter(container, backoffLabel),
  ]);
  const events = log.containers.flatMap(container =>
    containerEvents(container, settings)
  );
  return {
    id: "container",
    label: "컨테이너",
    segments: segmentsFromChanges(changes, Infinity),
    events,
  };
}

function containerEvents(
  container: ContainerRecord,
  settings: ProbeSettings
): TimelineEvent[] {
  const restart =
    container.index > 1 ? ` (재시작 ${container.index - 1}회)` : "";
  const start: TimelineEvent = {
    time: container.startAt,
    label: `컨테이너 #${container.index} 시작${restart}`,
    tone: container.index > 1 ? "warn" : "active",
    mark: "S",
  };
  const kill: TimelineEvent[] =
    container.killAt === null
      ? []
      : [
          {
            time: container.killAt,
            label: `${container.killReason} probe 실패 확정, SIGTERM`,
            tone: "error",
            mark: "T",
          },
        ];
  const exit: TimelineEvent[] =
    container.exitAt === null
      ? []
      : [
          {
            time: container.exitAt,
            label: settings.ignoresSigterm
              ? `grace 만료, SIGKILL (exit 137)${backoffNote(container)}`
              : `컨테이너 종료${backoffNote(container)}`,
            tone: "error",
            mark: "X",
          },
        ];
  return [start, ...kill, ...exit];
}

function backoffNote(container: ContainerRecord): string {
  return container.backoffSeconds === null
    ? ", 바로 다시 시작"
    : `, 백오프 ${container.backoffSeconds}초 뒤 재시작`;
}

function probeStateAt(
  kind: ProbeKind,
  container: ContainerRecord,
  settings: ProbeSettings,
  time: number
): StateChange {
  const spec = settings[kind];
  const running = `실행 중 (${spec.periodSeconds}초마다)`;
  const started = container.startedAt !== null && time >= container.startedAt;
  if (kind === "startup" && started) {
    return { time, label: "통과, 다시 실행 안 함", tone: "ok" };
  }
  if (kind !== "startup" && settings.startup.enabled && !started) {
    return { time, label: "startup 통과 전이라 실행 안 함", tone: "neutral" };
  }
  if (time < container.startAt + spec.initialDelaySeconds) {
    return { time, label: "initialDelay 대기", tone: "neutral" };
  }
  if (
    container.killReason === kind &&
    container.killAt !== null &&
    time >= container.killAt
  ) {
    return { time, label: "실패 확정, 재시작 대기", tone: "error" };
  }
  return { time, label: running, tone: "active" };
}

function runLabel(run: ProbeRun, settings: ProbeSettings): string {
  const spec = settings[run.kind];
  const threshold =
    run.outcome === "failure" ? spec.failureThreshold : spec.successThreshold;
  const verb = run.outcome === "success" ? "성공" : "실패";
  const trigger = run.triggered ? " (상태 동기화로 즉시 실행)" : "";
  const late =
    run.resultTime > run.time
      ? `, 결과는 ${formatSeconds(run.resultTime)}에`
      : "";
  const firstDecision =
    run.decided &&
    run.streak === threshold &&
    !(run.kind === "liveness" && run.outcome === "success");
  const decided = firstDecision ? ` -> ${decisionText(run)}` : "";
  return `#${run.container} ${KIND_LABELS[run.kind]} ${verb} (연속 ${run.streak}회, 기준 ${threshold}): ${run.reason}${late}${trigger}${decided}`;
}

function decisionText(run: ProbeRun): string {
  if (run.kind === "readiness") {
    return run.outcome === "success" ? "Ready" : "NotReady";
  }
  return run.outcome === "failure" ? "컨테이너 재시작" : "startup 통과";
}

function runEvent(run: ProbeRun, settings: ProbeSettings): TimelineEvent {
  const failed = run.outcome === "failure";
  const needsCount =
    failed || (settings[run.kind].successThreshold > 1 && !run.decided);
  const mark = failed ? `✗${run.streak}` : needsCount ? `✓${run.streak}` : "✓";
  return {
    time: run.time,
    label: runLabel(run, settings),
    tone: failed ? (run.decided ? "error" : "warn") : "ok",
    mark,
  };
}

function probeLane(
  kind: ProbeKind,
  log: SimulationLog,
  settings: ProbeSettings
): Lane {
  const spec = settings[kind];
  const label = `${KIND_LABELS[kind]} probe`;
  if (!spec.enabled) {
    return {
      id: kind,
      label,
      segments: [
        {
          start: 0,
          end: Infinity,
          label: "정의 안 함 (항상 Success로 간주)",
          tone: "neutral",
        },
      ],
      events: [],
    };
  }
  const changes = log.containers.flatMap(container => [
    ...breakpoints(container, [
      container.startAt + spec.initialDelaySeconds,
      container.startedAt,
      container.killAt,
    ]).map(time => probeStateAt(kind, container, settings, time)),
    ...gapAfter(container, () => "컨테이너 없음"),
  ]);
  return {
    id: kind,
    label,
    segments: segmentsFromChanges(changes, Infinity),
    events: log.runs
      .filter(run => run.kind === kind)
      .map(run => runEvent(run, settings)),
  };
}

function readyIntervals(changes: readonly ReadyChange[]): Interval[] {
  return mergeIntervals(
    changes
      .map((change, index) => ({
        change,
        end: changes[index + 1]?.time ?? Infinity,
      }))
      .filter(item => item.change.ready)
      .map(item => ({ start: item.change.time, end: item.end }))
  );
}

function readyLane(log: SimulationLog): Lane {
  const changes: StateChange[] = log.readyChanges.map(change =>
    change.ready
      ? {
          time: change.time,
          label: "Ready=True, 엔드포인트에 포함",
          tone: "ok",
        }
      : {
          time: change.time,
          label: "Ready=False, 트래픽 제외",
          tone: "neutral",
        }
  );
  return {
    id: "ready",
    label: "Pod Ready",
    segments: segmentsFromChanges(changes, Infinity),
    events: log.readyChanges
      .filter(change => change.time > 0 || change.ready)
      .map(change => ({
        time: change.time,
        label: change.ready ? "Pod Ready=True" : "Pod Ready=False",
        tone: change.ready ? "ok" : "warn",
        mark: change.ready ? "R" : "N",
      })),
  };
}

/** Times the app can answer requests. */
function servingIntervals(
  log: SimulationLog,
  settings: ProbeSettings
): Interval[] {
  const alive = log.containers.map(container => {
    const stops = [
      containerEnd(container),
      container.deadlockAt ?? Infinity,
      settings.ignoresSigterm ? Infinity : (container.killAt ?? Infinity),
    ];
    return { start: container.bootAt, end: Math.min(...stops) };
  });
  if (settings.fault !== "ready-fail") return mergeIntervals(alive);
  return subtractIntervals(alive, [
    {
      start: settings.faultStartSeconds,
      end: settings.faultStartSeconds + settings.faultDurationSeconds,
    },
  ]);
}

function pixelsPerSecond(duration: number): number {
  return Math.min(
    MAX_PIXELS_PER_SECOND,
    Math.max(MIN_PIXELS_PER_SECOND, TARGET_TRACK_PX / duration)
  );
}

function firstTime<T extends { time: number }>(
  items: readonly T[],
  predicate: (item: T) => boolean
): string {
  const found = items.find(predicate);
  return found ? formatSeconds(found.time) : "없음";
}

export function simulateProbeTimeline(settings: ProbeSettings): ProbeResult {
  const errors = validateProbeSettings(settings);
  if (errors.length > 0) return { ok: false, errors };
  const log = simulateProbes(settings);
  const duration = settings.durationSeconds;
  const failingTraffic = subtractIntervals(
    readyIntervals(log.readyChanges),
    servingIntervals(log, settings)
  ).map(interval => ({ ...interval, end: Math.min(interval.end, duration) }));
  const restarts = log.containers.length - 1;
  const scenario = buildTimeline({
    duration,
    pixelsPerSecond: pixelsPerSecond(duration),
    lanes: [
      containerLane(log, settings),
      ...PROBE_KINDS.map(kind => probeLane(kind, log, settings)),
      readyLane(log),
    ],
    dangers: failingTraffic.map(interval => ({
      ...interval,
      label: "Ready인데 앱이 응답하지 못함: 요청 실패",
    })),
    facts: [
      {
        label: "처음 Ready",
        value: firstTime(log.readyChanges, change => change.ready),
        tone: log.readyChanges.some(change => change.ready) ? "ok" : "warn",
      },
      {
        label: "liveness 첫 실행",
        value: firstTime(log.runs, run => run.kind === "liveness"),
      },
      {
        label: "재시작 횟수",
        value: `${restarts}회`,
        tone: restarts > 0 ? "error" : "ok",
      },
      {
        label: "Ready인데 응답 못 한 구간",
        value: describeIntervals(failingTraffic),
        tone: failingTraffic.length > 0 ? "error" : "ok",
      },
    ],
  });
  return { ok: true, log, failingTraffic, scenario };
}
