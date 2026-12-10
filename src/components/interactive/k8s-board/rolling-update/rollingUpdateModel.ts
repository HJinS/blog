import {
  buildScenario,
  podSuffix,
  type BoardEvent,
  type BoardFact,
  type BoardScenario,
  type Frame,
  type PlacedPod,
  type PodStatus,
  type Resources,
} from "../boardModel";
import {
  describeScaling,
  formatIntOrPercent,
  isZero,
  parseIntOrPercent,
  scaledValue,
  type IntOrPercent,
} from "../intOrPercent";
import { pickNode, type ClusterNode } from "../scheduling";

/**
 * Rolling update of a Deployment, following the deployment controller
 * (`rolloutRolling`): one sync either scales the new ReplicaSet up or the old
 * one down, never both. When no sync can act, pods move on: new pods become
 * Ready (available, minReadySeconds 0) and Terminating pods disappear.
 */

export const MIN_REPLICAS = 1;
export const MAX_REPLICAS = 10;
export const OLD_HASH = "6d8f9";
export const NEW_HASH = "7c4b2";
const DEPLOYMENT = "web";
const POD_REQUESTS: Resources = { cpu: 250, memory: 256 };
const NODE_ALLOCATABLE: Resources = { cpu: 2000, memory: 4096 };
const NODE_NAMES = ["node-1", "node-2", "node-3"];
/** Upper bound of steps; a rollout of 10 replicas needs far fewer. */
const MAX_STEPS = 80;

export const NODES: readonly ClusterNode[] = NODE_NAMES.map(name => ({
  name,
  allocatable: NODE_ALLOCATABLE,
}));

export type RollingUpdateInput = {
  readonly replicas: number;
  readonly maxSurge: string;
  readonly maxUnavailable: string;
  /** false: new pods never pass the readiness probe. */
  readonly newPodsBecomeReady: boolean;
};

export type Fenceposts = {
  readonly surge: number;
  readonly unavailable: number;
  /** Both resolved to 0, so maxUnavailable became 1 (ResolveFenceposts). */
  readonly bumped: boolean;
};

/** RS replicas after each step, for tests and the summary table. */
export type RolloutRow = {
  readonly label: string;
  readonly oldReplicas: number;
  readonly newReplicas: number;
  readonly available: number;
  readonly podsOnNodes: number;
};

export type RollingUpdateResult =
  | {
      readonly ok: true;
      readonly fenceposts: Fenceposts;
      readonly maxTotal: number;
      readonly minAvailable: number;
      readonly outcome: "complete" | "stuck";
      readonly rows: readonly RolloutRow[];
      readonly scenario: BoardScenario;
    }
  | { readonly ok: false; readonly errors: readonly string[] };

type Rs = "old" | "new";

type SimPod = PlacedPod & { readonly rs: Rs; readonly serial: number };

type State = {
  readonly oldReplicas: number;
  readonly newReplicas: number;
  readonly pods: readonly SimPod[];
  readonly serial: number;
};

type Config = {
  readonly replicas: number;
  readonly fenceposts: Fenceposts;
  readonly maxTotal: number;
  readonly minAvailable: number;
  readonly newPodsBecomeReady: boolean;
};

type Change = { readonly state: State; readonly events: readonly BoardEvent[] };

/** Same as `deploymentutil.ResolveFenceposts` plus the replicas cap. */
export function resolveFenceposts(
  maxSurge: IntOrPercent,
  maxUnavailable: IntOrPercent,
  replicas: number
): Fenceposts {
  const surge = scaledValue(maxSurge, replicas, true);
  const unavailable = scaledValue(maxUnavailable, replicas, false);
  if (surge === 0 && unavailable === 0) {
    return { surge, unavailable: 1, bumped: true };
  }
  return { surge, unavailable: Math.min(unavailable, replicas), bumped: false };
}

type Validated =
  | {
      readonly ok: true;
      readonly maxSurge: IntOrPercent;
      readonly maxUnavailable: IntOrPercent;
    }
  | { readonly ok: false; readonly errors: readonly string[] };

