import {
  buildScenario,
  podSuffix,
  type BoardEvent,
  type BoardFact,
  type BoardScenario,
  type Frame,
  type NodeSpec,
  type PlacedPod,
  type Resources,
} from "../boardModel";
import { pickNode, type ClusterNode } from "../scheduling";
import {
  applyRateAndBounds,
  calculateReplicas,
  stabilize,
  type LimitReason,
  type PodSample,
  type Recommendation,
  type ReplicaCalculation,
} from "./hpaAlgorithm";
import type { HpaPreset, HpaSettings, LoadPoint } from "./hpaPresets";

/**
 * HPA sync loop every 15 s. A pod created by a scale-up starts with
 * ContainerCreating, is Ready without metrics at the next sync, and has
 * metrics from the sync after that. Scaled-down pods are gone by the next
 * sync. The scale-up stabilization window is 0 s (default).
 */

export const SYNC_SECONDS = 15;
export const MAX_REPLICAS_LIMIT = 10;
const POD_MEMORY = 128;
const NODE_ALLOCATABLE: Resources = { cpu: 2000, memory: 4096 };
const NODES: readonly ClusterNode[] = ["node-1", "node-2", "node-3"].map(
  name => ({ name, allocatable: NODE_ALLOCATABLE })
);
const RESCALE_METRIC = "cpu resource utilization (percentage of request)";
const ALWAYS_OLD = Number.NEGATIVE_INFINITY;

export type HpaInput = HpaSettings & {
  readonly preset: HpaPreset;
  /** The pods declare no CPU request, so Utilization cannot be computed. */
  readonly requestsMissing: boolean;
};

export type HpaTick = {
  readonly time: number;
  readonly replicasBefore: number;
  readonly utilization: number | null;
  readonly desired: number;
  readonly stabilized: number;
  readonly replicasAfter: number;
  readonly reason: LimitReason;
};

export type HpaResult =
  | {
      readonly ok: true;
      readonly ticks: readonly HpaTick[];
      readonly scenario: BoardScenario;
    }
  | { readonly ok: false; readonly errors: readonly string[] };

type SimPod = PlacedPod & {
  readonly createdAt: number;
  readonly serial: number;
};

type State = {
  readonly time: number;
  readonly replicas: number;
  readonly pods: readonly SimPod[];
  readonly history: readonly Recommendation[];
  readonly serial: number;
};

type Sample = PodSample & { readonly pod: SimPod };

function validate(input: HpaInput): string[] {
  const errors: string[] = [];
  const { minReplicas, maxReplicas, targetUtilization } = input;
  if (!Number.isInteger(targetUtilization) || targetUtilization < 1) {
    errors.push("목표 Utilization은 1% 이상 정수입니다.");
  }
  if (!Number.isInteger(minReplicas) || minReplicas < 1) {
    errors.push("minReplicas는 1 이상입니다.");
  }
  if (
    !Number.isInteger(maxReplicas) ||
    maxReplicas < minReplicas ||
    maxReplicas > MAX_REPLICAS_LIMIT
  ) {
    errors.push(
      `maxReplicas는 minReplicas 이상, ${MAX_REPLICAS_LIMIT} 이하입니다.`
    );
  }
  if (input.tolerancePercent < 0 || input.tolerancePercent >= 100) {
    errors.push("tolerance는 0% 이상 100% 미만입니다.");
  }
  if (input.scaleDownWindowSeconds < 0) {
    errors.push("안정화 윈도우는 0초 이상입니다.");
  }
  return errors;
}

function cpuRequest(input: HpaInput): number {
  return input.requestsMissing ? 0 : input.preset.cpuRequest;
}

function createPods(
  state: State,
  input: HpaInput,
  count: number,
  initial = false
): State {
  let pods = state.pods;
  let serial = state.serial;
  const requests = { cpu: cpuRequest(input), memory: POD_MEMORY };
  for (let index = 0; index < count; index++) {
    const decision = pickNode(NODES, pods, { requests });
    const name = `${input.preset.deployment}-${podSuffix(serial + 300)}`;
    const createdAt = initial ? ALWAYS_OLD : state.time;
    pods = [
      ...pods,
      {
        id: name,
        name,
        tone: "primary",
        status: createdAt === ALWAYS_OLD ? "Ready" : "ContainerCreating",
        requests,
        nodeName: decision.chosen,
        createdAt,
        serial,
      },
    ];
    serial++;
  }
  return { ...state, pods, serial };
}

