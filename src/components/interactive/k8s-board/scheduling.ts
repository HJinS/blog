import {
  requestedOn,
  type NodeSpec,
  type PlacedPod,
  type Resources,
} from "./boardModel";

/**
 * A small kube-scheduler: the default Filter plugins the posts talk about
 * (NodeUnschedulable, TaintToleration, NodeAffinity with nodeSelector,
 * NodeResourcesFit) and the NodeResourcesFit score with the default weights
 * (cpu 1, memory 1). Other Score plugins are left out.
 */

export type TaintEffect = "NoSchedule" | "PreferNoSchedule" | "NoExecute";

export type Taint = {
  readonly key: string;
  readonly value?: string;
  readonly effect: TaintEffect;
};

export type SchedulingNode = {
  readonly name: string;
  readonly allocatable: Resources;
  /** Sum of requests of pods already on (or assumed on) the node. */
  readonly requested: Resources;
  readonly labels?: Readonly<Record<string, string>>;
  readonly taints?: readonly Taint[];
  readonly unschedulable?: boolean;
};

export type SchedulingPod = {
  readonly requests: Resources;
  /** Keys of taints tolerated with `operator: Exists`. */
  readonly tolerations?: readonly string[];
  readonly nodeSelector?: Readonly<Record<string, string>>;
};

export type ScoringStrategy = "LeastAllocated" | "MostAllocated";

export const SCORING_STRATEGIES: readonly ScoringStrategy[] = [
  "LeastAllocated",
  "MostAllocated",
];

export const UNSCHEDULABLE_TAINT_KEY = "node.kubernetes.io/unschedulable";
export const CONTROL_PLANE_TAINT_KEY = "node-role.kubernetes.io/control-plane";

/** Score of one node, as in the framework (`MaxNodeScore`). */
export const MAX_NODE_SCORE = 100;
/** Requests used for scoring when a pod requests nothing (schedutil). */
export const DEFAULT_MILLI_CPU_REQUEST = 100;
export const DEFAULT_MEMORY_REQUEST_MIB = 200;

export type FilterOutcome =
  | { readonly passed: true }
  | {
      readonly passed: false;
      readonly plugin: string;
      readonly reasons: readonly string[];
    };

export type ResourceScore = {
  readonly requested: number;
  readonly allocatable: number;
  readonly score: number;
};

export type NodeScore = {
  readonly cpu: ResourceScore;
  readonly memory: ResourceScore;
  /** Weighted average of cpu and memory, integer division. */
  readonly total: number;
};

export type NodeEvaluation = {
  readonly node: string;
  readonly filter: FilterOutcome;
  readonly score: NodeScore | null;
};

export type SchedulingDecision = {
  readonly evaluations: readonly NodeEvaluation[];
  /** Highest scoring node; the first one in node order on a tie. */
  readonly chosen: string | null;
  /** Every node that shares the highest score (the real one picks randomly). */
  readonly tied: readonly string[];
  /** The `FailedScheduling` message when no node passed Filter. */
  readonly failureMessage: string | null;
};

const BLOCKING_EFFECTS: ReadonlySet<TaintEffect> = new Set([
  "NoSchedule",
  "NoExecute",
]);

function tolerates(pod: SchedulingPod, key: string): boolean {
  return pod.tolerations?.includes(key) ?? false;
}

export function formatTaint(taint: Taint): string {
  return `${taint.key}${taint.value ? `=${taint.value}` : ""}:${taint.effect}`;
}

/** Filter plugins in the default order; the first failure stops the node. */
export function filterNode(
  node: SchedulingNode,
  pod: SchedulingPod
): FilterOutcome {
  if (node.unschedulable && !tolerates(pod, UNSCHEDULABLE_TAINT_KEY)) {
    return {
      passed: false,
      plugin: "NodeUnschedulable",
      reasons: ["node(s) were unschedulable"],
    };
  }

  const untolerated = (node.taints ?? []).find(
    taint => BLOCKING_EFFECTS.has(taint.effect) && !tolerates(pod, taint.key)
  );
  if (untolerated) {
    return {
      passed: false,
      plugin: "TaintToleration",
      reasons: [
        `node(s) had untolerated taint {${untolerated.key}: ${untolerated.value ?? ""}}`,
      ],
    };
  }

  const selector = Object.entries(pod.nodeSelector ?? {});
  if (selector.some(([key, value]) => node.labels?.[key] !== value)) {
    return {
      passed: false,
      plugin: "NodeAffinity",
      reasons: ["node(s) didn't match Pod's node affinity/selector"],
    };
  }

  const insufficient = (["cpu", "memory"] as const).filter(resource => {
    const request = pod.requests[resource];
    const free = node.allocatable[resource] - node.requested[resource];
    return request > 0 && request > free;
  });
  if (insufficient.length > 0) {
    return {
      passed: false,
      plugin: "NodeResourcesFit",
      reasons: insufficient.map(resource => `Insufficient ${resource}`),
    };
  }
  return { passed: true };
}