function validate(input: RollingUpdateInput): Validated {
  const errors: string[] = [];
  const { replicas } = input;
  if (
    !Number.isInteger(replicas) ||
    replicas < MIN_REPLICAS ||
    replicas > MAX_REPLICAS
  ) {
    errors.push(
      `replicas는 ${MIN_REPLICAS}~${MAX_REPLICAS} 사이 정수로 정합니다.`
    );
  }
  const surge = parseIntOrPercent(input.maxSurge, "maxSurge");
  const unavailable = parseIntOrPercent(input.maxUnavailable, "maxUnavailable");
  if (!surge.ok) errors.push(surge.error);
  if (!unavailable.ok) errors.push(unavailable.error);
  if (surge.ok && unavailable.ok) {
    if (unavailable.value.kind === "percent" && unavailable.value.value > 100) {
      errors.push("maxUnavailable은 100%를 넘을 수 없습니다.");
    }
    if (isZero(surge.value) && isZero(unavailable.value)) {
      errors.push(
        "maxSurge와 maxUnavailable이 둘 다 0이면 진행할 수 없어 API 서버가 거부합니다."
      );
    }
  }
  if (errors.length > 0 || !surge.ok || !unavailable.ok) {
    return { ok: false, errors };
  }
  return { ok: true, maxSurge: surge.value, maxUnavailable: unavailable.value };
}

const isActive = (pod: SimPod) => pod.status !== "Terminating";
const isAvailable = (pod: SimPod) => pod.status === "Ready";

function countPods(state: State, rs: Rs, test: (pod: SimPod) => boolean) {
  return state.pods.filter(pod => pod.rs === rs && test(pod)).length;
}

function rsName(rs: Rs): string {
  return `${DEPLOYMENT}-${rs === "old" ? OLD_HASH : NEW_HASH}`;
}

function createPods(state: State, rs: Rs, count: number): State {
  let pods = state.pods;
  let serial = state.serial;
  for (let index = 0; index < count; index++) {
    const decision = pickNode(NODES, pods, { requests: POD_REQUESTS });
    const status: PodStatus = rs === "old" ? "Ready" : "ContainerCreating";
    const pod: SimPod = {
      id: `${rs}-${serial}`,
      name: `${rsName(rs)}-${podSuffix(serial)}`,
      version: rs === "old" ? "v1" : "v2",
      tone: rs === "old" ? "primary" : "secondary",
      status,
      requests: POD_REQUESTS,
      nodeName: decision.chosen,
      rs,
      serial,
    };
    pods = [...pods, pod];
    serial++;
  }
  return { ...state, pods, serial };
}

/**
 * Old pods the ReplicaSet controller deletes first: not Ready, then the pods
 * that share a node with more pods of the same ReplicaSet, then the newest.
 */
function pickVictims(state: State, count: number): Set<string> {
  const candidates = state.pods.filter(
    pod => pod.rs === "old" && isActive(pod)
  );
  const perNode = new Map<string | null, number>();
  for (const pod of candidates) {
    perNode.set(pod.nodeName, (perNode.get(pod.nodeName) ?? 0) + 1);
  }
  const ranked = [...candidates].sort(
    (a, b) =>
      Number(isAvailable(a)) - Number(isAvailable(b)) ||
      (perNode.get(b.nodeName) ?? 0) - (perNode.get(a.nodeName) ?? 0) ||
      b.serial - a.serial
  );
  return new Set(ranked.slice(0, count).map(pod => pod.id));
}

function scaleUpNew(state: State, config: Config): Change | null {
  const { replicas, maxTotal } = config;
  if (state.newReplicas >= replicas) return null;
  const current = state.oldReplicas + state.newReplicas;
  if (current >= maxTotal) return null;
  const count = Math.min(maxTotal - current, replicas - state.newReplicas);
  const next = createPods(
    { ...state, newReplicas: state.newReplicas + count },
    "new",
    count
  );
  return {
    state: next,
    events: [
      {
        source: "deployment-controller",
        tone: "info",
        text: `새 RS ${rsName("new")}: ${state.newReplicas} -> ${next.newReplicas}. RS 합 ${current} + ${count}, 상한 ${maxTotal} 이내`,
      },
    ],
  };
}

function scaleDownOld(state: State, config: Config): Change | null {
  if (state.oldReplicas === 0) return null;
  const { minAvailable } = config;
  const allReplicas = state.oldReplicas + state.newReplicas;
  const newUnavailable =
    state.newReplicas - countPods(state, "new", isAvailable);
  const maxScaledDown = allReplicas - minAvailable - newUnavailable;
  if (maxScaledDown <= 0) return null;
  const available =
    countPods(state, "old", isAvailable) + countPods(state, "new", isAvailable);
  if (available <= minAvailable) return null;
  const count = Math.min(state.oldReplicas, available - minAvailable);
  const victims = pickVictims(state, count);
  const pods = state.pods.map(pod =>
    victims.has(pod.id) ? { ...pod, status: "Terminating" as const } : pod
  );
  const next = { ...state, oldReplicas: state.oldReplicas - count, pods };
  return {
    state: next,
    events: [
      {
        source: "deployment-controller",
        tone: "info",
        text: `옛 RS ${rsName("old")}: ${state.oldReplicas} -> ${next.oldReplicas}. 줄일 수 있는 양 = RS 합 ${allReplicas} - 하한 ${minAvailable} - 새 RS 미가용 ${newUnavailable} = ${maxScaledDown}`,
      },
    ],
  };
}