/** Newest pods go first on scale-down. */
function terminatePods(state: State, count: number): State {
  const victims = new Set(
    [...state.pods]
      .filter(pod => pod.status !== "Terminating")
      .sort((a, b) => b.serial - a.serial)
      .slice(0, count)
      .map(pod => pod.id)
  );
  return {
    ...state,
    pods: state.pods.map(pod =>
      victims.has(pod.id)
        ? { ...pod, status: "Terminating" as const, createdAt: state.time }
        : pod
    ),
  };
}

/** Lifecycle at the start of a sync. */
function advancePods(state: State): State {
  const pods = state.pods
    .filter(pod => pod.status !== "Terminating")
    .map(pod =>
      pod.status === "ContainerCreating"
        ? { ...pod, status: "Ready" as const }
        : pod
    );
  return { ...state, pods };
}

const hasMetrics = (pod: SimPod, time: number) =>
  time - pod.createdAt >= 2 * SYNC_SECONDS;

function usagePerPod(
  load: LoadPoint,
  preset: HpaPreset,
  readyPods: number
): number {
  const raw =
    load.kind === "perPod"
      ? (preset.cpuRequest * load.percent) / 100
      : load.millicores / Math.max(1, readyPods);
  const cap =
    preset.limitPercent === undefined
      ? Number.POSITIVE_INFINITY
      : (preset.cpuRequest * preset.limitPercent) / 100;
  return Math.min(raw, cap);
}

function samplePods(state: State, input: HpaInput, load: LoadPoint): Sample[] {
  const ready = state.pods.filter(pod => pod.status === "Ready");
  const usage = usagePerPod(load, input.preset, ready.length);
  return ready.map(pod => ({
    pod,
    request: pod.requests.cpu,
    usage: hasMetrics(pod, state.time) ? usage : null,
  }));
}

function podNote(sample: Sample, calc: ReplicaCalculation | null): string {
  if (sample.request === 0) return "requests 없음";
  if (sample.usage === null) {
    const assumed = calc?.assumedPercent;
    return assumed === null || assumed === undefined
      ? "메트릭 없음"
      : `메트릭 없음 -> ${assumed}% 가정`;
  }
  return `CPU ${Math.round((sample.usage / sample.request) * 100)}%`;
}

function withNotes(
  state: State,
  samples: readonly Sample[],
  calc: ReplicaCalculation | null
): SimPod[] {
  const notes = new Map(samples.map(s => [s.pod.id, podNote(s, calc)]));
  return state.pods.map(pod => ({ ...pod, note: notes.get(pod.id) }));
}

function nodesWithUsage(samples: readonly Sample[]): NodeSpec[] {
  return NODES.map(node => {
    const used = samples
      .filter(sample => sample.pod.nodeName === node.name)
      .reduce((sum, sample) => sum + (sample.usage ?? 0), 0);
    return { ...node, usage: { cpu: Math.round(used), memory: 0 } };
  });
}

function fixed(value: number): string {
  return value.toFixed(2);
}

function calcEvents(
  calc: ReplicaCalculation,
  input: HpaInput,
  current: number
): BoardEvent[] {
  const target = input.targetUtilization;
  const tol = input.tolerancePercent / 100;
  const band = `${fixed(1 - tol)} ~ ${fixed(1 + tol)}`;
  const events: BoardEvent[] = [
    {
      source: "hpa-controller",
      tone: "info",
      text: `메트릭 있는 Pod ${calc.readyPodCount}개 평균 ${calc.utilization}% / 목표 ${target}% = 비율 ${fixed(calc.ratio)}`,
    },
  ];
  if (calc.adjustedRatio !== null) {
    const direction = calc.ratio < 1 ? "스케일 다운" : "스케일 업";
    events.push({
      source: "hpa-controller",
      tone: "warn",
      text: `메트릭 없는 Pod ${calc.missingPods}개: ${direction} 판단이라 requests의 ${calc.assumedPercent}%로 가정 -> 평균 ${calc.adjustedUtilization}%, 비율 ${fixed(calc.adjustedRatio)}`,
    });
  }
  const ratio = calc.adjustedRatio ?? calc.ratio;
  const counted =
    calc.readyPodCount + (calc.adjustedRatio === null ? 0 : calc.missingPods);
  const text =
    calc.reason === "within-tolerance"
      ? `비율 ${fixed(ratio)}: tolerance 범위 ${band} 안, 변경 없음 (${current}개 유지)`
      : calc.reason === "direction-flipped"
        ? "보정 뒤 방향이 뒤집혀 변경 없음"
        : `계산값 = ceil(${counted} x ${fixed(ratio)}) = ${calc.desiredReplicas}`;
  events.push({ source: "hpa-controller", tone: "info", text });
  return events;
}

