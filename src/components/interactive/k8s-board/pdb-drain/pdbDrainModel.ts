import {
  buildScenario,
  podSuffix,
  type BoardEvent,
  type BoardFact,
  type BoardScenario,
  type Frame,
  type NodeSpec,
  type PlacedPod,
  type PodStatus,
  type Resources,
} from "../boardModel";
import {
  formatIntOrPercent,
  parseIntOrPercent,
  scaledValue,
  type IntOrPercent,
} from "../intOrPercent";
import { pickNode, type ClusterNode } from "../scheduling";

/**
 * `kubectl drain node-1` against a Deployment whose pods all sit on node-1.
 *
 * - drain cordons the node, then sends an eviction for every pod and retries
 *   each 429 after 5 seconds (kubectl's EvictErrorRetryDelay).
 * - The eviction handler follows pkg/registry/core/pod/storage/eviction.go:
 *   not-Ready pods may skip the budget, otherwise disruptionsAllowed must be
 *   above 0 and is decremented, and the pod goes into disruptedPods.
 * - The disruption controller recomputes the status from the pods:
 *   allowed = max(0, currentHealthy - desiredHealthy).
 */

export const MIN_REPLICAS = 1;
export const MAX_REPLICAS = 6;
export const RETRY_SECONDS = 5;
/** Replacement pods pass readiness about 10 s after they are created. */
export const READY_SECONDS = 10;
const SCHEDULE_SECONDS = 1;
const RUNNING_SECONDS = 3;
/** Time the evicted pods take to exit (preStop, SIGTERM). */
const GRACE_SECONDS = 3;
/** A drain still blocked after this time is reported as stuck. */
export const MAX_SECONDS = 30;

const NAMESPACE = "lab";
const PDB_NAME = "web";
const DRAINED_NODE = "node-1";
const POD_REQUESTS: Resources = { cpu: 500, memory: 512 };
const NODE_ALLOCATABLE: Resources = { cpu: 4000, memory: 8192 };
/** Requests of other workloads when replacements cannot be placed. */
const FULL_NODE_RESERVED: Resources = { cpu: 3800, memory: 2048 };
const POD_LETTERS = "abcdef";

export type BudgetField = "minAvailable" | "maxUnavailable";
export type UnhealthyPodEvictionPolicy = "IfHealthyBudget" | "AlwaysAllow";

export type PdbDrainInput = {
  readonly replicas: number;
  readonly budgetField: BudgetField;
  readonly budgetValue: string;
  /** How many of the pods on node-1 are not Ready (CrashLoopBackOff). */
  readonly unhealthyPods: number;
  readonly policy: UnhealthyPodEvictionPolicy;
  /** Other nodes are full, so replacement pods stay Pending. */
  readonly replacementsPending: boolean;
};

export type Budget = {
  readonly expectedPods: number;
  readonly desiredHealthy: number;
};

export type PdbStatus = Budget & {
  readonly currentHealthy: number;
  readonly disruptionsAllowed: number;
  readonly disruptedPods: readonly string[];
};

export type EvictionAttempt = {
  readonly time: number;
  readonly pod: string;
  /** 200: deleted without the budget, 201: budget used, 429: rejected. */
  readonly code: 200 | 201 | 429;
};

export type PdbDrainResult =
  | {
      readonly ok: true;
      readonly outcome: "drained" | "stuck";
      readonly attempts: readonly EvictionAttempt[];
      readonly initialStatus: PdbStatus;
      readonly scenario: BoardScenario;
    }
  | { readonly ok: false; readonly errors: readonly string[] };

type SimPod = PlacedPod & {
  readonly original: boolean;
  /** Creation time, or deletion time once the pod is Terminating. */
  readonly since: number;
};

type State = {
  readonly time: number;
  readonly pods: readonly SimPod[];
  readonly status: PdbStatus;
  readonly serial: number;
};

type Config = {
  readonly input: PdbDrainInput;
  readonly budget: IntOrPercent;
  readonly nodes: readonly ClusterNode[];
};

type Handled = {
  readonly state: State;
  readonly code: EvictionAttempt["code"];
  readonly events: readonly BoardEvent[];
};

type Advanced = { readonly state: State; readonly events: BoardEvent[] };