/** One sync: scale the new RS up, or else scale the old RS down. */
function sync(state: State, config: Config): Change | null {
  return scaleUpNew(state, config) ?? scaleDownOld(state, config);
}

/** New pods start (Ready or not) and Terminating pods go away. */
function progress(state: State, config: Config): Change | null {
  const starting = state.pods.filter(pod => pod.status === "ContainerCreating");
  const leaving = state.pods.filter(pod => pod.status === "Terminating");
  if (starting.length === 0 && leaving.length === 0) return null;
  const startedStatus: PodStatus = config.newPodsBecomeReady
    ? "Ready"
    : "Running";
  const pods = state.pods
    .filter(isActive)
    .map(pod =>
      pod.status === "ContainerCreating"
        ? { ...pod, status: startedStatus }
        : pod
    );
  const events: BoardEvent[] = [];
  if (leaving.length > 0) {
    events.push({
      source: "kubelet",
      tone: "info",
      text: `종료 중이던 옛 Pod ${leaving.length}개가 사라짐`,
    });
  }
  if (starting.length > 0) {
    events.push(
      config.newPodsBecomeReady
        ? {
            source: "kubelet",
            tone: "ok",
            text: `새 Pod ${starting.length}개가 Ready, available이 됨`,
          }
        : {
            source: "kubelet",
            tone: "error",
            text: `새 Pod ${starting.length}개가 readiness probe에 실패해 Ready가 되지 않음`,
          }
    );
  }
  return { state: { ...state, pods }, events };
}

function isComplete(state: State, config: Config): boolean {
  return (
    state.oldReplicas === 0 &&
    state.newReplicas === config.replicas &&
    countPods(state, "new", isAvailable) === config.replicas
  );
}

function availableCount(state: State): number {
  return state.pods.filter(isAvailable).length;
}

function facts(state: State, config: Config, progressing: string): BoardFact[] {
  const total = state.oldReplicas + state.newReplicas;
  const available = availableCount(state);
  return [
    { label: `옛 RS ${rsName("old")}`, value: `${state.oldReplicas}` },
    { label: `새 RS ${rsName("new")}`, value: `${state.newReplicas}` },
    {
      label: "RS 합 / 상한",
      value: `${total} / ${config.maxTotal}`,
      tone: total > config.maxTotal ? "error" : "normal",
    },
    {
      label: "available / 하한",
      value: `${available} / ${config.minAvailable}`,
      tone: available < config.minAvailable ? "error" : "ok",
    },
    { label: "노드 위 Pod (종료 중 포함)", value: `${state.pods.length}` },
    {
      label: "Progressing",
      value: progressing,
      tone: progressing.startsWith("False") ? "error" : "normal",
    },
  ];
}

type FrameText = {
  readonly label: string;
  readonly summary: string;
  readonly events: readonly BoardEvent[];
  readonly progressing?: string;
};

function toFrame(state: State, config: Config, text: FrameText): Frame {
  return {
    label: text.label,
    summary: text.summary,
    nodes: NODES,
    pods: state.pods,
    facts: facts(state, config, text.progressing ?? "True"),
    events: text.events,
  };
}

function toRow(label: string, state: State): RolloutRow {
  return {
    label,
    oldReplicas: state.oldReplicas,
    newReplicas: state.newReplicas,
    available: availableCount(state),
    podsOnNodes: state.pods.length,
  };
}

function summarize(events: readonly BoardEvent[]): string {
  return `${events.map(event => event.text.split(". ")[0]).join(", ")}.`;
}