const LIMIT_TEXT: Record<LimitReason, string> = {
  DesiredWithinRange: "",
  ScaleUpLimit: "속도 정책 상한(15초마다 +100% 또는 +4개 중 큰 쪽)",
  TooManyReplicas: "maxReplicas",
  ScaleDownLimit: "속도 정책 하한(15초마다 -100%)",
  TooFewReplicas: "minReplicas",
};

type Decision = {
  readonly desired: number;
  readonly stabilized: number;
  readonly final: number;
  readonly reason: LimitReason;
  readonly events: readonly BoardEvent[];
};

function decide(
  state: State,
  input: HpaInput,
  calc: ReplicaCalculation
): Decision {
  const events = calcEvents(calc, input, state.replicas);
  const desired = calc.desiredReplicas;
  const window = input.scaleDownWindowSeconds;
  const stable = stabilize(
    state.time,
    state.replicas,
    desired,
    state.history,
    0,
    window
  );
  if (stable.replicas !== desired) {
    events.push({
      source: "hpa-controller",
      tone: "warn",
      text: `scale-down 안정화 윈도우 ${window}초 안 추천값 최댓값 ${stable.downLimit} -> ${stable.replicas}개 유지 (ScaleDownStabilized)`,
    });
  }
  const limited = applyRateAndBounds(
    state.replicas,
    stable.replicas,
    input.minReplicas,
    input.maxReplicas
  );
  if (limited.reason !== "DesiredWithinRange") {
    events.push({
      source: "hpa-controller",
      tone: "warn",
      text: `${LIMIT_TEXT[limited.reason]} 때문에 ${stable.replicas} 대신 ${limited.replicas} (ScalingLimited=True, ${limited.reason})`,
    });
  }
  return {
    desired,
    stabilized: stable.replicas,
    final: limited.replicas,
    reason: limited.reason,
    events,
  };
}

function rescaleEvents(before: number, after: number): BoardEvent[] {
  if (before === after) return [];
  const reason =
    after > before
      ? `${RESCALE_METRIC} above target`
      : "All metrics below target";
  return [
    {
      source: "hpa-controller",
      tone: "ok",
      text: `SuccessfulRescale: New size: ${after}; reason: ${reason}`,
    },
    {
      source: "deployment",
      tone: "info",
      text:
        after > before
          ? `Pod ${after - before}개 생성`
          : `Pod ${before - after}개 종료`,
    },
  ];
}

function facts(
  input: HpaInput,
  replicas: number,
  utilization: number | null,
  decision: Decision | null
): BoardFact[] {
  const target = `${input.targetUtilization}%`;
  const limited = decision && decision.reason !== "DesiredWithinRange";
  return [
    {
      label: "TARGETS",
      value:
        utilization === null
          ? `<unknown>/${target}`
          : `${utilization}%/${target}`,
      tone: utilization === null ? "error" : "normal",
    },
    { label: "REPLICAS", value: `${replicas}` },
    { label: "계산값", value: decision ? `${decision.desired}` : "-" },
    { label: "안정화 뒤", value: decision ? `${decision.stabilized}` : "-" },
    {
      label: "ScalingLimited",
      value: limited ? `True (${decision.reason})` : "False",
      tone: limited ? "warn" : "normal",
    },
    {
      label: "ScalingActive",
      value: input.requestsMissing ? "False (FailedGetResourceMetric)" : "True",
      tone: input.requestsMissing ? "error" : "ok",
    },
  ];
}