/** `getExpectedPodCount` of the disruption controller. */
export function computeBudget(
  field: BudgetField,
  value: IntOrPercent,
  scaleReplicas: number,
  matchingPods: number
): Budget {
  if (field === "maxUnavailable") {
    const maxUnavailable = scaledValue(value, scaleReplicas, true);
    return {
      expectedPods: scaleReplicas,
      desiredHealthy: Math.max(0, scaleReplicas - maxUnavailable),
    };
  }
  if (value.kind === "int") {
    return { expectedPods: matchingPods, desiredHealthy: value.value };
  }
  return {
    expectedPods: scaleReplicas,
    desiredHealthy: scaledValue(value, scaleReplicas, true),
  };
}

/** `disruptionsAllowed = max(0, currentHealthy - desiredHealthy)`. */
export function disruptionsAllowed(
  budget: Budget,
  currentHealthy: number
): number {
  if (budget.expectedPods <= 0) return 0;
  return Math.max(0, currentHealthy - budget.desiredHealthy);
}

const isTerminating = (pod: SimPod) => pod.status === "Terminating";
const isReady = (pod: SimPod) => pod.status === "Ready";

/** Status as the disruption controller writes it. */
function recompute(state: State, config: Config): PdbStatus {
  const { input, budget } = config;
  const disrupted = state.status.disruptedPods.filter(name =>
    state.pods.some(pod => pod.name === name && !isTerminating(pod))
  );
  const currentHealthy = state.pods.filter(
    pod => isReady(pod) && !disrupted.includes(pod.name)
  ).length;
  const counts = computeBudget(
    input.budgetField,
    budget,
    input.replicas,
    state.pods.length
  );
  return {
    ...counts,
    currentHealthy,
    disruptionsAllowed: disruptionsAllowed(counts, currentHealthy),
    disruptedPods: disrupted,
  };
}

function makeNodes(input: PdbDrainInput, cordoned: boolean): ClusterNode[] {
  return ["node-1", "node-2", "node-3"].map(name => {
    const drained = name === DRAINED_NODE;
    const full = !drained && input.replacementsPending;
    return {
      name,
      allocatable: NODE_ALLOCATABLE,
      reserved: full ? FULL_NODE_RESERVED : undefined,
      unschedulable: drained && cordoned,
      tags: [
        ...(drained && cordoned ? ["cordon (unschedulable)"] : []),
        ...(full ? ["다른 워크로드로 꽉 참"] : []),
      ],
    };
  });
}

function initialPods(input: PdbDrainInput): SimPod[] {
  return Array.from({ length: input.replicas }, (_, index) => {
    const status: PodStatus =
      index < input.unhealthyPods ? "CrashLoopBackOff" : "Ready";
    const name = `web-${POD_LETTERS[index]}`;
    return {
      id: name,
      name,
      tone: "primary",
      status,
      requests: POD_REQUESTS,
      nodeName: DRAINED_NODE,
      original: true,
      since: 0,
    };
  });
}

/** Deletes the pod (graceful) and lets the ReplicaSet create a replacement. */
function deletePod(state: State, pod: SimPod): State {
  const name = `web-${podSuffix(state.serial + 100)}`;
  const replacement: SimPod = {
    id: name,
    name,
    tone: "secondary",
    status: "Pending",
    requests: POD_REQUESTS,
    nodeName: null,
    original: false,
    since: state.time,
  };
  const pods = [
    ...state.pods.map(item =>
      item.id === pod.id
        ? { ...item, status: "Terminating" as const, since: state.time }
        : item
    ),
    replacement,
  ];
  return { ...state, pods, serial: state.serial + 1 };
}

function tooManyRequests(state: State, pod: SimPod): Handled {
  const { status } = state;
  return {
    state,
    code: 429,
    events: [
      {
        source: "apiserver",
        tone: "error",
        text: `${pod.name}: 429 Cannot evict pod as it would violate the pod's disruption budget. The disruption budget ${PDB_NAME} needs ${status.desiredHealthy} healthy pods and has ${status.currentHealthy} currently`,
      },
    ],
  };
}