function introEvents(
  config: Config,
  surge: IntOrPercent,
  unavailable: IntOrPercent
): BoardEvent[] {
  const { replicas, fenceposts } = config;
  return [
    {
      source: "deployment-controller",
      tone: "info",
      text: `템플릿 변경(v1 -> v2): 새 RS ${rsName("new")} 생성, replicas 0`,
    },
    {
      source: "deployment-controller",
      tone: "info",
      text: `maxSurge ${formatIntOrPercent(surge)}: ${describeScaling(surge, replicas, true)}, 상한 ${replicas} + ${fenceposts.surge} = ${config.maxTotal}`,
    },
    {
      source: "deployment-controller",
      tone: fenceposts.bumped ? "warn" : "info",
      text: `maxUnavailable ${formatIntOrPercent(unavailable)}: ${describeScaling(unavailable, replicas, false)}${fenceposts.bumped ? ", 둘 다 0으로 내려가 컨트롤러가 1로 올림" : ""}, 하한 ${replicas} - ${fenceposts.unavailable} = ${config.minAvailable}`,
    },
  ];
}

const COMPLETE_EVENT: BoardEvent = {
  source: "deployment-controller",
  tone: "ok",
  text: "롤아웃 완료: Progressing=True, reason NewReplicaSetAvailable. 옛 RS는 replicas 0으로 남아 롤백 지점이 됨",
};

function stuckEvents(config: Config): BoardEvent[] {
  return [
    {
      source: "deployment-controller",
      tone: "error",
      text: `상한 ${config.maxTotal} 때문에 새 RS를 못 늘리고, 하한 ${config.minAvailable} 때문에 옛 RS를 못 줄임`,
    },
    {
      source: "deployment-controller",
      tone: "error",
      text: "progressDeadlineSeconds(기본 600초) 동안 진전이 없어 Progressing=False, reason ProgressDeadlineExceeded. 자동 롤백은 없음",
    },
  ];
}

function makeConfig(input: RollingUpdateInput, fenceposts: Fenceposts): Config {
  return {
    replicas: input.replicas,
    fenceposts,
    maxTotal: input.replicas + fenceposts.surge,
    minAvailable: input.replicas - fenceposts.unavailable,
    newPodsBecomeReady: input.newPodsBecomeReady,
  };
}

/** Runs the rollout from v1 to v2 and returns one snapshot per step. */
export function simulateRollingUpdate(
  input: RollingUpdateInput
): RollingUpdateResult {
  const valid = validate(input);
  if (!valid.ok) return valid;
  const fenceposts = resolveFenceposts(
    valid.maxSurge,
    valid.maxUnavailable,
    input.replicas
  );
  const config = makeConfig(input, fenceposts);

  let state = createPods(
    { oldReplicas: input.replicas, newReplicas: 0, pods: [], serial: 0 },
    "old",
    input.replicas
  );
  const frames: Frame[] = [];
  const rows: RolloutRow[] = [];
  const record = (text: FrameText) => {
    frames.push(toFrame(state, config, text));
    rows.push(toRow(text.label, state));
  };

  record({
    label: "t0",
    summary: `시작: 상한 ${config.maxTotal}, 하한 available ${config.minAvailable}. 다음을 눌러 진행합니다.`,
    events: introEvents(config, valid.maxSurge, valid.maxUnavailable),
  });
  let outcome: "complete" | "stuck" = "stuck";

  for (let step = 1; step <= MAX_STEPS; step++) {
    const label = `t${step}`;
    const synced = sync(state, config);
    if (synced) {
      state = synced.state;
      record({ label, summary: summarize(synced.events), ...synced });
      continue;
    }

    if (isComplete(state, config)) {
      const cleaned = progress(state, config);
      state = cleaned?.state ?? state;
      record({
        label: "완료",
        summary: "롤아웃 완료. 옛 RS는 replicas 0으로 남습니다.",
        events: [...(cleaned?.events ?? []), COMPLETE_EVENT],
        progressing: "True (NewReplicaSetAvailable)",
      });
      outcome = "complete";
      break;
    }

    const moved = progress(state, config);
    if (!moved) {
      record({
        label: "멈춤",
        summary: `더 늘릴 수도 줄일 수도 없어 멈춤. 옛 Pod ${state.oldReplicas}개가 서비스를 계속합니다.`,
        events: stuckEvents(config),
        progressing: "False (ProgressDeadlineExceeded)",
      });
      break;
    }

    const after = sync(moved.state, config);
    state = after?.state ?? moved.state;
    const events = [...moved.events, ...(after?.events ?? [])];
    record({ label, summary: summarize(events), events });
  }

  return {
    ok: true,
    fenceposts,
    maxTotal: config.maxTotal,
    minAvailable: config.minAvailable,
    outcome,
    rows,
    scenario: buildScenario(frames),
  };
}