function leastAllocatedScore(requested: number, allocatable: number): number {
  if (allocatable === 0 || requested > allocatable) return 0;
  return Math.floor(((allocatable - requested) * MAX_NODE_SCORE) / allocatable);
}

function mostAllocatedScore(requested: number, allocatable: number): number {
  if (allocatable === 0) return 0;
  const capped = Math.min(requested, allocatable);
  return Math.floor((capped * MAX_NODE_SCORE) / allocatable);
}

function resourceScore(
  strategy: ScoringStrategy,
  nodeRequested: number,
  podRequest: number,
  allocatable: number
): ResourceScore {
  const requested = nodeRequested + podRequest;
  const score =
    strategy === "LeastAllocated"
      ? leastAllocatedScore(requested, allocatable)
      : mostAllocatedScore(requested, allocatable);
  return { requested, allocatable, score };
}

/** NodeResourcesFit score of `node` after placing `pod` on it. */
export function scoreNode(
  node: SchedulingNode,
  pod: SchedulingPod,
  strategy: ScoringStrategy
): NodeScore {
  const cpuRequest = pod.requests.cpu || DEFAULT_MILLI_CPU_REQUEST;
  const memoryRequest = pod.requests.memory || DEFAULT_MEMORY_REQUEST_MIB;
  const cpu = resourceScore(
    strategy,
    node.requested.cpu,
    cpuRequest,
    node.allocatable.cpu
  );
  const memory = resourceScore(
    strategy,
    node.requested.memory,
    memoryRequest,
    node.allocatable.memory
  );
  return { cpu, memory, total: Math.floor((cpu.score + memory.score) / 2) };
}

/** "0/3 nodes are available: 1 node(s) had ..., 2 Insufficient cpu." */
export function failedSchedulingMessage(
  evaluations: readonly NodeEvaluation[]
): string {
  const histogram = new Map<string, number>();
  for (const { filter } of evaluations) {
    if (filter.passed) continue;
    for (const reason of filter.reasons) {
      histogram.set(reason, (histogram.get(reason) ?? 0) + 1);
    }
  }
  const reasons = [...histogram.entries()]
    .map(([reason, count]) => `${count} ${reason}`)
    .sort();
  return `0/${evaluations.length} nodes are available: ${reasons.join(", ")}.`;
}

export function schedulePod(
  nodes: readonly SchedulingNode[],
  pod: SchedulingPod,
  strategy: ScoringStrategy = "LeastAllocated"
): SchedulingDecision {
  const evaluations = nodes.map(node => {
    const filter = filterNode(node, pod);
    const score = filter.passed ? scoreNode(node, pod, strategy) : null;
    return { node: node.name, filter, score };
  });
  const feasible = evaluations.filter(evaluation => evaluation.score);
  if (feasible.length === 0) {
    return {
      evaluations,
      chosen: null,
      tied: [],
      failureMessage: failedSchedulingMessage(evaluations),
    };
  }
  const best = Math.max(...feasible.map(item => item.score?.total ?? 0));
  const tied = feasible
    .filter(item => item.score?.total === best)
    .map(item => item.node);
  return { evaluations, chosen: tied[0], tied, failureMessage: null };
}

/** A board node that also carries the fields Filter looks at. */
export type ClusterNode = NodeSpec &
  Pick<SchedulingNode, "labels" | "taints" | "unschedulable">;

/** Scheduler view of the board: requests summed from the placed pods. */
export function schedulingNodes(
  nodes: readonly ClusterNode[],
  pods: readonly PlacedPod[]
): SchedulingNode[] {
  return nodes.map(node => ({
    name: node.name,
    allocatable: node.allocatable,
    requested: requestedOn(node, pods),
    labels: node.labels,
    taints: node.taints,
    unschedulable: node.unschedulable,
  }));
}

/** Node the default scheduler would bind `pod` to, or `null` (Pending). */
export function pickNode(
  nodes: readonly ClusterNode[],
  pods: readonly PlacedPod[],
  pod: SchedulingPod
): SchedulingDecision {
  return schedulePod(schedulingNodes(nodes, pods), pod);
}