/** The eviction subresource handler for one request. */
function handleEviction(state: State, pod: SimPod, config: Config): Handled {
  const { status } = state;
  if (!isReady(pod)) {
    const skipBudget =
      config.input.policy === "AlwaysAllow" ||
      (status.currentHealthy >= status.desiredHealthy &&
        status.desiredHealthy > 0);
    if (skipBudget) {
      return {
        state: deletePod(state, pod),
        code: 200,
        events: [
          {
            source: "apiserver",
            tone: "warn",
            text: `${pod.name}: Ready가 아닌 Pod라 예산을 차감하지 않고 삭제 (${config.input.policy})`,
          },
        ],
      };
    }
  }
  if (status.disruptionsAllowed <= 0) return tooManyRequests(state, pod);

  const allowed = status.disruptionsAllowed - 1;
  const decremented: State = {
    ...state,
    status: {
      ...status,
      disruptionsAllowed: allowed,
      disruptedPods: [...status.disruptedPods, pod.name],
    },
  };
  return {
    state: deletePod(decremented, pod),
    code: 201,
    events: [
      {
        source: "apiserver",
        tone: "ok",
        text: `${pod.name}: 2xx. allowed ${status.disruptionsAllowed} -> ${allowed}, disruptedPods에 기록, DisruptionTarget(EvictionByEvictionAPI)을 붙이고 삭제`,
      },
    ],
  };
}

function schedulePending(state: State, config: Config): Advanced {
  let pods = state.pods;
  const events: BoardEvent[] = [];
  const due = state.pods.filter(
    pod =>
      pod.status === "Pending" &&
      pod.nodeName === null &&
      pod.since + SCHEDULE_SECONDS === state.time
  );
  for (const pod of due) {
    const decision = pickNode(config.nodes, pods, { requests: pod.requests });
    const placed: SimPod = decision.chosen
      ? { ...pod, nodeName: decision.chosen, status: "ContainerCreating" }
      : { ...pod, note: "FailedScheduling" };
    pods = pods.map(item => (item.id === pod.id ? placed : item));
    events.push(
      decision.chosen
        ? {
            source: "scheduler",
            tone: "info",
            text: `대체 Pod ${pod.name} -> ${decision.chosen}. (cordon된 ${DRAINED_NODE} 제외)`,
          }
        : {
            source: "scheduler",
            tone: "error",
            text: `${pod.name}: FailedScheduling ${decision.failureMessage}`,
          }
    );
  }
  return { state: { ...state, pods }, events };
}

function advanceOne(pod: SimPod, time: number): SimPod | null {
  const age = time - pod.since;
  if (isTerminating(pod)) return age === GRACE_SECONDS ? null : pod;
  if (pod.original || pod.nodeName === null) return pod;
  if (age === RUNNING_SECONDS && pod.status === "ContainerCreating") {
    return { ...pod, status: "Running" };
  }
  if (age === READY_SECONDS && pod.status === "Running") {
    return { ...pod, status: "Ready" };
  }
  return pod;
}

/** Pod lifecycle changes that are due at `state.time`. */
function advancePods(state: State, config: Config): Advanced {
  const scheduled = schedulePending(state, config);
  const events = [...scheduled.events];
  const pods: SimPod[] = [];
  for (const pod of scheduled.state.pods) {
    const next = advanceOne(pod, state.time);
    if (next === null) {
      events.push({
        source: "kubelet",
        tone: "info",
        text: `${pod.name}: preStop, SIGTERM 뒤 종료되어 사라짐`,
      });
      continue;
    }
    if (next.status === "Ready" && pod.status !== "Ready") {
      events.push({
        source: "kubelet",
        tone: "ok",
        text: `대체 Pod ${pod.name}: readiness probe 통과, Ready`,
      });
    }
    pods.push(next);
  }
  return { state: { ...scheduled.state, pods }, events };
}

function remainingOnNode(state: State): SimPod[] {
  return state.pods.filter(
    pod => pod.original && pod.nodeName === DRAINED_NODE && !isTerminating(pod)
  );
}

function drainRound(
  state: State,
  config: Config
): Advanced & {
  readonly attempts: readonly EvictionAttempt[];
} {
  let current = state;
  const events: BoardEvent[] = [];
  const attempts: EvictionAttempt[] = [];
  for (const pod of remainingOnNode(state)) {
    events.push({
      source: "kubectl drain",
      tone: "info",
      text: `evicting pod ${NAMESPACE}/${pod.name}`,
    });
    const handled = handleEviction(current, pod, config);
    current = handled.state;
    attempts.push({ time: state.time, pod: pod.name, code: handled.code });
    events.push(...handled.events);
    if (handled.code === 429) {
      events.push({
        source: "kubectl drain",
        tone: "warn",
        text: `error when evicting pods/"${pod.name}" -n "${NAMESPACE}" (will retry after ${RETRY_SECONDS}s)`,
      });
    }
  }
  return { state: current, events, attempts };
}