function missingRequestFrame(
  state: State,
  input: HpaInput,
  label: string
): Frame {
  const first = state.pods[0]?.name ?? "";
  return {
    label,
    summary:
      "requests가 없어 Utilization의 분모가 없습니다. HPA는 아무것도 하지 않습니다.",
    nodes: NODES,
    pods: state.pods.map(pod => ({ ...pod, note: "requests 없음" })),
    facts: facts(input, state.replicas, null, null),
    events: [
      {
        source: "hpa-controller",
        tone: "error",
        text: `FailedGetResourceMetric: failed to get cpu utilization: missing request for cpu in container app of Pod ${first}`,
      },
    ],
  };
}

function summary(
  decision: Decision,
  before: number,
  utilization: number,
  target: number
) {
  const change =
    decision.final === before
      ? `${before}개 유지`
      : `${before} -> ${decision.final}개`;
  return `${utilization}%/${target}%, 계산값 ${decision.desired}, 안정화 뒤 ${decision.stabilized}, ${change}.`;
}

/** One HPA sync; returns the next state, a frame and the tick record. */
function sync(
  state: State,
  input: HpaInput,
  load: LoadPoint
): { state: State; frame: Frame; tick: HpaTick } {
  const label = `${state.time}초`;
  const advanced = advancePods(state);
  if (input.requestsMissing) {
    const frame = missingRequestFrame(advanced, input, label);
    const tick: HpaTick = {
      time: state.time,
      replicasBefore: state.replicas,
      utilization: null,
      desired: state.replicas,
      stabilized: state.replicas,
      replicasAfter: state.replicas,
      reason: "DesiredWithinRange",
    };
    return { state: advanced, frame, tick };
  }
  const samples = samplePods(advanced, input, load);
  const calc = calculateReplicas(
    advanced.replicas,
    samples,
    input.targetUtilization,
    { up: input.tolerancePercent / 100, down: input.tolerancePercent / 100 }
  );
  const decision = decide(advanced, input, calc);
  const noted = { ...advanced, pods: withNotes(advanced, samples, calc) };
  const before = advanced.replicas;
  const resized =
    decision.final > before
      ? createPods(noted, input, decision.final - before)
      : terminatePods(noted, before - decision.final);
  const next: State = {
    ...resized,
    replicas: decision.final,
    history: [
      ...state.history,
      { time: state.time, replicas: decision.desired },
    ],
  };
  const frame: Frame = {
    label,
    summary: summary(
      decision,
      before,
      calc.utilization,
      input.targetUtilization
    ),
    nodes: nodesWithUsage(samples),
    pods: next.pods,
    facts: facts(input, next.replicas, calc.utilization, decision),
    events: [...decision.events, ...rescaleEvents(before, decision.final)],
  };
  const tick: HpaTick = {
    time: state.time,
    replicasBefore: before,
    utilization: calc.utilization,
    desired: decision.desired,
    stabilized: decision.stabilized,
    replicasAfter: decision.final,
    reason: decision.reason,
  };
  return { state: next, frame, tick };
}

export function simulateHpa(input: HpaInput): HpaResult {
  const errors = validate(input);
  if (errors.length > 0) return { ok: false, errors };
  const { preset } = input;
  const replicas = Math.min(
    Math.max(preset.initialReplicas, input.minReplicas),
    input.maxReplicas
  );
  let state = createPods(
    { time: 0, replicas, pods: [], history: [], serial: 0 },
    input,
    replicas,
    true
  );
  const frames: Frame[] = [
    {
      label: "시작",
      summary: `${preset.deployment} Pod ${replicas}개, 목표 CPU ${input.targetUtilization}%. 다음을 누르면 15초마다 한 번씩 계산합니다.`,
      nodes: NODES,
      pods: state.pods,
      facts: facts(input, replicas, null, null),
      events: [
        {
          source: "hpa-controller",
          tone: "info",
          text: `minReplicas ${input.minReplicas}, maxReplicas ${input.maxReplicas}, tolerance ${input.tolerancePercent}%, scale-down 안정화 ${input.scaleDownWindowSeconds}초`,
        },
      ],
    },
  ];
  const ticks: HpaTick[] = [];
  for (const load of preset.loads) {
    const result = sync(state, input, load);
    frames.push(result.frame);
    ticks.push(result.tick);
    state = { ...result.state, time: state.time + SYNC_SECONDS };
  }
  return { ok: true, ticks, scenario: buildScenario(frames) };
}