function lifecycleOffsets(pod: SimPod): number[] {
  if (isTerminating(pod)) return [GRACE_SECONDS];
  if (pod.original) return [];
  return [SCHEDULE_SECONDS, RUNNING_SECONDS, READY_SECONDS];
}

function nextTime(state: State): number {
  const nextRetry =
    (Math.floor(state.time / RETRY_SECONDS) + 1) * RETRY_SECONDS;
  const due = state.pods
    .flatMap(pod => lifecycleOffsets(pod).map(offset => pod.since + offset))
    .filter(at => at > state.time);
  return Math.min(nextRetry, ...due);
}

function budgetLabel(config: Config): string {
  return `${config.input.budgetField}: ${formatIntOrPercent(config.budget)}`;
}

function facts(state: State, config: Config, drain: string): BoardFact[] {
  const { status } = state;
  const sufficient = status.disruptionsAllowed > 0;
  return [
    { label: `PDB ${PDB_NAME}`, value: budgetLabel(config) },
    {
      label: "desiredHealthy / expectedPods",
      value: `${status.desiredHealthy} / ${status.expectedPods}`,
    },
    { label: "currentHealthy", value: `${status.currentHealthy}` },
    {
      label: "ALLOWED DISRUPTIONS",
      value: `${status.disruptionsAllowed}`,
      tone: sufficient ? "ok" : "error",
    },
    {
      label: "DisruptionAllowed",
      value: sufficient ? "True (SufficientPods)" : "False (InsufficientPods)",
      tone: sufficient ? "ok" : "error",
    },
    { label: "disruptedPods", value: status.disruptedPods.join(", ") || "-" },
    {
      label: "drain",
      value: drain,
      tone: drain === "멈춤" ? "error" : drain === "완료" ? "ok" : "normal",
    },
  ];
}

type Validated =
  | { readonly ok: true; readonly budget: IntOrPercent }
  | { readonly ok: false; readonly errors: readonly string[] };

function validate(input: PdbDrainInput): Validated {
  const errors: string[] = [];
  const { replicas, unhealthyPods } = input;
  if (
    !Number.isInteger(replicas) ||
    replicas < MIN_REPLICAS ||
    replicas > MAX_REPLICAS
  ) {
    errors.push(
      `replicas는 ${MIN_REPLICAS}~${MAX_REPLICAS} 사이 정수로 정합니다.`
    );
  }
  if (
    !Number.isInteger(unhealthyPods) ||
    unhealthyPods < 0 ||
    unhealthyPods > replicas
  ) {
    errors.push("Ready가 아닌 Pod 수는 0 이상 replicas 이하입니다.");
  }
  const parsed = parseIntOrPercent(input.budgetValue, input.budgetField);
  if (!parsed.ok) {
    errors.push(parsed.error);
  } else if (parsed.value.kind === "percent" && parsed.value.value > 100) {
    errors.push(`${input.budgetField}는 100%를 넘을 수 없습니다.`);
  }
  if (errors.length > 0 || !parsed.ok) return { ok: false, errors };
  return { ok: true, budget: parsed.value };
}

function controllerEvents(before: PdbStatus, after: PdbStatus): BoardEvent[] {
  if (before.disruptionsAllowed === after.disruptionsAllowed) return [];
  return [
    {
      source: "disruption-controller",
      tone: after.disruptionsAllowed > 0 ? "ok" : "info",
      text: `재계산: currentHealthy ${after.currentHealthy} - desiredHealthy ${after.desiredHealthy}, allowed ${before.disruptionsAllowed} -> ${after.disruptionsAllowed}`,
    },
  ];
}

function summarize(events: readonly BoardEvent[]): string {
  const fromApi = events.filter(event => event.source === "apiserver");
  const passed = fromApi.filter(event => event.tone !== "error").length;
  const rejected = fromApi.length - passed;
  const others = events.filter(
    event => event.source !== "apiserver" && event.source !== "kubectl drain"
  );
  const parts = others.map(event => event.text.split(". ")[0]);
  if (passed > 0) parts.push(`축출 ${passed}건 통과`);
  if (rejected > 0) parts.push(`429 ${rejected}건`);
  return `${parts.join(", ")}.`;
}

const EMPTY_STATUS: PdbStatus = {
  expectedPods: 0,
  desiredHealthy: 0,
  currentHealthy: 0,
  disruptionsAllowed: 0,
  disruptedPods: [],
};

type FrameText = {
  readonly label: string;
  readonly summary: string;
  readonly events: readonly BoardEvent[];
  readonly drain: string;
  readonly nodes?: readonly NodeSpec[];
};

function toFrame(state: State, config: Config, text: FrameText): Frame {
  return {
    label: text.label,
    summary: text.summary,
    nodes: text.nodes ?? config.nodes,
    pods: state.pods,
    facts: facts(state, config, text.drain),
    events: text.events,
  };
}

function openingFrames(state: State, config: Config): Frame[] {
  const { input } = config;
  const { status } = state;
  return [
    toFrame(state, config, {
      label: "시작",
      summary: `${DRAINED_NODE}에 Pod ${input.replicas}개, ALLOWED DISRUPTIONS ${status.disruptionsAllowed}. 다음을 눌러 drain을 시작합니다.`,
      events: [
        {
          source: "disruption-controller",
          tone: "info",
          text: `${budgetLabel(config)} -> desiredHealthy ${status.desiredHealthy}, currentHealthy ${status.currentHealthy}, allowed ${status.disruptionsAllowed}`,
        },
      ],
      drain: "대기",
      nodes: makeNodes(input, false),
    }),
    toFrame(state, config, {
      label: "cordon",
      summary: `drain의 첫 단계로 ${DRAINED_NODE}의 spec.unschedulable을 true로 바꿉니다.`,
      events: [
        {
          source: "kubectl drain",
          tone: "info",
          text: `node/${DRAINED_NODE} cordoned. 스케줄러는 이 노드를 Filter에서 뺌`,
        },
      ],
      drain: "진행 중",
    }),
  ];
}

export function simulateDrain(input: PdbDrainInput): PdbDrainResult {
  const valid = validate(input);
  if (!valid.ok) return valid;
  const config: Config = {
    input,
    budget: valid.budget,
    nodes: makeNodes(input, true),
  };
  const seed: State = {
    time: 0,
    pods: initialPods(input),
    status: EMPTY_STATUS,
    serial: 0,
  };
  let state: State = { ...seed, status: recompute(seed, config) };
  const initialStatus = state.status;
  const frames = openingFrames(state, config);
  const attempts: EvictionAttempt[] = [];
  let outcome: "drained" | "stuck" = "stuck";

  while (state.time <= MAX_SECONDS) {
    const before = state.status;
    const advanced = advancePods(state, config);
    state = { ...advanced.state, status: recompute(advanced.state, config) };
    const events = [
      ...advanced.events,
      ...controllerEvents(before, state.status),
    ];

    const retryDue = state.time % RETRY_SECONDS === 0;
    if (retryDue && remainingOnNode(state).length > 0) {
      const round = drainRound(state, config);
      state = round.state;
      events.push(...round.events);
      attempts.push(...round.attempts);
    }

    const label = `${state.time}초`;
    if (state.pods.every(pod => pod.nodeName !== DRAINED_NODE)) {
      events.push({
        source: "kubectl drain",
        tone: "ok",
        text: `node/${DRAINED_NODE} drained`,
      });
      frames.push(
        toFrame(state, config, {
          label,
          summary: `${DRAINED_NODE}에 남은 Pod가 없습니다. drain 완료.`,
          events,
          drain: "완료",
        })
      );
      outcome = "drained";
      break;
    }
    if (events.length > 0) {
      frames.push(
        toFrame(state, config, {
          label,
          summary: summarize(events),
          events,
          drain: "진행 중",
        })
      );
    }
    state = { ...state, time: nextTime(state) };
  }

  if (outcome === "stuck") {
    const left = remainingOnNode(state).map(pod => pod.name);
    frames.push(
      toFrame(state, config, {
        label: "멈춤",
        summary: `${MAX_SECONDS}초가 지나도 예산이 풀리지 않습니다. --timeout이 없으면 drain은 429를 받으며 끝없이 재시도합니다.`,
        events: [
          {
            source: "kubectl drain",
            tone: "error",
            text: `남은 Pod ${left.join(", ")}. 노드 ${DRAINED_NODE}: cordon된 채로 남음`,
          },
        ],
        drain: "멈춤",
      })
    );
  }

  return {
    ok: true,
    outcome,
    attempts,
    initialStatus,
    scenario: buildScenario(frames),
  };
}
